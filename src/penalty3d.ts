/**
 * v0.5 — 3D-режим «Пенальти» (вид сзади, Three.js).
 * Отдельная мини-сцена: ночной стадион, ворота с сеткой, вратарь, бьющий,
 * прицел WASD/стрелки, закрутка Q/E, сила по удержанию L/Пробел, серия из 5 ударов.
 * Не влияет на 2D-матч (sim.ts).
 *
 * Пропорции мировые: ворота 7,32×2,44 м, игроки ~1,87 м, мяч ~0,26 м.
 */
import * as THREE from 'three';
import { sound } from './sound';

export type PenaltyOutcome = 'goal' | 'save' | 'miss';

export interface PenaltyHudInfo {
  shots: number;
  goals: number;
  power: number;
  curl: number;
  charging: boolean;
}

export interface Penalty3DCallbacks {
  onHud?: (info: PenaltyHudInfo) => void;
  onBanner?: (info: { kind: PenaltyOutcome; title: string; sub: string } | null) => void;
  onShotResolved?: (info: { outcome: PenaltyOutcome; shots: number; goals: number; power: number }) => void;
  onSeriesEnd?: (info: { shots: number; goals: number }) => void;
  onExitRequest?: () => void;
}

export interface Penalty3DOptions extends Penalty3DCallbacks {
  canvas: HTMLCanvasElement;
  homeColors?: { kit1: string; kit2: string; shorts: string; socks: string };
  keeperColors?: { kit1: string; kit2: string; shorts: string; socks: string };
}

const SERIES_SHOTS = 5;

// Мировые размеры (метры)
const GOAL_HALF = 3.66;
const GOAL_H = 2.44;
const GOAL_DEPTH = 2.35;
const SPOT_Z = 8;
const BALL_R = 0.135;
const BALL_Y0 = BALL_R + 0.005;
const GRAVITY = 9.8;
const KEEPER_Z = 0.55;

// Тайминги удара
const KICK_TOTAL = 0.58;
const KICK_CONTACT = 0.42;
const DIVE_TIME = 0.36;

function std(color: THREE.ColorRepresentation, o: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0, ...o });
}

function mesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  shadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (shadow) {
    m.castShadow = true;
    m.receiveShadow = true;
  }
  return m;
}

function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}
function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// Текстуры
// ---------------------------------------------------------------------------

const numberTexCache = new Map<number, THREE.CanvasTexture>();
function numberTexture(num: number): THREE.CanvasTexture {
  const cached = numberTexCache.get(num);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const x = c.getContext('2d')!;
  x.clearRect(0, 0, 128, 128);
  x.font = '900 84px Arial Black, system-ui';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.lineWidth = 10;
  x.strokeStyle = 'rgba(10,16,28,.85)';
  x.strokeText(String(num), 64, 70);
  x.fillStyle = '#ffffff';
  x.fillText(String(num), 64, 70);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  numberTexCache.set(num, t);
  return t;
}

function makeBannerTexture(text: string, bg1: string, bg2: string, fg: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const x = c.getContext('2d')!;
  const g = x.createLinearGradient(0, 0, 1024, 256);
  g.addColorStop(0, bg1);
  g.addColorStop(1, bg2);
  x.fillStyle = g;
  x.fillRect(0, 0, 1024, 256);
  x.strokeStyle = 'rgba(255,255,255,.3)';
  x.lineWidth = 10;
  x.strokeRect(14, 14, 996, 228);
  x.fillStyle = 'rgba(255,255,255,.12)';
  x.fillRect(30, 30, 130, 196);
  x.fillRect(864, 30, 130, 196);
  x.fillStyle = fg;
  const size = Math.min(118, Math.floor((900 / Math.max(5, text.length)) * 1.55));
  x.font = `900 ${size}px Arial Black, system-ui`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(text, 512, 136);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBoardTexture(colors: string[], labels: string[]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 96;
  const x = c.getContext('2d')!;
  const w = 1024 / labels.length;
  const fg = ['#ffd23f', '#ffffff', '#14100c', '#ffffff', '#14100c'];
  labels.forEach((label, i) => {
    const x0 = i * w;
    const bg = colors[i % colors.length]!;
    x.fillStyle = bg;
    x.fillRect(x0, 0, w, 96);
    // диагональный узор
    x.fillStyle = 'rgba(255,255,255,.07)';
    for (let k = -1; k < 6; k++) {
      x.beginPath();
      x.moveTo(x0 + k * 40, 96);
      x.lineTo(x0 + k * 40 + 22, 96);
      x.lineTo(x0 + k * 40 + 62, 0);
      x.lineTo(x0 + k * 40 + 40, 0);
      x.closePath();
      x.fill();
    }
    x.fillStyle = 'rgba(255,255,255,.16)';
    x.fillRect(x0, 0, w, 9);
    x.fillStyle = 'rgba(0,0,0,.18)';
    x.fillRect(x0, 87, w, 9);
    x.strokeStyle = 'rgba(20,16,12,.6)';
    x.lineWidth = 4;
    x.strokeRect(x0 + 3, 3, w - 6, 90);
    // логотип-мяч
    x.fillStyle = fg[i % fg.length]!;
    x.beginPath();
    x.arc(x0 + 30, 52, 15, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = bg;
    x.beginPath();
    x.arc(x0 + 30, 52, 6, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = fg[i % fg.length]!;
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
      x.beginPath();
      x.arc(x0 + 30 + Math.cos(a) * 10.5, 52 + Math.sin(a) * 10.5, 2.3, 0, Math.PI * 2);
      x.fill();
    }
    x.font = '900 33px Arial Black, system-ui';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(label, x0 + w / 2 + 16, 52, w - 76);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Сетка ворот: крупные ячейки (клетка 32px на канвасе, повторяется меньше раз). */
function makeNetTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const x = c.getContext('2d')!;
  x.clearRect(0, 0, 128, 128);
  x.strokeStyle = 'rgba(255,255,255,.92)';
  x.lineWidth = 3;
  for (let i = 0; i <= 4; i++) {
    const p = (i * 128) / 4;
    x.beginPath();
    x.moveTo(p, 0);
    x.lineTo(p, 128);
    x.stroke();
    x.beginPath();
    x.moveTo(0, p);
    x.lineTo(128, p);
    x.stroke();
  }
  return new THREE.CanvasTexture(c);
}

function makeGlowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,246,214,.95)');
  g.addColorStop(0.3, 'rgba(255,240,190,.45)');
  g.addColorStop(1, 'rgba(255,240,190,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/** Футбольный мяч: фасеточный икосаэдр с чёрными пятиугольниками и белыми шестиугольниками. */
function makeSoccerBall(radius: number): THREE.Mesh {
  const geo = new THREE.IcosahedronGeometry(radius, 3);
  const pos = geo.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const phi = (1 + Math.sqrt(5)) / 2;
  const vertexDirs: THREE.Vector3[] = [];
  for (const s1 of [-1, 1]) {
    for (const s2 of [-1, 1]) {
      vertexDirs.push(new THREE.Vector3(0, s1, s2 * phi).normalize());
      vertexDirs.push(new THREE.Vector3(s1, s2 * phi, 0).normalize());
      vertexDirs.push(new THREE.Vector3(s2 * phi, 0, s1).normalize());
    }
  }
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const centroid = new THREE.Vector3();
  const black = new THREE.Color('#1b2029');
  const white = new THREE.Color('#f3f4f0');
  const seam = new THREE.Color('#cfd3d8');
  // порог: треугольники рядом с 12 вершинами икосаэдра — чёрные пятиугольники
  const threshold = 0.938;
  for (let f = 0; f < pos.count; f += 3) {
    a.fromBufferAttribute(pos, f);
    b.fromBufferAttribute(pos, f + 1);
    c.fromBufferAttribute(pos, f + 2);
    centroid.copy(a).add(b).add(c).multiplyScalar(1 / 3).normalize();
    let maxDot = -1;
    for (const v of vertexDirs) {
      const d = centroid.dot(v);
      if (d > maxDot) maxDot = d;
    }
    // немного вариативности для «швов»: ближние к границе — светло-серые
    let col = white;
    if (maxDot > threshold) col = black;
    else if (maxDot > threshold - 0.03) col = seam;
    for (let k = 0; k < 3; k++) {
      colors[(f + k) * 3] = col.r;
      colors[(f + k) * 3 + 1] = col.g;
      colors[(f + k) * 3 + 2] = col.b;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.42,
    metalness: 0.02,
    flatShading: true,
  });
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// ---------------------------------------------------------------------------
// Персонаж: стилизованный low-poly атлетичный футболист (~2.6 юнита до масштаба)
// ---------------------------------------------------------------------------

export interface PlayerLook {
  kit1: string;
  kit2: string;
  shorts: string;
  socks: string;
  skin: string;
  hair: string;
  number: number;
  mode?: 'field' | 'gk';
  hairStyle?: number;
  boots?: string;
}

interface PlayerRig {
  group: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
}

function makePlayer(look: PlayerLook): PlayerRig {
  const g = new THREE.Group();
  const mode = look.mode ?? 'field';
  const hairStyle = look.hairStyle ?? 0;
  const bootColor = look.boots ?? '#e9ebee';
  const faceted = { flatShading: true, roughness: 0.66 } as const;
  const mKit1 = std(look.kit1, faceted);
  const mKit2 = std(look.kit2, faceted);
  const mShorts = std(look.shorts, faceted);
  const mSocks = std(look.socks, faceted);
  const mSkin = std(look.skin, faceted);
  const mHair = std(look.hair, { flatShading: true, roughness: 0.86 });
  const mBoot = std(bootColor, { flatShading: true, roughness: 0.42 });
  const mBootAccent = std(mode === 'gk' ? '#f4f6fb' : look.kit2, { roughness: 0.5 });
  const mSole = std('#2b2f36', { flatShading: true, roughness: 0.62 });
  const mDark = std('#20242c', { flatShading: true, roughness: 0.6 });
  const mGlove = std('#ffe14d', { flatShading: true, roughness: 0.48 });
  const mGloveDark = std('#1c2735', { flatShading: true, roughness: 0.6 });
  const mWhite = std('#ffffff', { roughness: 0.35 });
  const mEyeDark = std('#2a1a12', { roughness: 0.3 });

  const add = (parent: THREE.Object3D, m: THREE.Mesh, cast = true): THREE.Mesh => {
    if (cast) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
    parent.add(m);
    return m;
  };

  // ----- Ноги (пивот в бедре) -----
  const makeLeg = (s: number): THREE.Group => {
    const leg = new THREE.Group();
    leg.position.set(s * 0.155, 1.32, 0);
    const shortLeg = add(leg, mesh(new THREE.CylinderGeometry(0.15, 0.135, 0.27, 10), mShorts, 0, -0.11, 0));
    shortLeg.scale.z = 0.92;
    add(leg, mesh(new THREE.BoxGeometry(0.028, 0.26, 0.05), s < 0 ? mKit1 : mKit2, s * 0.145, -0.11, 0, false));
    add(leg, mesh(new THREE.CapsuleGeometry(0.078, 0.14, 4, 10), mSkin, 0, -0.33, 0));
    add(leg, mesh(new THREE.SphereGeometry(0.075, 10, 8), mSkin, 0, -0.47, 0.005));
    add(leg, mesh(new THREE.CylinderGeometry(0.074, 0.058, 0.54, 10), mSocks, 0, -0.78, 0.005));
    for (let i = 0; i < 3; i++) {
      add(leg, mesh(new THREE.CylinderGeometry(0.078 - i * 0.002, 0.077 - i * 0.002, 0.032, 10), mKit2, 0, -0.555 - i * 0.052, 0.005, false));
    }
    // Бутса (как в референсе: гладкий обтекаемый верх, тёмная подошва, шипы)
    const boot = new THREE.Group();
    boot.position.set(0, -1.06, 0.01);
    const ba = (m: THREE.Mesh): THREE.Mesh => {
      m.castShadow = true;
      boot.add(m);
      return m;
    };
    // подошва
    ba(mesh(new THREE.BoxGeometry(0.142, 0.026, 0.42), mSole, 0, -0.208, 0.07, false));
    const shank = ba(mesh(new THREE.BoxGeometry(0.11, 0.03, 0.14), mSole, 0, -0.2, -0.03, false));
    void shank;
    // основной гладкий корпус бутсы
    const shell = ba(mesh(new THREE.SphereGeometry(0.085, 14, 10), mBoot, 0, -0.138, 0.05));
    shell.scale.set(0.9, 0.82, 2.3);
    const toe = ba(mesh(new THREE.SphereGeometry(0.072, 14, 10), mBoot, 0, -0.152, 0.245));
    toe.scale.set(0.98, 0.68, 1.02);
    const instep = ba(mesh(new THREE.SphereGeometry(0.07, 12, 8), mBoot, 0, -0.125, 0.135));
    instep.scale.set(0.86, 0.82, 1.15);
    const heel = ba(mesh(new THREE.SphereGeometry(0.075, 12, 8), mBoot, 0, -0.135, -0.085));
    heel.scale.set(0.9, 0.95, 0.8);
    // тёмный воротник-голенище и язычок
    const collar = ba(mesh(new THREE.CylinderGeometry(0.062, 0.076, 0.15, 10), mDark, 0, -0.035, -0.02));
    collar.rotation.x = 0.12;
    const rim = ba(mesh(new THREE.TorusGeometry(0.062, 0.012, 6, 12), mBootAccent, 0, 0.036, -0.028, false));
    rim.rotation.x = Math.PI / 2 + 0.12;
    const tongue = ba(mesh(new THREE.SphereGeometry(0.045, 10, 8), mDark, 0, -0.085, 0.075));
    tongue.scale.set(0.9, 0.55, 1.35);
    // тонкие акценты по бокам и на пятке
    for (const sx of [-1, 1]) {
      const swoosh = ba(mesh(new THREE.BoxGeometry(0.007, 0.028, 0.19), mBootAccent, sx * 0.08, -0.135, 0.04, false));
      swoosh.rotation.x = 0.32;
      swoosh.rotation.z = sx * 0.08;
    }
    ba(mesh(new THREE.BoxGeometry(0.05, 0.035, 0.012), mBootAccent, 0, -0.085, -0.135, false));
    // шипы
    for (const sx of [-0.046, 0.046]) {
      for (const sz of [-0.08, 0.05, 0.185]) {
        const stud = mesh(new THREE.ConeGeometry(0.019, 0.04, 6), mDark, sx, -0.236, sz, false);
        stud.rotation.x = Math.PI;
        boot.add(stud);
      }
    }
    leg.add(boot);
    g.add(leg);
    return leg;
  };
  const legL = makeLeg(-1);
  const legR = makeLeg(1);

  // ----- Таз / шорты -----
  const hips = add(g, mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.26, 12), mShorts, 0, 1.32, 0));
  hips.scale.z = 0.8;
  if (mode !== 'gk') {
    const numShort = new THREE.Mesh(
      new THREE.PlaneGeometry(0.17, 0.17),
      new THREE.MeshBasicMaterial({ map: numberTexture(look.number), transparent: true }),
    );
    numShort.position.set(0.17, 1.28, 0.19);
    numShort.rotation.y = 0.55;
    numShort.rotation.x = -0.12;
    g.add(numShort);
  }

  // ----- Торс: двухцветная джерси -----
  for (const half of [0, 1]) {
    const mat = half ? mKit2 : mKit1;
    const torso = add(
      g,
      mesh(new THREE.CylinderGeometry(0.325, 0.245, 0.62, 12, 1, false, half * Math.PI, Math.PI), mat, 0, 1.68, 0),
    );
    torso.scale.z = 0.72;
    const cap = add(
      g,
      mesh(new THREE.SphereGeometry(0.325, 12, 8, half * Math.PI, Math.PI, 0, Math.PI * 0.55), mat, 0, 1.97, 0),
    );
    cap.scale.set(1, 0.5, 0.72);
  }
  const collar = mesh(new THREE.TorusGeometry(0.125, 0.026, 6, 16), mKit2, 0, 2.0, 0.02, false);
  collar.rotation.x = Math.PI / 2 + 0.1;
  g.add(collar);
  const badge = mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.018, 12), std('#ffd23f', { roughness: 0.35, metalness: 0.35 }), 0.135, 1.82, 0.215, false);
  badge.rotation.x = Math.PI / 2 - 0.12;
  g.add(badge);
  if (mode !== 'gk') {
    const numBack = new THREE.Mesh(
      new THREE.PlaneGeometry(0.36, 0.36),
      new THREE.MeshBasicMaterial({ map: numberTexture(look.number), transparent: true }),
    );
    numBack.position.set(0, 1.72, -0.235);
    numBack.rotation.y = Math.PI;
    g.add(numBack);
  }

  // ----- Руки (пивот в плече): цельные, без «шарниров» -----
  const makeArm = (s: number): THREE.Group => {
    const arm = new THREE.Group();
    arm.position.set(s * 0.315, 1.94, 0);
    arm.rotation.z = s * 0.08;
    const aa = (m: THREE.Mesh, cast = true): THREE.Mesh => {
      if (cast) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
      arm.add(m);
      return m;
    };
    // рукав (плечо + короткий рукав)
    const sleeve = aa(mesh(new THREE.SphereGeometry(0.115, 10, 8), s < 0 ? mKit1 : mKit2, 0, -0.01, 0));
    sleeve.scale.set(1.0, 1.06, 0.98);
    aa(mesh(new THREE.CylinderGeometry(0.098, 0.105, 0.12, 10), s < 0 ? mKit1 : mKit2, 0, -0.1, 0)).scale.z = 0.95;
    if (mode === 'gk') {
      // длинный рукав вратаря
      aa(mesh(new THREE.CapsuleGeometry(0.062, 0.2, 4, 10), s < 0 ? mKit1 : mKit2, 0.008 * s, -0.25, 0.005));
      aa(mesh(new THREE.SphereGeometry(0.06, 8, 6), s < 0 ? mKit1 : mKit2, 0.012 * s, -0.37, 0.01));
    } else {
      aa(mesh(new THREE.CapsuleGeometry(0.06, 0.16, 4, 10), mSkin, 0.008 * s, -0.225, 0.005));
      aa(mesh(new THREE.SphereGeometry(0.058, 8, 6), mSkin, 0.01 * s, -0.345, 0.012));
    }
    const foreMat = mode === 'gk' ? (s < 0 ? mKit1 : mKit2) : mSkin;
    const fore = aa(mesh(new THREE.CapsuleGeometry(mode === 'gk' ? 0.058 : 0.053, 0.15, 4, 10), foreMat, 0.012 * s, -0.45, 0.028));
    fore.rotation.x = -0.1;
    if (mode !== 'gk') {
      aa(mesh(new THREE.SphereGeometry(0.047, 8, 6), mSkin, 0.012 * s, -0.555, 0.045));
    }
    // кисть / перчатка
    const handG = new THREE.Group();
    handG.position.set(0.012 * s, -0.59, 0.05);
    if (mode === 'gk') {
      // манжета перчатки
      aa(mesh(new THREE.CylinderGeometry(0.06, 0.066, 0.06, 10), mGloveDark, 0, 0.055, 0.005));
      aa(mesh(new THREE.TorusGeometry(0.06, 0.01, 6, 12), mWhite, 0, 0.032, 0.005));
      const palm = add(handG, mesh(new THREE.SphereGeometry(0.086, 10, 8), mGlove, 0, -0.02, 0.008));
      palm.scale.set(0.96, 1.1, 0.62);
      // тыльная накладка
      const patch = add(handG, mesh(new THREE.BoxGeometry(0.075, 0.075, 0.02), mGloveDark, 0, -0.015, -0.05));
      patch.rotation.x = 0.1;
      // четыре пальца перчатки
      const lens = [0.05, 0.062, 0.058, 0.048];
      for (let i = 0; i < 4; i++) {
        const fx = -0.045 + i * 0.03;
        const finger = add(handG, mesh(new THREE.CapsuleGeometry(0.026, lens[i]!, 4, 8), mGlove, fx, -0.1 - lens[i]! * 0.22, 0.006));
        finger.rotation.x = -0.16;
        finger.rotation.z = (i - 1.5) * 0.05;
      }
      // большой палец
      const thumb = add(handG, mesh(new THREE.CapsuleGeometry(0.028, 0.05, 4, 8), mGlove, -s * 0.075, -0.02, 0.03));
      thumb.rotation.z = s * 0.85;
      thumb.rotation.x = -0.3;
    } else {
      const palm = add(handG, mesh(new THREE.SphereGeometry(0.058, 10, 8), mSkin, 0, -0.018, 0));
      palm.scale.set(0.92, 1.08, 0.56);
      const lens = [0.045, 0.058, 0.054, 0.042];
      for (let i = 0; i < 4; i++) {
        const fx = -0.028 + i * 0.0185;
        const finger = add(handG, mesh(new THREE.CapsuleGeometry(0.0145, lens[i]!, 4, 6), mSkin, fx, -0.078 - lens[i]! * 0.22, 0.006));
        finger.rotation.x = -0.22;
        finger.rotation.z = (i - 1.5) * 0.055;
      }
      const thumb = add(handG, mesh(new THREE.CapsuleGeometry(0.018, 0.036, 4, 6), mSkin, -s * 0.043, -0.028, 0.02));
      thumb.rotation.z = s * 0.8;
      thumb.rotation.x = -0.3;
    }
    arm.add(handG);
    g.add(arm);
    return arm;
  };
  const armL = makeArm(-1);
  const armR = makeArm(1);

  // шея
  add(g, mesh(new THREE.CylinderGeometry(0.06, 0.076, 0.14, 10), mSkin, 0, 2.06, 0));

  // ----- Голова: стилизованная, с шеей, подбородком и объёмными волосами -----
  const head = new THREE.Group();
  head.position.set(0, 2.31, 0);
  const ha = (m: THREE.Mesh, cast = true): THREE.Mesh => {
    if (cast) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
    head.add(m);
    return m;
  };
  const skull = ha(mesh(new THREE.SphereGeometry(0.2, 12, 10), mSkin, 0, 0.01, 0));
  skull.scale.set(0.93, 1.06, 0.97);
  const jaw = ha(mesh(new THREE.SphereGeometry(0.125, 10, 8), mSkin, 0, -0.085, 0.035));
  jaw.scale.set(0.94, 0.82, 0.94);
  for (const s of [-1, 1]) {
    const ear = ha(mesh(new THREE.SphereGeometry(0.046, 8, 6), mSkin, s * 0.183, -0.005, 0));
    ear.scale.set(0.42, 1.0, 0.78);
  }
  for (const s of [-1, 1]) {
    const white = ha(mesh(new THREE.SphereGeometry(0.04, 10, 8), mWhite, s * 0.071, 0.03, 0.156), false);
    white.scale.set(0.86, 1.0, 0.46);
    ha(mesh(new THREE.SphereGeometry(0.022, 8, 8), std('#4a2e1c', { roughness: 0.3 }), s * 0.071, 0.028, 0.18), false);
    ha(mesh(new THREE.SphereGeometry(0.012, 8, 6), mEyeDark, s * 0.071, 0.028, 0.192), false);
    ha(mesh(new THREE.SphereGeometry(0.006, 6, 6), mWhite, s * 0.071 - 0.009, 0.047, 0.198), false);
    const brow = ha(mesh(new THREE.CapsuleGeometry(0.01, 0.05, 4, 6), mHair, s * 0.072, 0.094, 0.162), false);
    brow.rotation.z = Math.PI / 2 + s * 0.16;
  }
  const nose = ha(mesh(new THREE.SphereGeometry(0.026, 8, 8), mSkin, 0, -0.026, 0.188));
  nose.scale.set(0.76, 1.12, 1.0);
  const smile = ha(mesh(new THREE.TorusGeometry(0.04, 0.008, 6, 12, Math.PI * 0.72), std('#8f4437'), 0, -0.078, 0.166, false), false);
  smile.rotation.z = Math.PI * 1.14;
  smile.rotation.x = -0.16;
  if (look.hairStyle === 4 || look.number === 9) {
    // борода (для одного из игроков — как на референсе)
    const beard = ha(mesh(new THREE.SphereGeometry(0.13, 10, 8), mHair, 0, -0.09, 0.035));
    beard.scale.set(0.96, 0.84, 0.9);
    const chin = ha(mesh(new THREE.SphereGeometry(0.085, 8, 6), mSkin, 0, -0.068, 0.1));
    chin.scale.set(0.92, 0.56, 0.8);
  }

  // волосы: объёмные, с разными причёсками
  const cap = ha(mesh(new THREE.SphereGeometry(0.208, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.54), mHair, 0, 0.018, -0.012));
  cap.rotation.x = -0.12;
  // затылок (закрывает зад головы, но шея и уши видны)
  const backHair = ha(mesh(new THREE.SphereGeometry(0.172, 8, 6), mHair, 0, -0.035, -0.045));
  backHair.scale.set(0.96, 0.9, 0.78);
  for (const s of [-1, 1]) {
    const sb = ha(mesh(new THREE.SphereGeometry(0.036, 6, 5), mHair, s * 0.168, 0.02, 0.035));
    sb.scale.set(0.5, 1.0, 0.85);
  }
  if (hairStyle === 0) {
    // зачёс набок (как у Месси на референсе)
    const q1 = ha(mesh(new THREE.SphereGeometry(0.105, 10, 8), mHair, 0.035, 0.175, 0.05));
    q1.scale.set(1.32, 0.62, 0.98);
    q1.rotation.z = -0.2;
    const q2 = ha(mesh(new THREE.SphereGeometry(0.072, 8, 6), mHair, -0.065, 0.16, 0.075));
    q2.scale.set(1.05, 0.6, 0.85);
    q2.rotation.z = 0.25;
  } else if (hairStyle === 1) {
    // кудри
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const rr = i === 0 ? 0 : 0.1;
      ha(mesh(new THREE.SphereGeometry(0.066, 6, 5), mHair, Math.cos(a) * rr, 0.165 + (i === 0 ? 0.035 : 0), Math.sin(a) * rr * 0.85 + 0.02));
    }
  } else if (hairStyle === 2) {
    // короткая стрижка (как у Роналду на референсе)
    const top = ha(mesh(new THREE.SphereGeometry(0.09, 8, 6), mHair, 0.012, 0.185, 0.02));
    top.scale.set(1.15, 0.5, 1.05);
    const sidePart = ha(mesh(new THREE.BoxGeometry(0.03, 0.05, 0.17), mHair, -0.135, 0.12, 0.0));
    sidePart.rotation.z = 0.25;
  } else if (hairStyle === 3) {
    // длинные волосы до шеи
    const longBack = ha(mesh(new THREE.SphereGeometry(0.16, 8, 6), mHair, 0, -0.1, -0.06));
    longBack.scale.set(0.98, 1.15, 0.72);
  } else {
    // пучок сверху
    const bun = ha(mesh(new THREE.SphereGeometry(0.07, 8, 6), mHair, 0, 0.205, -0.05));
    bun.scale.set(1.1, 0.85, 1.1);
    const tie = ha(mesh(new THREE.TorusGeometry(0.045, 0.012, 5, 10), mKit2, 0, 0.16, -0.04));
    tie.rotation.x = Math.PI / 2;
  }
  g.add(head);

  return { group: g, armL, armR, legL, legR };
}

// ---------------------------------------------------------------------------
// Класс игры
// ---------------------------------------------------------------------------

interface PendingShot {
  vx0: number;
  vy0: number;
  vz: number;
  ax: number;
  T: number;
  saved: boolean;
  keeperDir: -1 | 0 | 1;
}

export class Penalty3DGame {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();
  private raf = 0;
  private disposed = false;
  private paused = false;
  private cb: Penalty3DCallbacks;

  private kicker!: PlayerRig;
  private keeper!: PlayerRig;
  private ball!: THREE.Group;
  private aimGroup!: THREE.Group;
  private aimMat!: THREE.MeshBasicMaterial;
  private aimLine!: THREE.Line;
  private aimLinePositions!: THREE.BufferAttribute;
  private aimLineGeo: THREE.BufferGeometry | null = null;
  private confetti!: THREE.InstancedMesh;
  private confettiBits: {
    x: number; y: number; z: number; vy: number; vx: number; vz: number;
    rx: number; ry: number; sx: number; sy: number; sz: number;
  }[] = [];
  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private netBack: THREE.Mesh | null = null;
  private netPulse = 0;

  // состояние
  private keys = new Set<string>();
  private state: 'aim' | 'charging' | 'kick' | 'flight' | 'result' | 'done' = 'aim';
  private aimX = 0;
  private aimY = 1.15;
  private power = 0;
  private curl = 0;
  private shots = 0;
  private goals = 0;
  private resultTimer = 0;
  private shotResolved = false;

  // полёт мяча (физика в метрах)
  private pending: PendingShot | null = null;
  private ballVel = new THREE.Vector3();
  private ballMode: 'spot' | 'flight' | 'save' | 'net' | 'dead' = 'spot';
  private flightTime = 0;

  // анимации
  private kickClock = 0;
  private diveClock = 0;
  private diveDir: -1 | 0 | 1 = 0;
  private lastPower = 0;

  private kickerBase = new THREE.Vector3(1.12, 0, 8.86);
  private kickerContact = new THREE.Vector3(0.32, 0, 8.62);
  private keeperBase = new THREE.Vector3(0, 0, KEEPER_Z);

  private onKeyDown = (e: KeyboardEvent) => this.handleKey(e, true);
  private onKeyUp = (e: KeyboardEvent) => this.handleKey(e, false);
  private onResize = () => this.resize();

  constructor(opts: Penalty3DOptions) {
    this.cb = opts;
    this.renderer = new THREE.WebGLRenderer({ canvas: opts.canvas, antialias: true });
    this.renderer.setSize(opts.canvas.clientWidth || innerWidth, opts.canvas.clientHeight || innerHeight);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    this.camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 300);
    this.camera.position.set(-0.35, 3.25, 16.4);
    this.camera.lookAt(0.1, 1.25, 0);

    this.buildScene(opts);
    this.resetShot();
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('resize', this.onResize);
    this.clock.start();
    this.loop();
  }

  // -------------------------------------------------------------------------
  // Сцена
  // -------------------------------------------------------------------------
  private buildScene(opts: Penalty3DOptions): void {
    const scene = this.scene;

    scene.background = (() => {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 512;
      const x = c.getContext('2d')!;
      const g = x.createLinearGradient(0, 0, 0, 512);
      g.addColorStop(0, '#07142a');
      g.addColorStop(0.55, '#0e2b52');
      g.addColorStop(1, '#1e4a7c');
      x.fillStyle = g;
      x.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 150; i++) {
        x.fillStyle = `rgba(255,255,255,${0.25 + Math.random() * 0.6})`;
        x.beginPath();
        x.arc(Math.random() * 512, Math.random() * 290, Math.random() < 0.85 ? 1 : 1.8, 0, Math.PI * 2);
        x.fill();
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    scene.fog = new THREE.Fog('#0c2342', 40, 115);

    // свет
    scene.add(new THREE.AmbientLight('#b9d4ff', 0.42));
    scene.add(new THREE.HemisphereLight('#cfe3ff', '#234a33', 0.95));
    const keyLight = new THREE.DirectionalLight('#ffffff', 2.0);
    keyLight.position.set(-12, 26, 20);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.left = -22;
    keyLight.shadow.camera.right = 22;
    keyLight.shadow.camera.top = 22;
    keyLight.shadow.camera.bottom = -22;
    keyLight.shadow.camera.far = 80;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight('#a9ccff', 1.0);
    fillLight.position.set(16, 18, 18);
    scene.add(fillLight);

    // газон
    const grassTex = (() => {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 1024;
      const x = c.getContext('2d')!;
      for (let i = 0; i < 8; i++) {
        x.fillStyle = i % 2 ? '#3c9d55' : '#358f4d';
        x.fillRect(0, (i * 1024) / 8, 512, 1024 / 8 + 1);
      }
      for (let i = 0; i < 45; i++) {
        const px = Math.random() * 512;
        const py = Math.random() * 1024;
        const r = 20 + Math.random() * 70;
        const g = x.createRadialGradient(px, py, 0, px, py, r);
        g.addColorStop(0, Math.random() > 0.5 ? 'rgba(255,255,200,.06)' : 'rgba(0,60,30,.08)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        x.fillStyle = g;
        x.fillRect(px - r, py - r, r * 2, r * 2);
      }
      for (let i = 0; i < 3500; i++) {
        x.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,200,.07)' : 'rgba(0,60,25,.09)';
        x.fillRect(Math.random() * 512, Math.random() * 1024, 2, 3);
      }
      // вытоптанные участки: точка пенальти и вратарская
      const worn = (cx: number, cy: number, rx: number, ry: number, alpha: number) => {
        const g2 = x.createRadialGradient(cx, cy, 0, cx, cy, rx);
        g2.addColorStop(0, `rgba(210,190,120,${alpha})`);
        g2.addColorStop(0.6, `rgba(180,165,100,${alpha * 0.45})`);
        g2.addColorStop(1, 'rgba(0,0,0,0)');
        x.save();
        x.translate(cx, cy);
        x.scale(1, ry / rx);
        x.translate(-cx, -cy);
        x.fillStyle = g2;
        x.beginPath();
        x.arc(cx, cy, rx, 0, Math.PI * 2);
        x.fill();
        x.restore();
      };
      worn(256, 341, 34, 20, 0.35); // точка пенальти
      worn(256, 171, 170, 46, 0.28); // вратарская
      worn(250, 300, 22, 12, 0.16);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      return t;
    })();
    const grass = mesh(new THREE.PlaneGeometry(64, 48), std('#ffffff', { map: grassTex, roughness: 0.95 }), 0, 0, 16, false);
    grass.rotation.x = -Math.PI / 2;
    grass.receiveShadow = true;
    scene.add(grass);
    const apron = mesh(new THREE.PlaneGeometry(80, 70), std('#1f3a2c', { roughness: 0.95 }), 0, -0.05, 8, false);
    apron.rotation.x = -Math.PI / 2;
    apron.receiveShadow = true;
    scene.add(apron);
    // пучки травы (детализация газона)
    const tuftGeo = new THREE.ConeGeometry(0.016, 0.07, 4);
    const tuftMat = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true });
    const tufts = new THREE.InstancedMesh(tuftGeo, tuftMat, 260);
    const tuftColors = ['#2f9350', '#39a55a', '#2b8849', '#41ae61'];
    for (let i = 0; i < 260; i++) {
      const px = -11 + Math.random() * 22;
      let pz = 0.9 + Math.random() * 12.5;
      if (Math.hypot(px, pz - SPOT_Z) < 0.45) pz += 0.9;
      this.dummy.position.set(px, 0.045, pz);
      this.dummy.rotation.set((Math.random() - 0.5) * 0.35, Math.random() * 6, (Math.random() - 0.5) * 0.35);
      const sc = 0.5 + Math.random() * 0.7;
      this.dummy.scale.set(sc, sc * (0.8 + Math.random() * 0.6), sc);
      this.dummy.updateMatrix();
      tufts.setMatrixAt(i, this.dummy.matrix);
      this.tmpColor.set(tuftColors[i % tuftColors.length]!);
      tufts.setColorAt(i, this.tmpColor);
    }
    if (tufts.instanceColor) tufts.instanceColor.needsUpdate = true;
    tufts.instanceMatrix.needsUpdate = true;
    scene.add(tufts);

    // разметка
    const lineMat = std('#f5f8ef', { roughness: 0.7 });
    const line = (w: number, d: number, x: number, z: number) => {
      const m = mesh(new THREE.BoxGeometry(w, 0.03, d), lineMat, x, 0.016, z, false);
      m.receiveShadow = true;
      scene.add(m);
    };
    line(64, 0.12, 0, 0);
    line(22, 0.12, 0, 9);
    line(0.12, 9, -11, 4.5);
    line(0.12, 9, 11, 4.5);
    line(12, 0.12, 0, 3.5);
    line(0.12, 3.5, -6, 1.75);
    line(0.12, 3.5, 6, 1.75);
    scene.add(mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.02, 16), lineMat, 0, 0.018, SPOT_Z, false));
    const arc = mesh(new THREE.RingGeometry(5.9, 6.02, 32, 1, Math.PI * 1.5 - 0.62, 1.24), lineMat, 0, 0.017, SPOT_Z, false);
    arc.rotation.x = -Math.PI / 2;
    scene.add(arc);

    // Ворота: только стойки и перекладина (без мелких «столбиков» сзади), аккуратная крупная сетка
    const goalG = new THREE.Group();
    scene.add(goalG);
    const postMat = std('#ffffff', { roughness: 0.3, metalness: 0.08 });
    for (const sx of [-1, 1]) {
      goalG.add(mesh(new THREE.CylinderGeometry(0.065, 0.065, GOAL_H, 16), postMat, sx * GOAL_HALF, GOAL_H / 2, 0));
    }
    const crossbar = mesh(new THREE.CylinderGeometry(0.065, 0.065, GOAL_HALF * 2 + 0.13, 16), postMat, 0, GOAL_H, 0);
    crossbar.rotation.z = Math.PI / 2;
    goalG.add(crossbar);

    const netBaseTex = makeNetTexture();
    const makeNet = (w: number, h: number, rx: number, ry: number) => {
      const tex = netBaseTex.clone();
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(rx, ry);
      tex.needsUpdate = true;
      return new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          opacity: 0.62,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
    };
    const netBack = makeNet(GOAL_HALF * 2, GOAL_H * 0.82, 8, 3);
    netBack.position.set(0, (GOAL_H * 0.82) / 2, -GOAL_DEPTH);
    goalG.add(netBack);
    this.netBack = netBack;
    // наклонный верх сетки от перекладины к задней стенке
    const backTopY = GOAL_H * 0.82;
    const topV = new THREE.Vector2(GOAL_DEPTH, GOAL_H - backTopY);
    const topLen = topV.length();
    const netTop = makeNet(GOAL_HALF * 2, topLen, 8, 2);
    netTop.position.set(0, (GOAL_H + backTopY) / 2, -GOAL_DEPTH / 2);
    netTop.rotation.x = -Math.PI / 2 - Math.atan2(GOAL_H - backTopY, GOAL_DEPTH);
    goalG.add(netTop);
    // боковые стенки сетки (треугольник/трапеция упрощённо — прямоугольник до наклонного верха)
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(-GOAL_DEPTH, 0);
    shape.lineTo(-GOAL_DEPTH, backTopY);
    shape.lineTo(0, GOAL_H);
    shape.closePath();
    const sideGeo = new THREE.ShapeGeometry(shape);
    const sideTex = netBaseTex.clone();
    sideTex.wrapS = sideTex.wrapT = THREE.RepeatWrapping;
    sideTex.repeat.set(3, 3);
    sideTex.needsUpdate = true;
    // UV для ShapeGeometry задаются в координатах фигуры (метрах) — масштабируем через текстуру-обёртку
    const sideMat = new THREE.MeshBasicMaterial({
      map: sideTex,
      transparent: true,
      opacity: 0.58,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const sideTextureScale = 1 / 0.6;
    for (const s of [-1, 1]) {
      const sideMesh = new THREE.Mesh(sideGeo, sideMat.clone());
      sideMesh.material.map = sideTex.clone();
      sideMesh.material.map.wrapS = sideMesh.material.map.wrapT = THREE.RepeatWrapping;
      sideMesh.material.map.repeat.set(sideTextureScale, sideTextureScale);
      sideMesh.material.map.needsUpdate = true;
      sideMesh.position.set(s * GOAL_HALF, 0, 0);
      sideMesh.rotation.y = Math.PI / 2;
      goalG.add(sideMesh);
    }

    // трибуна за воротами
    this.buildStand();

    // баннеры (нейтральные, без привязки к клубу)
    const frontZ = -10.5 - 0.44;
    const addBanner = (x: number, w: number, h: number, tex: THREE.CanvasTexture) => {
      const m = mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, side: THREE.DoubleSide }),
        x,
        2.35,
        frontZ,
        false,
      );
      scene.add(m);
    };
    addBanner(0, 12.5, 2.6, makeBannerTexture('FEDERINHO', '#17335f', '#2f6fd0', '#ffd23f'));
    addBanner(-14.8, 8.5, 2.3, makeBannerTexture('ВПЕРЁД!', '#b9142c', '#1a3f8f', '#ffffff'));
    addBanner(14.8, 8.5, 2.3, makeBannerTexture('МОЯ КОМАНДА', '#7a1745', '#2f6fe0', '#ffffff'));

    // флажки на трибуне
    const miniColors = ['#ffd23f', '#e3263c', '#2f7bff', '#f4f7fb', '#ff8a3d', '#8f174f'];
    for (let i = 0; i < 18; i++) {
      const fx = -25 + i * 2.9 + (Math.random() - 0.5) * 1.2;
      const fy = 4.6 + Math.random() * 1.6;
      const fz = -11.2 - Math.random() * 2;
      scene.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.3, 5), std('#e8edf2'), fx, fy, fz, false));
      const f = mesh(
        new THREE.PlaneGeometry(0.95, 0.6),
        std(miniColors[i % miniColors.length]!, { side: THREE.DoubleSide }),
        fx + 0.48,
        fy + 0.33,
        fz,
        false,
      );
      f.rotation.z = (Math.random() - 0.5) * 0.4;
      f.rotation.y = (Math.random() - 0.5) * 0.5;
      scene.add(f);
    }

    // детализированные рекламные щиты по бокам штрафной
    const adA = makeBoardTexture(['#14335f', '#c9243c', '#e8a52a', '#17335f', '#1c8f8a'], [
      'FEDERINHO', 'ГОЛ!', 'МОЙ ИГРОК', '3D ПЕНАЛЬТИ', 'FEDERINHO CUP',
    ]);
    const adB = makeBoardTexture(['#1c8f8a', '#14335f', '#c9243c', '#e8a52a'], [
      'FAN ZONE', 'ФУТБОЛ', 'FEDERINHO', 'ТРЕНИРУЙСЯ',
    ]);
    const addBoard = (w: number, x: number, z: number, rotY: number, tex: THREE.CanvasTexture) => {
      const m = mesh(new THREE.BoxGeometry(w, 0.95, 0.16), std('#ffffff', { map: tex, roughness: 0.5 }), x, 0.55, z);
      m.rotation.y = rotY;
      scene.add(m);
      const frame = mesh(new THREE.BoxGeometry(w + 0.14, 1.09, 0.08), std('#20262f'), x, 0.55, z, false);
      frame.rotation.y = rotY;
      frame.position.x -= Math.sin(rotY) * 0.05;
      frame.position.z -= Math.cos(rotY) * 0.05;
      scene.add(frame);
      for (const k of [-0.38, 0.38]) {
        scene.add(
          mesh(
            new THREE.CylinderGeometry(0.04, 0.04, 0.55, 6),
            std('#8a94a3'),
            x + Math.cos(rotY) * w * k + Math.sin(rotY) * 0.08,
            0.15,
            z - Math.sin(rotY) * w * k + Math.cos(rotY) * 0.08,
            false,
          ),
        );
      }
    };
    addBoard(14, -13.4, 6.2, Math.PI / 2 + 0.22, adA);
    addBoard(14, 13.4, 6.2, -Math.PI / 2 - 0.22, adB);

    // прожекторы
    const glowTex = makeGlowTexture();
    const addTower = (x: number, z: number) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      const metal = std('#5a6678', { metalness: 0.4, roughness: 0.5 });
      g.add(mesh(new THREE.CylinderGeometry(0.22, 0.38, 19, 8), metal, 0, 9.5, 0));
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        g.add(mesh(new THREE.BoxGeometry(0.1, 19, 0.1), metal, Math.cos(a) * 0.19, 9.5, Math.sin(a) * 0.19, false));
      }
      const head = mesh(new THREE.BoxGeometry(5.4, 2.5, 0.7), std('#31415a', { metalness: 0.3 }), 0, 19.6, 0);
      head.lookAt(new THREE.Vector3(0, 1.5, 8));
      g.add(head);
      const lampMat = new THREE.MeshStandardMaterial({ color: '#fff6d8', emissive: '#fff6d8', emissiveIntensity: 2.4, roughness: 0.4 });
      for (let i = 0; i < 2; i++) {
        for (let j = 0; j < 4; j++) {
          const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.9, 0.12), lampMat);
          lamp.position.set((j - 1.5) * 1.12, (i - 0.5) * 0.98, 0.4);
          head.add(lamp);
        }
      }
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: '#fff2cc',
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      sprite.scale.set(11, 11, 1);
      sprite.position.set(0, 19.6, 0.6);
      g.add(sprite);
      scene.add(g);
    };
    addTower(-23, -7.5);
    addTower(23, -7.5);
    addTower(-20, 9);
    addTower(20, 9);

    // мяч (фасеточный футбольный)
    this.ball = new THREE.Group();
    const ballMesh = makeSoccerBall(BALL_R);
    this.ball.add(ballMesh);
    this.ball.position.set(0, BALL_Y0, SPOT_Z);
    scene.add(this.ball);

    // бьющий (№10)
    const home = opts.homeColors ?? { kit1: '#e3263c', kit2: '#1b3f8f', shorts: '#1b3f8f', socks: '#e3263c' };
    this.kicker = makePlayer({
      kit1: home.kit1,
      kit2: home.kit2,
      shorts: home.shorts,
      socks: home.socks,
      skin: '#eab68f',
      hair: '#2c1c12',
      number: 10,
      hairStyle: 0,
      boots: '#f2f2ec',
    });
    this.kicker.group.scale.setScalar(0.72);
    this.kicker.group.position.copy(this.kickerBase);
    this.kicker.group.rotation.y = Math.PI - 0.28;
    scene.add(this.kicker.group);

    // вратарь (в пропорциях ворот: ~1.87 м против 2.44 м)
    const kp = opts.keeperColors ?? { kit1: '#3ddc84', kit2: '#156b3f', shorts: '#1b2a3a', socks: '#3ddc84' };
    this.keeper = makePlayer({
      kit1: kp.kit1,
      kit2: kp.kit2,
      shorts: kp.shorts,
      socks: kp.socks,
      skin: '#eab68f',
      hair: '#3a2114',
      number: 1,
      mode: 'gk',
      hairStyle: 2,
      boots: '#22262e',
    });
    this.keeper.group.scale.setScalar(0.72);
    this.keeper.group.position.copy(this.keeperBase);
    scene.add(this.keeper.group);

    // прицел (виден перед вратарём)
    this.aimGroup = new THREE.Group();
    this.aimMat = new THREE.MeshBasicMaterial({ color: '#ffd23f', depthTest: false, transparent: true });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.17, 0.225, 28), this.aimMat);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.045, 16), this.aimMat);
    for (let i = 0; i < 4; i++) {
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.038), this.aimMat);
      const a = (i * Math.PI) / 2;
      bar.position.set(Math.cos(a) * 0.34, Math.sin(a) * 0.34, 0);
      bar.rotation.z = a;
      this.aimGroup.add(bar);
    }
    this.aimGroup.add(ring, dot);
    this.aimGroup.position.set(0, this.aimY, 1.0);
    this.aimGroup.renderOrder = 10;
    scene.add(this.aimGroup);

    const LINE_POINTS = 24;
    const lineGeo = new THREE.BufferGeometry();
    const pos = new Float32Array(LINE_POINTS * 3);
    lineGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.aimLinePositions = lineGeo.getAttribute('position') as THREE.BufferAttribute;
    this.aimLineGeo = lineGeo;
    this.aimLine = new THREE.Line(
      lineGeo,
      new THREE.LineBasicMaterial({ color: '#ffe27a', transparent: true, opacity: 0.7, depthTest: false }),
    );
    this.aimLine.visible = false;
    this.aimLine.renderOrder = 9;
    scene.add(this.aimLine);

    // конфетти
    const count = 150;
    const confMat = new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide });
    this.confetti = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.028, 0.18), confMat, count);
    const palette = ['#ffd23f', '#e3263c', '#2f7bff', '#f4f7fb', '#53e08a', '#ff8a3d', '#b06cff'];
    for (let i = 0; i < count; i++) {
      this.confettiBits.push({
        x: -20 + Math.random() * 40,
        y: 2 + Math.random() * 13,
        z: -9 + Math.random() * 9,
        vy: 0.5 + Math.random() * 0.9,
        vx: (Math.random() - 0.5) * 0.5,
        vz: (Math.random() - 0.5) * 0.3,
        rx: Math.random() * 6,
        ry: Math.random() * 6,
        sx: 0.6 + Math.random() * 0.9,
        sy: 0.6 + Math.random() * 0.9,
        sz: 0.6 + Math.random() * 0.9,
      });
      this.tmpColor.set(palette[i % palette.length]!);
      this.confetti.setColorAt(i, this.tmpColor);
    }
    if (this.confetti.instanceColor) this.confetti.instanceColor.needsUpdate = true;
    scene.add(this.confetti);

    this.resize();
  }

  private buildStand(): void {
    const scene = this.scene;
    const len = 58;
    const rows = 8;
    const rowDepth = 1.5;
    const rowRise = 0.7;
    const rowZ = -10.5;
    const g = new THREE.Group();
    g.position.set(0, 0, rowZ);
    g.rotation.y = Math.PI;

    const seatPalette = ['#e3263c', '#2f6fd0', '#ffd23f', '#f4f7fb', '#2f7bff', '#ff8a3d'];
    const skinTones = ['#f2c39c', '#e0a578', '#c88a5e', '#f7d7bd', '#a86f4b'];
    const hairTones = ['#3a2114', '#1e1712', '#6b431f', '#d9b04c', '#8a8f98', '#b5452f'];
    const bodyGeo = new THREE.CylinderGeometry(0.12, 0.185, 0.44, 6);
    const headGeo = new THREE.IcosahedronGeometry(0.145, 0);
    const hairGeo = new THREE.SphereGeometry(0.15, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55);
    const bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true });
    const headMat = new THREE.MeshStandardMaterial({ roughness: 0.8, flatShading: true });
    const hairMat = new THREE.MeshStandardMaterial({ roughness: 0.92, flatShading: true });

    const stepMat = std('#2b4f8f');
    const stepAlt = std('#25447c');
    const seatsPerRow = Math.floor(len / 1.0);
    const body = new THREE.InstancedMesh(bodyGeo, bodyMat, seatsPerRow * rows);
    const heads = new THREE.InstancedMesh(headGeo, headMat, seatsPerRow * rows);
    const hairs = new THREE.InstancedMesh(hairGeo, hairMat, seatsPerRow * rows);
    let ci = 0;
    for (let r = 0; r < rows; r++) {
      const step = mesh(new THREE.BoxGeometry(len, rowRise, rowDepth), r % 2 ? stepAlt : stepMat, 0, 0.4 + r * rowRise, r * rowDepth + 1.2);
      g.add(step);
      for (let s = 0; s < seatsPerRow; s++) {
        if (Math.random() < 0.1) continue;
        const px = -len / 2 + 0.5 + s * 1.0 + (Math.random() - 0.5) * 0.16;
        const py = 0.4 + r * rowRise + rowRise / 2;
        const pz = r * rowDepth + 1.2;
        const sc = 0.82 + Math.random() * 0.34;
        const wob = (Math.random() - 0.5) * 0.5;
        this.dummy.position.set(px, py + 0.24 * sc, pz);
        this.dummy.rotation.set(0, wob, 0);
        this.dummy.scale.set(sc, sc, sc);
        this.dummy.updateMatrix();
        body.setMatrixAt(ci, this.dummy.matrix);
        this.tmpColor.set(seatPalette[Math.floor(Math.random() * seatPalette.length)]!);
        body.setColorAt(ci, this.tmpColor);
        this.dummy.position.set(px, py + 0.6 * sc, pz);
        this.dummy.updateMatrix();
        heads.setMatrixAt(ci, this.dummy.matrix);
        this.tmpColor.set(skinTones[Math.floor(Math.random() * skinTones.length)]!);
        heads.setColorAt(ci, this.tmpColor);
        this.dummy.position.set(px, py + 0.65 * sc, pz - 0.015);
        this.dummy.scale.set(sc * 1.02, sc * 0.9, sc * 1.02);
        this.dummy.updateMatrix();
        hairs.setMatrixAt(ci, this.dummy.matrix);
        this.tmpColor.set(hairTones[Math.floor(Math.random() * hairTones.length)]!);
        hairs.setColorAt(ci, this.tmpColor);
        ci++;
      }
    }
    body.count = ci;
    heads.count = ci;
    hairs.count = ci;
    body.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    hairs.instanceMatrix.needsUpdate = true;
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
    if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
    if (hairs.instanceColor) hairs.instanceColor.needsUpdate = true;
    g.add(body, heads, hairs);

    g.add(mesh(new THREE.BoxGeometry(len, 1.0, 0.35), std('#d9d3c7'), 0, 0.5, 0.4));
    const backH = 5.6 + rows * rowRise;
    g.add(mesh(new THREE.BoxGeometry(len, backH, 0.8), std('#1f3a6d'), 0, backH / 2, 1.2 + rows * rowDepth + 0.4));
    const roofY = 6.0 + rows * rowRise;
    const roofD = rows * rowDepth + 3.6;
    const roofZ = 1.3 + (rows * rowDepth) / 2;
    g.add(mesh(new THREE.BoxGeometry(len + 2.5, 0.4, roofD), std('#2f6fb5'), 0, roofY, roofZ));
    const tileA = std('#3a80c8', { roughness: 0.8 });
    const tileB = std('#2a63a4', { roughness: 0.8 });
    const tileLen = 2.2;
    const tiles = Math.floor((len + 2.5) / tileLen);
    for (let r = 0; r < 3; r++) {
      for (let i = 0; i < tiles; i++) {
        g.add(
          mesh(
            new THREE.BoxGeometry(tileLen * 0.94, 0.1, (roofD / 3) * 0.92),
            (i + r) % 2 ? tileA : tileB,
            -(len + 2.5) / 2 + tileLen * (i + 0.5),
            roofY + 0.25 + r * 0.03,
            roofZ - roofD / 2 + (roofD / 3) * (r + 0.5),
            false,
          ),
        );
      }
    }
    const trussMat = std('#d7dde5', { metalness: 0.3, roughness: 0.5 });
    const trusses = 5;
    for (let i = 0; i <= trusses; i++) {
      const tx = -len / 2 + (len * i) / trusses;
      g.add(mesh(new THREE.BoxGeometry(0.24, roofY, 0.24), trussMat, tx, roofY / 2, 1.2 + rows * rowDepth + 0.6, false));
      g.add(mesh(new THREE.BoxGeometry(0.18, 0.18, roofD), trussMat, tx, roofY - 0.05, roofZ, false));
    }
    g.add(mesh(new THREE.BoxGeometry(len + 2.6, 0.55, 0.35), std('#f7f3ea'), 0, roofY, -0.45, false));
    g.add(mesh(new THREE.BoxGeometry(len + 2.6, 0.28, 0.4), std('#1f3a6d'), 0, roofY - 0.28, -0.5, false));
    scene.add(g);
  }

  // -------------------------------------------------------------------------
  // Управление
  // -------------------------------------------------------------------------
  private handleKey(e: KeyboardEvent, down: boolean): void {
    if (this.disposed) return;
    const code = e.code;
    if (code === 'Escape') {
      if (down) this.cb.onExitRequest?.();
      return;
    }
    const tracked = [
      'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'KeyL', 'Space',
    ];
    if (!tracked.includes(code)) return;
    e.preventDefault();
    if (this.paused || this.state === 'done') return;
    if (down) this.keys.add(code);
    else this.keys.delete(code);
    const shootKey = code === 'KeyL' || code === 'Space';
    if (down && shootKey && this.state === 'aim') {
      this.state = 'charging';
      this.power = 0;
      this.aimLine.visible = true;
    } else if (!down && shootKey && this.state === 'charging') {
      this.beginKick();
    }
  }

  /** Кривая траектория-подсказка от мяча к цели с учётом закрутки (как в EA FC). */
  private updateAimPreview(): void {
    const N = 24;
    const power = this.state === 'charging' ? Math.max(0.14, this.power) : 0.55;
    const T = 0.54 - 0.22 * power;
    const vz = -SPOT_Z / T;
    const vy0 = (this.aimY - BALL_Y0 + 0.5 * GRAVITY * T * T) / T;
    const ax = this.curl * 24;
    const vx0 = (this.aimX - 0.5 * ax * T * T) / T;
    for (let i = 0; i < N; i++) {
      const k = i / (N - 1);
      const tt = k * T;
      const x = vx0 * tt + 0.5 * ax * tt * tt;
      const y = Math.max(BALL_R * 0.6, BALL_Y0 + vy0 * tt - 0.5 * GRAVITY * tt * tt);
      const z = Math.max(0.25, SPOT_Z + vz * tt);
      this.aimLinePositions.setXYZ(i, x, y, z);
    }
    this.aimLinePositions.needsUpdate = true;
    this.aimLineGeo?.setDrawRange(0, N);
    const mat = this.aimLine.material as THREE.LineBasicMaterial;
    mat.color.set(Math.abs(this.curl) > 0.08 ? (this.curl > 0 ? '#7ed6ff' : '#ffb15c') : '#ffe27a');
    mat.opacity = this.state === 'charging' ? 0.85 : 0.6;
  }

  private computeShot(): PendingShot {
    const power = Math.max(0.14, this.power);
    const T = 0.54 - 0.22 * power;
    const sx = 0;
    const sy = BALL_Y0;
    const sz = SPOT_Z;
    const vz = -sz / T;
    const vy0 = (this.aimY - sy + 0.5 * GRAVITY * T * T) / T;
    const ax = this.curl * 24; // боковое ускорение (закрутка)
    const vx0 = (this.aimX - sx - 0.5 * ax * T * T) / T;
    // где мяч пересечёт плоскость вратаря
    const tK = (sz - KEEPER_Z) / -vz;
    const crossX = sx + vx0 * tK + 0.5 * ax * tK * tK;
    const crossY = sy + vy0 * tK - 0.5 * GRAVITY * tK * tK;
    // вратарь читает начальное направление (закрутка может его обмануть)
    const readSide: -1 | 1 = vx0 >= 0 ? 1 : -1;
    const guessProb = 0.6 - 0.16 * power;
    let dir: -1 | 0 | 1;
    if (Math.abs(crossX) < 0.95 && Math.random() < 0.5) dir = 0;
    else dir = Math.random() < guessProb ? readSide : (-readSide as -1 | 1);
    // досягаемость рук (зависит от силы удара)
    const reach = dir === 0 ? 0.95 : 1.05 + 0.25 * power;
    const handX = dir === 0 ? 0 : dir * 2.08;
    const saved =
      crossY < 2.2 &&
      crossY > 0.05 &&
      (dir === 0 ? Math.abs(crossX) < reach : Math.abs(crossX - handX) < reach);
    return { vx0, vy0, vz, ax, T, saved, keeperDir: dir };
  }

  private beginKick(): void {
    if (this.state !== 'charging') return;
    this.power = Math.max(0.14, this.power);
    this.lastPower = this.power;
    this.pending = this.computeShot();
    this.diveDir = this.pending.keeperDir;
    this.state = 'kick';
    this.kickClock = 0;
    this.diveClock = 0;
    this.shotResolved = false;
    this.aimLine.visible = false;
    this.aimGroup.visible = false;
    this.cb.onHud?.({ shots: this.shots, goals: this.goals, power: this.power, curl: this.curl, charging: false });
  }

  private launchBall(): void {
    const p = this.pending;
    if (!p) return;
    this.ballVel.set(p.vx0, p.vy0, p.vz);
    this.ballMode = 'flight';
    this.state = 'flight';
    this.flightTime = 0;
    this.diveClock = 0;
    sound.shot(this.lastPower);
  }

  private resolveShot(kind: PenaltyOutcome): void {
    if (this.shotResolved) return;
    this.shotResolved = true;
    this.shots++;
    if (kind === 'goal') {
      this.goals++;
      this.netPulse = 1;
      sound.goal();
      this.cb.onBanner?.({
        kind: 'goal',
        title: 'ГОЛ!',
        sub: this.lastPower > 0.75 ? 'Мощный удар!' : this.curl !== 0 ? 'С закруткой!' : 'Точно в цель!',
      });
    } else if (kind === 'save') {
      sound.save();
      this.cb.onBanner?.({ kind: 'save', title: 'СЕЙВ!', sub: 'Вратарь дотянулся' });
    } else {
      sound.post();
      this.cb.onBanner?.({ kind: 'miss', title: 'МИМО!', sub: 'Чуть-чуть не попал' });
    }
    this.cb.onShotResolved?.({
      outcome: kind,
      shots: this.shots,
      goals: this.goals,
      power: this.lastPower,
    });
    this.cb.onHud?.({ shots: this.shots, goals: this.goals, power: this.power, curl: this.curl, charging: false });
    this.state = 'result';
    this.resultTimer = kind === 'goal' ? 2.0 : 1.7;
  }

  private resetShot(): void {
    this.cb.onBanner?.(null);
    this.state = 'aim';
    this.power = 0;
    this.curl = 0;
    this.pending = null;
    this.shotResolved = false;
    this.ballMode = 'spot';
    this.ball.position.set(0, BALL_Y0, SPOT_Z);
    this.ball.rotation.set(0, 0, 0);
    this.ballVel.set(0, 0, 0);
    this.keeper.group.position.copy(this.keeperBase);
    this.keeper.group.rotation.set(0, 0, 0);
    this.diveDir = 0;
    this.diveClock = 0;
    this.kickClock = 0;
    this.kicker.group.position.copy(this.kickerBase);
    this.kicker.group.rotation.set(0, Math.PI - 0.28, 0);
    this.applyIdlePose();
    this.aimGroup.visible = true;
    this.aimLine.visible = false;
    this.netPulse = 0;
    this.cb.onHud?.({ shots: this.shots, goals: this.goals, power: 0, curl: 0, charging: false });
  }

  resetSeries(): void {
    this.shots = 0;
    this.goals = 0;
    this.paused = false;
    this.resetShot();
  }

  setPaused(p: boolean): void {
    this.paused = p;
    if (p) this.keys.clear();
    else this.clock.getDelta();
  }

  resize(): void {
    const w = this.scene && this.renderer ? this.renderer.domElement.clientWidth || innerWidth : innerWidth;
    const h = this.renderer ? this.renderer.domElement.clientHeight || innerHeight : innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('resize', this.onResize);
    this.scene.traverse((obj) => {
      const anyObj = obj as THREE.Mesh;
      if (anyObj.geometry) anyObj.geometry.dispose();
      const mat = anyObj.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    this.renderer.dispose();
  }

  // -------------------------------------------------------------------------
  // Позы
  // -------------------------------------------------------------------------
  private applyIdlePose(): void {
    const k = this.kicker;
    k.armL.rotation.set(0, 0, -0.1);
    k.armR.rotation.set(0, 0, 0.1);
    k.legL.rotation.set(0, 0, 0);
    k.legR.rotation.set(0, 0, 0);
    const gk = this.keeper;
    gk.armL.rotation.set(-0.35, 0, -0.95);
    gk.armR.rotation.set(-0.35, 0, 0.95);
    gk.legL.rotation.set(0.12, 0, -0.08);
    gk.legR.rotation.set(0.12, 0, 0.08);
  }

  private animateKeeper(dt: number, t: number): void {
    const gk = this.keeper;
    if (this.state === 'flight' || this.state === 'result') {
      // полёт в угол: корпус поднимается и наклоняется, ноги поджимаются — без ухода в газон
      this.diveClock += dt;
      const kd = clamp(this.diveClock / DIVE_TIME, 0, 1);
      const ease = 1 - Math.pow(1 - kd, 2.2);
      const d = this.diveDir;
      gk.group.position.x = d * 2.05 * ease;
      gk.group.position.z = KEEPER_Z;
      gk.group.position.y = ease * 0.36 + Math.sin(kd * Math.PI) * 0.2;
      gk.group.rotation.z = -d * 1.16 * ease;
      gk.group.rotation.x = 0;
      if (d !== 0) {
        gk.armL.rotation.set(-0.2, 0, -0.95 - ease * 1.55);
        gk.armR.rotation.set(-0.2, 0, 0.95 + ease * 1.55);
        gk.legL.rotation.set(0.15 + ease * 0.55, 0, -0.08 - ease * 0.18);
        gk.legR.rotation.set(0.15 - ease * 0.35, 0, 0.08 + ease * 0.2);
      } else {
        gk.armL.rotation.set(-0.45, 0, -0.95 - ease * 0.6);
        gk.armR.rotation.set(-0.45, 0, 0.95 + ease * 0.6);
        gk.legL.rotation.set(0.2 + ease * 0.35, 0, -0.08 - ease * 0.1);
        gk.legR.rotation.set(0.2 + ease * 0.35, 0, 0.08 + ease * 0.1);
      }
      return;
    }
    // стойка вратаря: стоит по центру, не следит за прицелом — только лёгкое покачивание
    this.diveClock = 0;
    const bob = Math.abs(Math.sin(t * 2.6)) * 0.02;
    gk.group.position.set(0, bob, KEEPER_Z);
    gk.group.rotation.set(0, 0, Math.sin(t * 1.3) * 0.035);
    gk.armL.rotation.set(-0.35 + Math.sin(t * 2.2) * 0.05, 0, -0.95);
    gk.armR.rotation.set(-0.35 - Math.sin(t * 2.2) * 0.05, 0, 0.95);
    gk.legL.rotation.set(0.12 + bob * 2, 0, -0.08);
    gk.legR.rotation.set(0.12 + bob * 2, 0, 0.08);
  }

  private animateKicker(_dt: number, t: number): void {
    const k = this.kicker;
    if (this.state === 'charging') {
      // замах: плавный шаг назад, перенос веса на опорную, замах правой
      const p = smoothstep(0, 0.55, this.power);
      k.group.position.set(
        this.kickerBase.x + 0.07 * p,
        0,
        this.kickerBase.z + 0.14 * p,
      );
      k.group.rotation.set(0.04 + 0.05 * p, Math.PI - 0.28 + 0.04 * p, 0);
      k.legL.rotation.set(-0.1 * p, 0, 0);
      k.legR.rotation.set(0.5 * p, 0, 0);
      k.armL.rotation.set(-0.3 * p, 0, -0.1 - 0.1 * p);
      k.armR.rotation.set(0.26 * p, 0, 0.1 + 0.1 * p);
      return;
    }
    if (this.state === 'kick' || this.state === 'flight' || this.state === 'result') {
      if (this.pending) {
        const kt = clamp(this.kickClock / KICK_TOTAL, 0, 1);
        if (kt < 1 || this.kickClock < KICK_TOTAL + 0.05) {
          const approach = smoothstep(0, 0.52, kt);
          const kx = THREE.MathUtils.lerp(this.kickerBase.x, this.kickerContact.x, approach);
          const kz = THREE.MathUtils.lerp(this.kickerBase.z, this.kickerContact.z, approach);
          // лёгкий беговой подскок
          const runBob = Math.abs(Math.sin(kt * Math.PI * 4.5)) * 0.028 * (1 - smoothstep(0.34, 0.5, kt));
          k.group.position.set(kx, runBob + approach * 0.015, kz);
          k.group.rotation.y = THREE.MathUtils.lerp(Math.PI - 0.28, Math.PI - 0.05, approach);
          // фазы удара (плавно, без рывков)
          const windup = smoothstep(0.42, 0.66, kt);
          const swing = smoothstep(0.66, 0.8, kt);
          const follow = smoothstep(0.8, 1, kt);
          // разбег: шаги
          const runAmp = (1 - smoothstep(0.26, 0.46, kt)) * 0.55;
          const runPhase = Math.sin(kt * Math.PI * 4.5);
          const legRRun = runPhase * runAmp;
          const legLRun = -runPhase * runAmp;
          // правая нога: замах +0.95 → свинг -1.2 → проводка -0.55
          const legRKick = windup * 0.95 - swing * 2.15 + follow * 0.6;
          const legR = legRRun * (1 - windup) + legRKick;
          const legL = legLRun * (1 - windup) - windup * 0.14 - swing * 0.05;
          k.legR.rotation.x = legR;
          k.legL.rotation.x = legL;
          // корпус: плавный наклон вперёд на ударе
          const kickLean = Math.sin(clamp((kt - 0.58) / 0.36, 0, 1) * Math.PI);
          k.group.rotation.x = 0.03 + approach * 0.06 + kickLean * 0.15;
          k.group.rotation.z = -kickLean * 0.05 * 1;
          // руки: мах на разбеге, баланс на ударе
          const armSwingRun = runPhase * runAmp * 0.85;
          k.armL.rotation.set(
            -armSwingRun * (1 - windup) - windup * 0.35 - kickLean * 0.35,
            0,
            -0.1 - kickLean * 0.22,
          );
          k.armR.rotation.set(
            armSwingRun * (1 - windup) + windup * 0.22 + kickLean * 0.2,
            0,
            0.1 + kickLean * 0.16,
          );
          return;
        }
      }
    }
    // ожидание: дыхание
    k.group.position.set(this.kickerBase.x, Math.abs(Math.sin(t * 1.7)) * 0.012, this.kickerBase.z);
    k.group.rotation.set(0, Math.PI - 0.28, 0);
    k.legL.rotation.set(0, 0, 0);
    k.legR.rotation.set(0, 0, 0);
    k.armL.rotation.set(Math.sin(t * 1.7) * 0.03, 0, -0.1);
    k.armR.rotation.set(-Math.sin(t * 1.7) * 0.03, 0, 0.1);
  }

  // -------------------------------------------------------------------------
  // Цикл
  // -------------------------------------------------------------------------
  private loop = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.clock.getDelta());
    if (this.paused) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    const t = this.clock.elapsedTime;
    this.update(dt, t);
    this.renderer.render(this.scene, this.camera);
  };

  private update(dt: number, t: number): void {
    // ----- Прицел / заряд / закрутка -----
    if (this.state === 'aim' || this.state === 'charging') {
      const ax =
        (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
        (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
      const ay =
        (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
        (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
      const spd = 3.1 * dt;
      this.aimX = clamp(this.aimX + ax * spd, -(GOAL_HALF - 0.45), GOAL_HALF - 0.45);
      this.aimY = clamp(this.aimY + ay * spd, 0.28, GOAL_H - 0.28);
      // закрутка Q/E (плавно)
      const cIn = (this.keys.has('KeyE') ? 1 : 0) - (this.keys.has('KeyQ') ? 1 : 0);
      if (cIn !== 0) this.curl = clamp(this.curl + cIn * dt * 2.4, -1, 1);
      this.aimGroup.position.set(this.aimX, this.aimY, 1.0);
      this.aimGroup.scale.setScalar(1 + Math.sin(t * 6) * 0.05);
      const col = this.state === 'charging' ? '#ff7a45' : '#ffd23f';
      this.aimMat.color.set(col);
      if (this.state === 'charging') {
        this.power = Math.min(1, this.power + dt / 0.9);
        this.cb.onHud?.({
          shots: this.shots,
          goals: this.goals,
          power: this.power,
          curl: this.curl,
          charging: true,
        });
      } else if (Math.abs(this.curl) > 0.001) {
        this.cb.onHud?.({
          shots: this.shots,
          goals: this.goals,
          power: this.power,
          curl: this.curl,
          charging: false,
        });
      }
      const showPreview = this.state === 'charging' || Math.abs(this.curl) > 0.08;
      this.aimLine.visible = showPreview;
      if (showPreview) this.updateAimPreview();
    }

    // ----- Удар: разбег и контакт с мячом -----
    if (this.state === 'kick') {
      this.kickClock += dt;
      if (this.kickClock >= KICK_CONTACT) {
        this.launchBall();
      }
    } else if (this.state === 'flight' || this.state === 'result') {
      this.kickClock += dt;
    }

    // ----- Полёт мяча (реальная физика) -----
    if (this.state === 'flight' && this.ballMode === 'flight') {
      this.flightTime += dt;
      const b = this.ball.position;
      // интеграция: гравитация + боковое ускорение закрутки
      const p = this.pending;
      if (p) {
        this.ballVel.x += p.ax * dt;
        this.ballVel.y -= GRAVITY * dt;
      }
      b.x += this.ballVel.x * dt;
      b.y += this.ballVel.y * dt;
      b.z += this.ballVel.z * dt;
      // вращение мяча
      this.ball.rotation.x -= (Math.abs(this.ballVel.z) * dt) / BALL_R;
      this.ball.rotation.y += (this.ballVel.x * dt) / BALL_R;
      if (b.y < BALL_R) {
        b.y = BALL_R;
        this.ballVel.y = Math.abs(this.ballVel.y) * 0.4;
      }
      // плоскость вратаря: сейв с реальным отскоком от перчаток
      if (p && b.z <= KEEPER_Z && !this.shotResolved) {
        if (p.saved) {
          // точка контакта — руки вратаря
          const dir = p.keeperDir;
          const handX = dir === 0 ? 0 : dir * 2.08;
          const handY = Math.max(0.6, Math.min(2.15, b.y));
          // отбиваем мяч в сторону/вверх/в поле
          const sideOut = dir !== 0 ? dir : Math.sign(b.x) || 1;
          this.ballVel.set(
            sideOut * (2.2 + Math.random() * 1.2),
            2.4 + Math.random() * 1.2,
            3.2 + Math.random() * 1.6,
          );
          b.z = KEEPER_Z + 0.05;
          b.x = handX - sideOut * 0.28;
          b.y = handY;
          // маленькая вспышка-удар в перчатках
          this.diveClock = Math.max(this.diveClock, DIVE_TIME * 0.85);
          this.ballMode = 'save';
          this.resolveShot('save');
        }
        // если не сейв — летит дальше к линии ворот
      }
      // линия ворот
      if (b.z <= 0.02 && !this.shotResolved) {
        const inside = Math.abs(b.x) <= GOAL_HALF - 0.04 && b.y <= GOAL_H - 0.04 && b.y > 0.02;
        if (inside) {
          this.ballMode = 'net';
          this.ballVel.multiplyScalar(0.5);
          this.netPulse = 1;
          this.resolveShot('goal');
        } else {
          // штанга или мимо
          const hitPost = Math.abs(Math.abs(b.x) - GOAL_HALF) < 0.22 && b.y < GOAL_H;
          if (hitPost) {
            this.ballVel.x = -Math.sign(b.x) * 3.2;
            this.ballVel.z = 2.2;
            this.ballVel.y = 1.8;
          }
          this.ballMode = 'save';
          this.resolveShot('miss');
        }
      }
    } else if (this.state === 'result') {
      if (this.ballMode === 'net') {
        // мягкая сетка: сильное сопротивление, мяч запутывается и падает вниз, без отскока «от стены»
        const drag = Math.exp(-5.2 * dt);
        this.ballVel.x *= drag;
        this.ballVel.z *= drag;
        this.ballVel.y -= GRAVITY * 0.32 * dt;
        this.ballVel.y *= Math.exp(-1.8 * dt);
        this.ball.position.addScaledVector(this.ballVel, dt);
        const zLimit = -GOAL_DEPTH + BALL_R + 0.1;
        if (this.ball.position.z < zLimit) {
          this.ball.position.z = zLimit;
          this.ballVel.z = -this.ballVel.z * 0.08;
          this.ballVel.x *= 0.55;
          this.ballVel.y *= 0.6;
          this.netPulse = Math.max(this.netPulse, 0.8);
        }
        const xLimit = GOAL_HALF - BALL_R - 0.08;
        if (Math.abs(this.ball.position.x) > xLimit) {
          this.ball.position.x = Math.sign(this.ball.position.x) * xLimit;
          this.ballVel.x = -this.ballVel.x * 0.08;
          this.ballVel.z *= 0.5;
        }
        if (this.ball.position.y < BALL_R) {
          this.ball.position.y = BALL_R;
          this.ballVel.y = Math.abs(this.ballVel.y) * 0.12;
          this.ballVel.x *= 0.55;
          this.ballVel.z *= 0.55;
          if (Math.abs(this.ballVel.y) < 0.15) this.ballVel.set(0, 0, 0);
        }
      } else if (this.ballMode === 'save') {
        // отбитый мяч летит по полю и скачет
        this.ballVel.y -= GRAVITY * dt;
        this.ball.position.addScaledVector(this.ballVel, dt);
        if (this.ball.position.y < BALL_R) {
          this.ball.position.y = BALL_R;
          this.ballVel.y = Math.abs(this.ballVel.y) * 0.45;
          this.ballVel.x *= 0.72;
          this.ballVel.z *= 0.72;
          if (Math.abs(this.ballVel.y) < 0.4) this.ballVel.set(0, 0, 0);
        }
        this.ball.rotation.x -= (Math.hypot(this.ballVel.x, this.ballVel.z) * dt) / BALL_R;
      }
      this.resultTimer -= dt;
      if (this.resultTimer <= 0) {
        if (this.shots >= SERIES_SHOTS) {
          this.state = 'done';
          this.cb.onBanner?.(null);
          this.cb.onSeriesEnd?.({ shots: this.shots, goals: this.goals });
        } else {
          this.resetShot();
        }
      }
    } else if (this.state === 'aim' || this.state === 'charging') {
      this.ball.position.y = BALL_Y0 + Math.abs(Math.sin(t * 2.2)) * 0.004;
    }

    // ----- Персонажи -----
    this.animateKeeper(dt, t);
    this.animateKicker(dt, t);

    // сетка колышется при голе
    if (this.netPulse > 0) {
      this.netPulse = Math.max(0, this.netPulse - dt * 1.4);
      if (this.netBack) {
        this.netBack.position.z = -GOAL_DEPTH + Math.sin(t * 26) * 0.045 * this.netPulse;
      }
    } else if (this.netBack) {
      this.netBack.position.z = -GOAL_DEPTH;
    }

    // конфетти
    for (let i = 0; i < this.confettiBits.length; i++) {
      const c = this.confettiBits[i]!;
      c.y -= c.vy * dt;
      c.x += c.vx * dt + Math.sin(t * 1.5 + i) * 0.25 * dt;
      c.z += c.vz * dt;
      if (c.y < 0.2) {
        c.y = 12 + Math.random() * 2;
        c.x = -20 + Math.random() * 40;
      }
      this.dummy.position.set(c.x, c.y, c.z);
      this.dummy.rotation.set(c.rx + t * c.sx, c.ry + t * c.sy, t * c.sz);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.confetti.setMatrixAt(i, this.dummy.matrix);
    }
    this.confetti.instanceMatrix.needsUpdate = true;
  }
}
