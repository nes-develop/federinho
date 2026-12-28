/**
 * v0.5 — 3D-режим «Пенальти» (вид сзади, Three.js).
 * Отдельная мини-сцена: ночной стадион, ворота с сеткой, вратарь, бьющий,
 * прицел WASD/стрелки, сила по удержанию L/Пробел, серия из 5 ударов.
 * Не влияет на 2D-матч (sim.ts).
 */
import * as THREE from 'three';
import { sound } from './sound';

export type PenaltyOutcome = 'goal' | 'save';

export interface Penalty3DCallbacks {
  onHud?: (info: { shots: number; goals: number; power: number; charging: boolean }) => void;
  onBanner?: (info: { kind: PenaltyOutcome | null; title: string; sub: string } | null) => void;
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

function std(color: THREE.ColorRepresentation, o: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0, ...o });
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

// ---------------------------------------------------------------------------
// Текстуры
// ---------------------------------------------------------------------------

function makeBallTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const x = c.getContext('2d')!;
  x.fillStyle = '#f7f8f5';
  x.fillRect(0, 0, 512, 256);
  // лёгкий объём
  const g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, 'rgba(255,255,255,.35)');
  g.addColorStop(0.5, 'rgba(255,255,255,0)');
  g.addColorStop(1, 'rgba(0,0,0,.16)');
  x.fillStyle = g;
  x.fillRect(0, 0, 512, 256);

  function pentagon(cx: number, cy: number, r: number, rot = 0, color = '#1b2432') {
    x.save();
    x.translate(cx, cy);
    x.rotate(rot);
    x.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) x.moveTo(px, py);
      else x.lineTo(px, py);
    }
    x.closePath();
    x.fillStyle = color;
    x.fill();
    x.strokeStyle = 'rgba(30,38,52,.55)';
    x.lineWidth = 2;
    x.stroke();
    x.restore();
    // швы от вершин пятиугольника
    x.strokeStyle = 'rgba(60,70,86,.35)';
    x.lineWidth = 1.5;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 - Math.PI / 2 + rot;
      x.beginPath();
      x.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      x.lineTo(cx + Math.cos(a) * r * 1.42, cy + Math.sin(a) * r * 1.42);
      x.stroke();
    }
  }
  // ряды пятиугольников (классический мяч)
  const rows = [
    { y: 58, xs: [64, 192, 320, 448], r: 32, rot: 0.1 },
    { y: 150, xs: [0, 128, 256, 384, 512], r: 32, rot: 0.55 },
    { y: 242, xs: [64, 192, 320, 448], r: 30, rot: 0.1 },
  ];
  for (const row of rows) {
    for (const cx of row.xs) pentagon(cx, row.y, row.r, row.rot);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

const numberTexCache = new Map<number, THREE.CanvasTexture>();
function numberTexture(num: number): THREE.CanvasTexture {
  const cached = numberTexCache.get(num);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const x = c.getContext('2d')!;
  x.clearRect(0, 0, 128, 128);
  x.font = '900 86px Arial Black, system-ui';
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
  // рамка и декоративные полосы
  x.strokeStyle = 'rgba(255,255,255,.3)';
  x.lineWidth = 10;
  x.strokeRect(14, 14, 996, 228);
  x.fillStyle = 'rgba(255,255,255,.12)';
  x.fillRect(30, 30, 130, 196);
  x.fillRect(864, 30, 130, 196);
  x.fillStyle = fg;
  x.font = '900 118px Arial Black, system-ui';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  const size = Math.min(118, Math.floor(900 / Math.max(5, text.length) * 1.55));
  x.font = `900 ${size}px Arial Black, system-ui`;
  x.fillText(text, 512, 136);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Детализированный рекламный щит: несколько «спонсорских» секций с графикой. */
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
    // декоративная полоса/узор
    x.fillStyle = 'rgba(255,255,255,.12)';
    x.fillRect(x0, 0, w, 10);
    x.fillStyle = 'rgba(0,0,0,.14)';
    x.fillRect(x0, 86, w, 10);
    // рамка секции
    x.strokeStyle = 'rgba(20,16,12,.55)';
    x.lineWidth = 4;
    x.strokeRect(x0 + 3, 3, w - 6, 90);
    // иконка-мяч
    x.fillStyle = fg[i % fg.length]!;
    x.beginPath();
    x.arc(x0 + 30, 52, 15, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = bg;
    x.beginPath();
    x.arc(x0 + 30, 52, 5, 0, Math.PI * 2);
    x.fill();
    // текст
    x.fillStyle = fg[i % fg.length]!;
    x.font = '900 34px Arial Black, system-ui';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(label, x0 + w / 2 + 16, 52, w - 76);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeNetTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const x = c.getContext('2d')!;
  x.clearRect(0, 0, 128, 128);
  x.strokeStyle = 'rgba(255,255,255,.9)';
  x.lineWidth = 2;
  for (let i = 0; i <= 8; i++) {
    const p = (i * 128) / 8;
    x.beginPath();
    x.moveTo(p, 0);
    x.lineTo(p, 128);
    x.stroke();
    x.beginPath();
    x.moveTo(0, p);
    x.lineTo(128, p);
    x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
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

// ---------------------------------------------------------------------------
// Персонаж (мультяшный, стройнее, с разными причёсками и гладкими руками)
// ---------------------------------------------------------------------------

interface PlayerLook {
  kit1: string;
  kit2: string;
  shorts: string;
  socks: string;
  skin: string;
  hair: string;
  number: number;
  mode?: 'field' | 'gk';
  hairStyle?: number;
  hairLength?: number;
}

function makePlayer(look: PlayerLook): THREE.Group {
  const g = new THREE.Group();
  const mode = look.mode ?? 'field';
  const hairStyle = look.hairStyle ?? 0;
  const mKit1 = std(look.kit1, { roughness: 0.7 });
  const mKit2 = std(look.kit2, { roughness: 0.7 });
  const mShorts = std(look.shorts, { roughness: 0.78 });
  const mSocks = std(look.socks, { roughness: 0.82 });
  const mSkin = std(look.skin, { roughness: 0.55 });
  const mHair = std(look.hair, { roughness: 0.82 });
  const mBoot = std('#f4f6fb', { roughness: 0.42 });
  const mBootDark = std('#22262e', { roughness: 0.5 });
  const mSole = std('#eceae2', { roughness: 0.55 });
  const mGlove = std('#f4f6fb', { roughness: 0.55 });
  const add = (m: THREE.Mesh, cast = true): THREE.Mesh => {
    if (cast) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
    g.add(m);
    return m;
  };

  // ----- Ноги (тоньше, чем в первой версии) -----
  for (const s of [-1, 1]) {
    const lg = new THREE.Group();
    lg.position.set(s * 0.175, 0, 0.01);
    const la = (m: THREE.Mesh): THREE.Mesh => {
      m.castShadow = true;
      m.receiveShadow = true;
      lg.add(m);
      return m;
    };
    // гетры
    la(mesh(new THREE.CylinderGeometry(0.1, 0.115, 0.4, 16), mSocks, 0, 0.48, 0));
    la(mesh(new THREE.CylinderGeometry(0.106, 0.106, 0.05, 16), mKit2, 0, 0.59, 0, false));
    // колено
    la(mesh(new THREE.SphereGeometry(0.098, 12, 10), mLookSkin(look.skin), 0, 0.69, 0));
    // штанина шорт
    const shortLeg = la(mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.3, 16), mShorts, 0, 0.86, 0));
    shortLeg.scale.z = 0.9;
    la(mesh(new THREE.BoxGeometry(0.032, 0.28, 0.05), s < 0 ? mKit1 : mKit2, s * 0.152, 0.86, 0, false));
    // бутса (компактнее)
    const boot = new THREE.Group();
    boot.position.set(0, 0, 0.02);
    const ba = (m: THREE.Mesh): THREE.Mesh => {
      m.castShadow = true;
      boot.add(m);
      return m;
    };
    const sole = ba(mesh(new THREE.BoxGeometry(0.205, 0.058, 0.42), mSole, 0, 0.07, 0.05, false));
    sole.receiveShadow = true;
    ba(mesh(new THREE.BoxGeometry(0.19, 0.135, 0.31), mBoot, 0, 0.165, 0.035));
    const toe = ba(mesh(new THREE.SphereGeometry(0.105, 14, 10), mBoot, 0, 0.15, 0.21));
    toe.scale.set(1.0, 0.86, 1.12);
    const heel = ba(mesh(new THREE.SphereGeometry(0.088, 12, 10), mBoot, 0, 0.155, -0.09));
    heel.scale.set(1.0, 0.95, 0.8);
    ba(mesh(new THREE.BoxGeometry(0.1, 0.045, 0.14), mBootDark, 0, 0.235, 0.13, false));
    for (const lz of [0.07, 0.14]) ba(mesh(new THREE.BoxGeometry(0.12, 0.02, 0.028), mSole, 0, 0.258, lz, false));
    ba(mesh(new THREE.BoxGeometry(0.085, 0.045, 0.09), mBootDark, 0, 0.16, -0.14, false));
    for (const sx of [-0.072, 0.072]) {
      for (const sz of [-0.07, 0.06, 0.175]) {
        const stud = mesh(new THREE.ConeGeometry(0.028, 0.05, 6), std('#c9ced6'), sx, 0.028, sz, false);
        stud.rotation.x = Math.PI;
        boot.add(stud);
      }
    }
    lg.add(boot);
    g.add(lg);
  }
  // ----- Шорты -----
  const hips = add(mesh(new THREE.CylinderGeometry(0.3, 0.315, 0.28, 20), mShorts, 0, 1.01, 0));
  hips.scale.z = 0.8;
  if (mode !== 'gk') {
    const numShort = new THREE.Mesh(
      new THREE.PlaneGeometry(0.22, 0.22),
      new THREE.MeshBasicMaterial({ map: numberTexture(look.number), transparent: true }),
    );
    numShort.position.set(0.17, 0.96, 0.235);
    numShort.rotation.y = 0.52;
    numShort.rotation.x = -0.12;
    g.add(numShort);
  }

  // ----- Торс: двухцветная джерси -----
  for (const half of [0, 1]) {
    const mat = half ? mKit2 : mKit1;
    const geo = new THREE.CylinderGeometry(0.35, 0.285, 0.64, 24, 1, false, half * Math.PI, Math.PI);
    const torso = add(mesh(geo, mat, 0, 1.43, 0));
    torso.scale.z = 0.74;
    const cap = add(
      mesh(new THREE.SphereGeometry(0.35, 24, 12, half * Math.PI, Math.PI, 0, Math.PI * 0.55), mat, 0, 1.74, 0),
    );
    cap.scale.set(1, 0.52, 0.74);
  }
  const collar = mesh(new THREE.TorusGeometry(0.165, 0.035, 8, 20), mKit2, 0, 1.755, 0.025, false);
  collar.rotation.x = Math.PI / 2 + 0.12;
  g.add(collar);
  const badge = mesh(
    new THREE.CylinderGeometry(0.05, 0.05, 0.022, 14),
    std('#ffd23f', { roughness: 0.4, metalness: 0.3 }),
    0.16,
    1.56,
    0.225,
    false,
  );
  badge.rotation.x = Math.PI / 2 - 0.12;
  g.add(badge);
  if (mode !== 'gk') {
    const numBack = new THREE.Mesh(
      new THREE.PlaneGeometry(0.44, 0.44),
      new THREE.MeshBasicMaterial({ map: numberTexture(look.number), transparent: true }),
    );
    numBack.position.set(0, 1.47, -0.29);
    numBack.rotation.y = Math.PI;
    g.add(numBack);
  }

  // ----- Руки: гладкие, без «шарниров» -----
  for (const s of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(s * 0.36, 1.64, 0);
    arm.rotation.z = s * 0.16;
    arm.rotation.x = -0.06;
    const aa = (m: THREE.Mesh): THREE.Mesh => {
      m.castShadow = true;
      arm.add(m);
      return m;
    };
    const sleeve = aa(mesh(new THREE.SphereGeometry(0.145, 16, 12), s < 0 ? mKit1 : mKit2, 0, -0.015, 0));
    sleeve.scale.set(1.0, 1.12, 0.98);
    // единая рука-капсула (без разрывов)
    const armCap = aa(mesh(new THREE.CapsuleGeometry(0.078, 0.32, 8, 14), mSkin, 0.01 * s, -0.24, 0.015));
    armCap.rotation.z = -s * 0.03;
    // кисть-варежка, плавно продолжающая руку
    const handMat = mode === 'gk' ? mGlove : mSkin;
    const hand = aa(mesh(new THREE.SphereGeometry(mode === 'gk' ? 0.125 : 0.09, 16, 12), handMat, 0.015 * s, -0.45, 0.025));
    hand.scale.set(0.95, 1.15, 0.95);
    g.add(arm);
  }
  // шея
  add(mesh(new THREE.CylinderGeometry(0.105, 0.13, 0.15, 12), mSkin, 0, 1.81, 0));

  // ----- Голова -----
  const head = new THREE.Group();
  head.position.set(0, 2.07, 0);
  const ha = (m: THREE.Mesh): THREE.Mesh => {
    m.castShadow = true;
    m.receiveShadow = true;
    head.add(m);
    return m;
  };
  const skull = ha(mesh(new THREE.SphereGeometry(0.43, 24, 20), mSkin, 0, 0, 0));
  skull.scale.set(1.0, 0.95, 0.96);
  for (const s of [-1, 1]) {
    const ear = ha(mesh(new THREE.SphereGeometry(0.09, 12, 10), mSkin, s * 0.415, -0.02, 0));
    ear.scale.set(0.42, 1.0, 0.8);
  }
  for (const s of [-1, 1]) {
    const white = ha(mesh(new THREE.SphereGeometry(0.112, 16, 12), std('#ffffff', { roughness: 0.3 }), s * 0.155, 0.03, 0.345));
    white.scale.set(0.9, 1.12, 0.55);
    const iris = ha(mesh(new THREE.SphereGeometry(0.058, 12, 10), std('#4a2e1c', { roughness: 0.3 }), s * 0.155, 0.03, 0.398));
    iris.scale.set(0.95, 1.2, 0.5);
    ha(mesh(new THREE.SphereGeometry(0.033, 10, 8), std('#14100c', { roughness: 0.25 }), s * 0.155, 0.03, 0.418)).scale.set(1, 1.15, 0.45);
    ha(mesh(new THREE.SphereGeometry(0.016, 8, 8), std('#ffffff', { roughness: 0.2 }), s * 0.155 - 0.022, 0.07, 0.43, false));
    const brow = ha(mesh(new THREE.CapsuleGeometry(0.025, 0.1, 6, 8), mHair, s * 0.155, 0.195, 0.36));
    brow.rotation.z = Math.PI / 2 + s * 0.2;
    brow.rotation.x = -0.15;
  }
  const nose = ha(mesh(new THREE.SphereGeometry(0.044, 12, 10), mSkin, 0, -0.055, 0.412));
  nose.scale.set(0.9, 1.1, 0.9);
  const smile = ha(mesh(new THREE.TorusGeometry(0.078, 0.015, 6, 14, Math.PI * 0.72), std('#8f4437'), 0, -0.125, 0.38, false));
  smile.rotation.z = Math.PI * 1.14;
  smile.rotation.x = -0.15;

  // ----- Волосы: разные причёски -----
  const cap = ha(mesh(new THREE.SphereGeometry(0.452, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.52), mHair, 0, 0.032, -0.01));
  cap.rotation.x = -0.14;
  for (const s of [-1, 1]) {
    const sb = ha(mesh(new THREE.SphereGeometry(0.085, 10, 8), mHair, s * 0.365, 0.03, 0.085));
    sb.scale.set(0.5, 1.05, 0.85);
  }
  if (hairStyle === 0) {
    // зачёс вверх
    const q1 = ha(mesh(new THREE.SphereGeometry(0.235, 16, 12), mHair, 0.08, 0.39, 0.09));
    q1.scale.set(1.3, 0.86, 0.98);
    q1.rotation.z = -0.28;
    const q2 = ha(mesh(new THREE.SphereGeometry(0.16, 14, 10), mHair, -0.15, 0.34, 0.14));
    q2.scale.set(1.15, 0.78, 0.9);
    q2.rotation.z = 0.25;
  } else if (hairStyle === 1) {
    // кудри
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const rr = i === 0 ? 0 : 0.21;
      const curl = ha(mesh(new THREE.SphereGeometry(0.14, 12, 10), mHair, Math.cos(a) * rr, 0.37 + (i === 0 ? 0.05 : 0), Math.sin(a) * rr * 0.8 + 0.02));
      curl.scale.setScalar(i === 0 ? 1.15 : 0.95);
    }
  } else if (hairStyle === 2) {
    // пучок/хвостик сзади
    const bun = ha(mesh(new THREE.SphereGeometry(0.15, 14, 12), mHair, 0, 0.36, -0.32));
    bun.scale.set(1.05, 1.0, 1.0);
    const bun2 = ha(mesh(new THREE.SphereGeometry(0.09, 10, 8), mHair, 0.04, 0.44, -0.3));
    bun2.scale.setScalar(1);
  } else if (hairStyle === 3) {
    // длинные волосы до плеч
    const back = ha(mesh(new THREE.SphereGeometry(0.36, 18, 14), mHair, 0, -0.04, -0.1));
    back.scale.set(0.98, 1.15, 0.85);
    const knot = ha(mesh(new THREE.SphereGeometry(0.13, 12, 10), mHair, 0, 0.32, -0.34));
    knot.scale.set(1, 0.9, 1);
  } else {
    // короткая стрижка / ирокез-ёжик
    const fringe = ha(mesh(new THREE.SphereGeometry(0.2, 14, 10), mHair, 0.03, 0.33, 0.16));
    fringe.scale.set(1.25, 0.45, 0.72);
    for (let i = 0; i < 3; i++) {
      const spike = ha(mesh(new THREE.SphereGeometry(0.09, 10, 8), mHair, -0.13 + i * 0.13, 0.46, 0.05));
      spike.scale.set(0.85, 1.15, 0.9);
    }
  }
  if (look.hairLength) {
    const extra = ha(mesh(new THREE.SphereGeometry(0.12, 12, 10), mHair, 0, 0.34, -0.38));
    extra.scale.set(1, 0.9, 1);
  }
  g.add(head);
  return g;
}

function mLookSkin(skin: string) {
  return std(skin, { roughness: 0.55 });
}

// ---------------------------------------------------------------------------
// Класс игры
// ---------------------------------------------------------------------------

const GOAL_HALF = 3.66; // ширина ворот 7,32 м
const GOAL_H = 2.44;
const GOAL_DEPTH = 2.0;
const SPOT_Z = 8;

export class Penalty3DGame {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();
  private raf = 0;
  private disposed = false;
  private paused = false;

  private cb: Penalty3DCallbacks;
  private canvas: HTMLCanvasElement;

  private kicker!: THREE.Group;
  private keeper!: THREE.Group;
  private ball!: THREE.Group;
  private aimGroup!: THREE.Group;
  private aimRing!: THREE.Mesh;
  private aimDot!: THREE.Mesh;
  private aimBars: THREE.Mesh[] = [];
  private aimLine!: THREE.Line;
  private aimLinePositions!: THREE.BufferAttribute;
  private confetti!: THREE.InstancedMesh;
  private confettiBits: {
    x: number; y: number; z: number; vy: number; vx: number; vz: number;
    rx: number; ry: number; sx: number; sy: number; sz: number;
  }[] = [];
  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();

  // состояние
  private keys = new Set<string>();
  private state: 'aim' | 'charging' | 'flight' | 'result' | 'done' = 'aim';
  private aimX = 0;
  private aimY = 1.25;
  private power = 0;
  private shots = 0;
  private goals = 0;
  private flightT = 0;
  private flightDur = 0.8;
  private ballStart = new THREE.Vector3(0, 0.34, SPOT_Z);
  private ballTarget = new THREE.Vector3(0, 1.25, 0);
  private outcome: PenaltyOutcome = 'goal';
  private resultTimer = 0;
  private kickAnim = 0;
  private dive = { dir: 0, x: 0, active: false };
  private ballMode: 'spot' | 'flight' | 'net' | 'save' = 'spot';
  private ballVel = new THREE.Vector3();
  private lastPower = 0;
  private keeperBaseZ = 0.35;
  private kickerBase = new THREE.Vector3(1.45, 0, 9.35);

  private onKeyDown = (e: KeyboardEvent) => this.handleKey(e, true);
  private onKeyUp = (e: KeyboardEvent) => this.handleKey(e, false);
  private onResize = () => this.resize();

  constructor(opts: Penalty3DOptions) {
    this.canvas = opts.canvas;
    this.cb = opts;
    this.renderer = new THREE.WebGLRenderer({ canvas: opts.canvas, antialias: true });
    this.renderer.setSize(opts.canvas.clientWidth || innerWidth, opts.canvas.clientHeight || innerHeight);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    this.camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 300);
    this.camera.position.set(0, 3.7, 16.8);
    this.camera.lookAt(0, 1.45, 0);

    this.buildScene(opts);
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

    // небо-градиент со звёздами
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
    scene.fog = new THREE.Fog('#0c2342', 40, 110);

    // свет
    scene.add(new THREE.AmbientLight('#b9d4ff', 0.4));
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

    // разметка
    const lineMat = std('#f5f8ef', { roughness: 0.7 });
    const line = (w: number, d: number, x: number, z: number) => {
      const m = mesh(new THREE.BoxGeometry(w, 0.03, d), lineMat, x, 0.016, z, false);
      m.receiveShadow = true;
      scene.add(m);
    };
    line(64, 0.14, 0, 0);
    line(22, 0.14, 0, 9);
    line(0.14, 9, -11, 4.5);
    line(0.14, 9, 11, 4.5);
    line(12, 0.14, 0, 3.5);
    line(0.14, 3.5, -6, 1.75);
    line(0.14, 3.5, 6, 1.75);
    scene.add(mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.02, 16), lineMat, 0, 0.018, SPOT_Z, false));
    const arc = mesh(new THREE.RingGeometry(5.92, 6.06, 32, 1, Math.PI * 1.5 - 0.62, 1.24), lineMat, 0, 0.017, SPOT_Z, false);
    arc.rotation.x = -Math.PI / 2;
    scene.add(arc);

    // ворота с сеткой (реальные пропорции 7,32 × 2,44 м, тонкие штанги)
    const goalG = new THREE.Group();
    scene.add(goalG);
    const postMat = std('#ffffff', { roughness: 0.32, metalness: 0.08 });
    for (const sx of [-1, 1]) {
      goalG.add(mesh(new THREE.CylinderGeometry(0.065, 0.065, GOAL_H, 16), postMat, sx * GOAL_HALF, GOAL_H / 2, 0));
      goalG.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, GOAL_H * 0.75, 10), postMat, sx * GOAL_HALF, GOAL_H * 0.375, -GOAL_DEPTH, false));
      const topBar = mesh(new THREE.CylinderGeometry(0.04, 0.04, GOAL_DEPTH, 10), postMat, sx * GOAL_HALF, GOAL_H, -GOAL_DEPTH / 2, false);
      topBar.rotation.x = Math.PI / 2;
      goalG.add(topBar);
      const lowBar = mesh(new THREE.CylinderGeometry(0.035, 0.035, GOAL_DEPTH, 8), postMat, sx * GOAL_HALF, 0.035, -GOAL_DEPTH / 2, false);
      lowBar.rotation.x = Math.PI / 2;
      goalG.add(lowBar);
    }
    const crossbar = mesh(new THREE.CylinderGeometry(0.065, 0.065, GOAL_HALF * 2, 16), postMat, 0, GOAL_H, 0);
    crossbar.rotation.z = Math.PI / 2;
    goalG.add(crossbar);
    const backTop = mesh(new THREE.CylinderGeometry(0.04, 0.04, GOAL_HALF * 2, 10), postMat, 0, GOAL_H * 0.75, -GOAL_DEPTH, false);
    backTop.rotation.z = Math.PI / 2;
    goalG.add(backTop);

    const netTex = makeNetTexture();
    const makeNet = (w: number, h: number, rx: number, ry: number) => {
      const tex = netTex.clone();
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(rx, ry);
      tex.needsUpdate = true;
      return new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }),
      );
    };
    const netBack = makeNet(GOAL_HALF * 2, GOAL_H * 0.78, 14, 6);
    netBack.position.set(0, GOAL_H * 0.39, -GOAL_DEPTH);
    goalG.add(netBack);
    const netSlope = makeNet(GOAL_HALF * 2, 1.35, 13, 2.5);
    netSlope.position.set(0, GOAL_H * 0.56, -GOAL_DEPTH + 0.55);
    netSlope.rotation.x = -0.62;
    goalG.add(netSlope);
    for (const sx of [-1, 1]) {
      const side = makeNet(GOAL_DEPTH, GOAL_H, 4, 6);
      side.position.set(sx * GOAL_HALF, GOAL_H / 2, -GOAL_DEPTH / 2);
      side.rotation.y = Math.PI / 2;
      goalG.add(side);
    }
    const netTop = makeNet(GOAL_HALF * 2, GOAL_DEPTH, 13, 4);
    netTop.position.set(0, GOAL_H - 0.04, -GOAL_DEPTH / 2);
    netTop.rotation.x = Math.PI / 2;
    goalG.add(netTop);
    const netLow = makeNet(GOAL_HALF * 2, GOAL_DEPTH, 13, 4);
    netLow.position.set(0, 0.03, -GOAL_DEPTH / 2);
    netLow.rotation.x = -Math.PI / 2;
    goalG.add(netLow);

    // трибуна за воротами
    this.buildStand(opts);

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
    const adColors = ['#14335f', '#c9243c', '#e8a52a', '#17335f', '#1c8f8a'];
    const adA = makeBoardTexture(adColors, ['FEDERINHO', 'ГОЛ!', 'МОЙ ИГРОК', '3D ПЕНАЛЬТИ', 'FEDERINHO CUP']);
    const adB = makeBoardTexture(['#1c8f8a', '#14335f', '#c9243c', '#e8a52a'], ['FAN ZONE', 'ФУТБОЛ', 'FEDERINHO', 'ТРЕНИРУЙСЯ']);
    const addBoard = (w: number, x: number, z: number, rotY: number, tex: THREE.CanvasTexture) => {
      const m = mesh(
        new THREE.BoxGeometry(w, 0.95, 0.16),
        std('#ffffff', { map: tex, roughness: 0.5 }),
        x,
        0.55,
        z,
      );
      m.rotation.y = rotY;
      scene.add(m);
      const frame = mesh(new THREE.BoxGeometry(w + 0.12, 1.07, 0.08), std('#20262f'), x, 0.55, z, false);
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

    // мяч с футбольной текстурой
    this.ball = new THREE.Group();
    const ballMesh = mesh(
      new THREE.SphereGeometry(0.34, 28, 20),
      std('#ffffff', { map: makeBallTexture(), roughness: 0.45 }),
      0,
      0,
      0,
    );
    this.ball.add(ballMesh);
    this.ball.position.set(0, 0.34, SPOT_Z);
    scene.add(this.ball);

    // бьющий
    const home = opts.homeColors ?? { kit1: '#e3263c', kit2: '#23459c', shorts: '#1f3f8c', socks: '#e3263c' };
    this.kicker = makePlayer({
      kit1: home.kit1,
      kit2: home.kit2,
      shorts: home.shorts,
      socks: home.socks,
      skin: '#f2c39c',
      hair: '#3a2114',
      number: 10,
      hairStyle: 0,
    });
    this.kicker.scale.setScalar(0.72);
    this.kicker.position.copy(this.kickerBase);
    this.kicker.rotation.y = Math.PI - 0.3;
    scene.add(this.kicker);

    // вратарь (по пропорциям ниже ворот)
    const kp = opts.keeperColors ?? { kit1: '#3ddc84', kit2: '#156b3f', shorts: '#1b2a3a', socks: '#3ddc84' };
    this.keeper = makePlayer({
      kit1: kp.kit1,
      kit2: kp.kit2,
      shorts: kp.shorts,
      socks: kp.socks,
      skin: '#f2c39c',
      hair: '#3a2114',
      number: 1,
      mode: 'gk',
      hairStyle: 2,
    });
    this.keeper.scale.setScalar(0.7);
    this.keeper.position.set(0, 0, this.keeperBaseZ);
    scene.add(this.keeper);

    // прицел
    this.aimGroup = new THREE.Group();
    const aimMat = new THREE.MeshBasicMaterial({ color: '#ffd23f', depthTest: false, transparent: true });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.27, 28), aimMat);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.055, 16), aimMat);
    this.aimRing = ring;
    this.aimDot = dot;
    for (let i = 0; i < 4; i++) {
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.045), aimMat);
      const a = (i * Math.PI) / 2;
      bar.position.set(Math.cos(a) * 0.42, Math.sin(a) * 0.42, 0);
      bar.rotation.z = a;
      this.aimGroup.add(bar);
      this.aimBars.push(bar);
    }
    this.aimGroup.add(ring, dot);
    this.aimGroup.position.set(0, this.aimY, 1.0);
    this.aimGroup.renderOrder = 10;
    scene.add(this.aimGroup);

    const lineGeo = new THREE.BufferGeometry();
    const pos = new Float32Array([0, 0.34, SPOT_Z, 0, this.aimY, 1.0]);
    lineGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.aimLinePositions = lineGeo.getAttribute('position') as THREE.BufferAttribute;
    this.aimLine = new THREE.Line(
      lineGeo,
      new THREE.LineBasicMaterial({ color: '#ffe27a', transparent: true, opacity: 0.5, depthTest: false }),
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

  private buildStand(opts: Penalty3DOptions): void {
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
    // черепица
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
    void opts;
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
      'KeyW', 'KeyA', 'KeyS', 'KeyD',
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
      this.kick();
    }
  }

  private kick(): void {
    if (this.state !== 'charging') return;
    this.power = Math.max(0.12, this.power);
    this.lastPower = this.power;
    this.state = 'flight';
    this.flightT = 0;
    this.flightDur = 0.92 - 0.32 * this.power;
    this.ballStart.set(0, 0.34, SPOT_Z);
    this.ballTarget.set(this.aimX, this.aimY, 0);
    this.aimLine.visible = false;
    this.aimGroup.visible = false;
    this.kickAnim = 0.22;
    this.ballMode = 'flight';
    sound.shot(this.power);

    const side = this.aimX >= 0 ? 1 : -1;
    const guesses =
      Math.random() < 0.62 - 0.22 * this.power + (Math.abs(this.aimX) < 1.0 ? 0.25 : 0);
    this.dive.dir = guesses ? side : Math.random() < 0.5 ? -1 : 1;
    if (Math.abs(this.aimX) < 0.75 && Math.random() < 0.35) this.dive.dir = 0;
    const reachX = this.dive.dir * 2.05;
    this.dive.x = reachX;
    this.dive.active = true;
    const saved =
      guesses && Math.abs(this.aimX - reachX) < 1.25 && this.aimY < 2.2 && Math.random() < 0.9;
    this.outcome = saved ? 'save' : 'goal';
  }

  private resolveOutcome(): void {
    this.shots++;
    if (this.outcome === 'goal') {
      this.goals++;
      this.ballMode = 'net';
      this.ball.position.set(this.aimX, this.aimY, -1.3);
      this.ballVel.set(this.aimX * 0.15, 0.2, -1.2);
      sound.goal();
      this.cb.onBanner?.({
        kind: 'goal',
        title: 'ГОЛ!',
        sub: this.lastPower > 0.75 ? 'Мощный удар!' : 'Точно в цель!',
      });
    } else {
      this.ballMode = 'save';
      this.ballVel.set(-this.dive.dir * 2.4, 2.6, 3.4);
      sound.save();
      this.cb.onBanner?.({ kind: 'save', title: 'СЕЙВ!', sub: 'Вратарь угадал угол' });
    }
    this.cb.onShotResolved?.({
      outcome: this.outcome,
      shots: this.shots,
      goals: this.goals,
      power: this.lastPower,
    });
    this.cb.onHud?.({ shots: this.shots, goals: this.goals, power: this.power, charging: false });
    this.state = 'result';
    this.resultTimer = this.outcome === 'goal' ? 1.8 : 1.5;
    this.dive.active = false;
  }

  private resetShot(): void {
    this.cb.onBanner?.(null);
    this.state = 'aim';
    this.power = 0;
    this.ballMode = 'spot';
    this.ball.position.set(0, 0.34, SPOT_Z);
    this.ball.rotation.set(0, 0, 0);
    this.keeper.position.set(0, 0, this.keeperBaseZ);
    this.keeper.rotation.set(0, 0, 0);
    this.dive = { dir: 0, x: 0, active: false };
    this.kicker.position.copy(this.kickerBase);
    this.kicker.rotation.set(0, Math.PI - 0.3, 0);
    this.kicker.scale.setScalar(0.72);
    this.aimGroup.visible = true;
    this.aimLine.visible = false;
    this.cb.onHud?.({ shots: this.shots, goals: this.goals, power: 0, charging: false });
  }

  resetSeries(): void {
    this.shots = 0;
    this.goals = 0;
    this.paused = false;
    this.resetShot();
  }

  setPaused(p: boolean): void {
    this.paused = p;
    if (p) {
      this.keys.clear();
    } else {
      this.clock.getDelta();
    }
  }

  resize(): void {
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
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
    // прицел
    if (this.state === 'aim' || this.state === 'charging') {
      const ax =
        (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
        (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
      const ay =
        (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
        (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
      const spd = 3.3 * dt;
      this.aimX = THREE.MathUtils.clamp(this.aimX + ax * spd, -3.15, 3.15);
      this.aimY = THREE.MathUtils.clamp(this.aimY + ay * spd, 0.35, 2.15);
      this.aimGroup.position.set(this.aimX, this.aimY, 1.0);
      this.aimGroup.scale.setScalar(1 + Math.sin(t * 6) * 0.05);
      const col = this.state === 'charging' ? '#ff6a3c' : '#ffd23f';
      (this.aimRing.material as THREE.MeshBasicMaterial).color.set(col);
      (this.aimDot.material as THREE.MeshBasicMaterial).color.set(col);
      for (const bar of this.aimBars) (bar.material as THREE.MeshBasicMaterial).color.set(col);
      if (this.state === 'charging') {
        this.power = Math.min(1, this.power + dt / 0.9);
        this.cb.onHud?.({ shots: this.shots, goals: this.goals, power: this.power, charging: true });
        this.kicker.position.z = this.kickerBase.z + Math.sin(t * 3) * 0.02;
        this.kicker.rotation.x = -this.power * 0.08;
        this.aimLinePositions.setXYZ(0, 0, 0.34, SPOT_Z);
        this.aimLinePositions.setXYZ(1, this.aimX, this.aimY, 1.0);
        this.aimLinePositions.needsUpdate = true;
      }
    }

    // анимация удара
    if (this.kickAnim > 0) {
      this.kickAnim = Math.max(0, this.kickAnim - dt);
      const k = 1 - this.kickAnim / 0.22;
      this.kicker.position.z = this.kickerBase.z - Math.sin(Math.min(1, k) * Math.PI) * 0.55;
      this.kicker.rotation.x = -0.15 - Math.sin(Math.min(1, k) * Math.PI) * 0.35;
      this.kicker.rotation.y = Math.PI - 0.3 + Math.sin(Math.min(1, k) * Math.PI) * 0.25;
    }

    // полёт мяча
    if (this.state === 'flight') {
      this.flightT += dt / this.flightDur;
      const p = Math.min(1, this.flightT);
      const bx = THREE.MathUtils.lerp(this.ballStart.x, this.ballTarget.x, p);
      const by = THREE.MathUtils.lerp(this.ballStart.y, this.ballTarget.y, p) + Math.sin(Math.PI * p) * 0.18;
      const bz = THREE.MathUtils.lerp(this.ballStart.z, this.ballTarget.z, p);
      const curl = Math.sin(Math.PI * p) * Math.sin((this.aimX / 3.15) * 1.2) * 0.5;
      this.ball.position.set(bx + curl, by, bz);
      this.ball.rotation.x -= dt * 18;
      this.ball.rotation.y += dt * 4;
      if (this.dive.active) {
        const kd = Math.min(1, p / 0.55);
        this.keeper.position.x = this.dive.x * kd;
        this.keeper.rotation.z = -this.dive.dir * 0.95 * kd;
        this.keeper.position.y = Math.sin(kd * Math.PI) * 0.16 * Math.abs(this.dive.dir);
      }
      if (this.flightT >= 1) this.resolveOutcome();
    } else if (this.state === 'result') {
      this.resultTimer -= dt;
      if (this.ballMode === 'net') {
        this.ball.position.addScaledVector(this.ballVel, dt);
        this.ballVel.multiplyScalar(0.94);
      } else if (this.ballMode === 'save') {
        this.ball.position.addScaledVector(this.ballVel, dt);
        this.ballVel.y -= 9.5 * dt;
        if (this.ball.position.y < 0.34) {
          this.ball.position.y = 0.34;
          this.ballVel.y = -this.ballVel.y * 0.35;
          this.ballVel.x *= 0.6;
          this.ballVel.z *= 0.6;
        }
      }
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
      this.ball.position.y = 0.34 + Math.abs(Math.sin(t * 2.2)) * 0.008;
    }

    // вратарь в стойке
    if (this.state === 'aim' || this.state === 'charging') {
      this.keeper.position.y = Math.abs(Math.sin(t * 2.4)) * 0.025;
      this.keeper.rotation.z = Math.sin(t * 1.3) * 0.04;
      const targetX = THREE.MathUtils.clamp(this.aimX * 0.18, -0.9, 0.9);
      this.keeper.position.x += (targetX - this.keeper.position.x) * Math.min(1, dt * 3);
    }

    // кикер: дыхание
    if (this.state !== 'charging' && this.kickAnim <= 0 && this.state !== 'result') {
      this.kicker.position.y = Math.abs(Math.sin(t * 1.8)) * 0.014;
      this.kicker.position.z = this.kickerBase.z;
      this.kicker.rotation.x = 0;
    } else if (this.state !== 'result') {
      this.kicker.position.y = 0;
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
