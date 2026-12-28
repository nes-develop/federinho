import {
  BALL_RADIUS,
  FIELD_H,
  FIELD_W,
  GOAL_DEPTH,
  GOAL_HALF,
  PITCH_CX,
  PITCH_CY,
  PLAYER_RADIUS,
  POST_RADIUS,
  type Player,
  type SimState,
} from './sim';
import type { StadiumTheme } from './stadiums';

export interface RenderSnapshot {
  players: { x: number; y: number; dirX: number; dirY: number }[];
  ball: { x: number; y: number; rot: number };
}

const STATIC_WORLD = { x: -10, y: -16, w: 80, h: 72 };
const STATIC_PX_PER_M = 24;

interface CrowdDot {
  x: number;
  y: number;
  r: number;
  color: string;
}

function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}

function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixColor(hex: string, targetHex: string, t: number): string {
  const a = hexToRgb(hex);
  const b = hexToRgb(targetHex);
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r}, ${g}, ${bl})`;
}

function makeRng(seed: number): () => number {
  let s = seed | 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1000003) / 1000003;
  };
}

export class Renderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private theme: StadiumTheme;
  private cw = 0;
  private ch = 0;
  private dpr = 1;
  private staticLayer: HTMLCanvasElement | null = null;
  private crowd: CrowdDot[] = [];
  private camX = PITCH_CX;
  private camY = PITCH_CY;
  private lastNow = 0;
  private time = 0;
  private trail: { x: number; y: number }[] = [];
  private appearances: { skin: string; hair: string; style: number }[] = [];

  constructor(canvas: HTMLCanvasElement, theme: StadiumTheme) {
    this.canvas = canvas;
    this.theme = theme;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D недоступен');
    this.ctx = ctx;
    this.generateCrowd();
    const rnd = makeRng(909);
    const skins = ['#f6d5b8', '#eac09c', '#d9a273', '#b97a4e', '#8d5a35', '#f1c8a5'];
    const hairs = ['#2b1b12', '#4a2f1c', '#15161a', '#8a5a2b', '#d8b25a', '#5a3a22', '#b8b8b8'];
    for (let i = 0; i < 16; i++) {
      this.appearances.push({
        skin: skins[Math.floor(rnd() * skins.length)],
        hair: hairs[Math.floor(rnd() * hairs.length)],
        style: Math.floor(rnd() * 3),
      });
    }
    this.resize();
  }

  setTheme(theme: StadiumTheme): void {
    if (theme.id === this.theme.id) return;
    this.theme = theme;
    this.generateCrowd();
    this.buildStaticLayer();
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const cw = Math.max(1, Math.round(rect.width || window.innerWidth));
    const ch = Math.max(1, Math.round(rect.height || window.innerHeight));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cw === this.cw && ch === this.ch && dpr === this.dpr && this.staticLayer) return;
    this.cw = cw;
    this.ch = ch;
    this.dpr = dpr;
    this.canvas.width = Math.round(cw * dpr);
    this.canvas.height = Math.round(ch * dpr);
    this.buildStaticLayer();
  }

  snapshot(s: SimState): RenderSnapshot {
    return {
      players: s.players.map((p) => ({ x: p.x, y: p.y, dirX: p.dirX, dirY: p.dirY })),
      ball: { x: s.ball.x, y: s.ball.y, rot: s.ball.rot },
    };
  }

  private generateCrowd(): void {
    const rnd = makeRng(20241225);
    const colors = this.theme.colors.crowd;
    this.crowd = [];
    const count = 520;
    for (let i = 0; i < count; i++) {
      const side = Math.floor(rnd() * 4);
      let x: number;
      let y: number;
      if (side === 0) {
        x = -5.5 + rnd() * (FIELD_W + 11);
        y = -4.9 + rnd() * 3.8;
      } else if (side === 1) {
        x = -5.5 + rnd() * (FIELD_W + 11);
        y = FIELD_H + 1.1 + rnd() * 3.8;
      } else if (side === 2) {
        x = -5.5 + rnd() * 3.8;
        y = -1.1 + rnd() * (FIELD_H + 2.2);
      } else {
        x = FIELD_W + 1.7 + rnd() * 3.8;
        y = -1.1 + rnd() * (FIELD_H + 2.2);
      }
      const color = colors[Math.floor(rnd() * colors.length)];
      this.crowd.push({ x, y, r: 0.1 + rnd() * 0.09, color });
    }
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  private buildStaticLayer(): void {
    const off = document.createElement('canvas');
    off.width = Math.round(STATIC_WORLD.w * STATIC_PX_PER_M);
    off.height = Math.round(STATIC_WORLD.h * STATIC_PX_PER_M);
    const ctx = off.getContext('2d');
    if (!ctx) return;
    const c = this.theme.colors;

    ctx.setTransform(STATIC_PX_PER_M, 0, 0, STATIC_PX_PER_M, 0, 0);
    ctx.translate(-STATIC_WORLD.x, -STATIC_WORLD.y);

    // Фон за стадионом
    const bg = ctx.createLinearGradient(0, STATIC_WORLD.y, 0, STATIC_WORLD.y + STATIC_WORLD.h);
    bg.addColorStop(0, c.background);
    bg.addColorStop(0.5, c.backgroundGlow);
    bg.addColorStop(1, c.background);
    ctx.fillStyle = bg;
    ctx.fillRect(
      STATIC_WORLD.x,
      STATIC_WORLD.y,
      STATIC_WORLD.w,
      STATIC_WORLD.h,
    );

    // Трибуны: внешний контур
    const sx = -5.8;
    const sy = -5.2;
    const sw = FIELD_W + 11.6;
    const sh = FIELD_H + 10.4;
    this.roundRect(ctx, sx, sy, sw, sh, 2.4);
    const standGrad = ctx.createLinearGradient(0, sy, 0, sy + sh);
    standGrad.addColorStop(0, c.standsDark);
    standGrad.addColorStop(0.5, c.stands);
    standGrad.addColorStop(1, c.standsDark);
    ctx.fillStyle = standGrad;
    ctx.fill();

    // Ярусы трибун
    ctx.save();
    this.roundRect(ctx, sx, sy, sw, sh, 2.4);
    ctx.clip();
    for (let i = 0; i < 6; i++) {
      const inset = 0.35 + i * 0.85;
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.22)';
      ctx.lineWidth = 0.34;
      this.roundRect(ctx, sx + inset, sy + inset, sw - inset * 2, sh - inset * 2, 2);
      ctx.stroke();
    }
    // Цветовые сектора (красно-синие, как на ВЭБ Арене)
    ctx.fillStyle = c.standsAccent;
    ctx.globalAlpha = 0.34;
    ctx.fillRect(-6, -5.3, 17, 2.2);
    ctx.fillRect(FIELD_W - 11, FIELD_H + 3.0, 17, 2.2);
    ctx.fillRect(-6, FIELD_H + 3.0, 11, 2.2);
    ctx.fillRect(FIELD_W, -5.3, 11, 2.2);
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fillRect(14, -5.3, 5, 2.2);
    ctx.fillRect(FIELD_W - 19, FIELD_H + 3.0, 5, 2.2);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    for (let i = 0; i < 8; i++) {
      ctx.fillRect(i * 8.5 - 2, -6.4, 4.2, 0.6);
      ctx.fillRect(i * 8.5 + 4, FIELD_H + 5.6, 4.2, 0.6);
    }
    // Зрители
    for (const dot of this.crowd) {
      ctx.globalAlpha = 0.75;
      ctx.fillStyle = dot.color;
      ctx.beginPath();
      ctx.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // Надпись на центральной трибуне
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.font = '800 1.55px "Arial Black", Impact, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('FEDERINHO', PITCH_CX, -3.55);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = '600 0.62px system-ui, sans-serif';
    ctx.fillText(`${this.theme.title.toUpperCase()} · ${this.theme.city.toUpperCase()}`, PITCH_CX, 3.15);
    ctx.restore();

    // Рекламные бортики
    ctx.fillStyle = c.board;
    ctx.fillRect(-1.45, -1.45, FIELD_W + 2.9, 0.6);
    ctx.fillRect(-1.45, FIELD_H + 0.85, FIELD_W + 2.9, 0.6);
    ctx.fillRect(-1.45, -0.85, 0.6, FIELD_H + 1.7);
    ctx.fillRect(FIELD_W + 0.85, -0.85, 0.6, FIELD_H + 1.7);
    ctx.fillStyle = c.boardText;
    ctx.font = '700 0.42px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 8; i++) {
      const x = 3.5 + i * 7.6;
      ctx.globalAlpha = 0.65;
      ctx.fillText('FEDERINHO', x, -1.15);
      ctx.fillText('FEDERINHO', x, FIELD_H + 1.15);
    }
    ctx.globalAlpha = 1;

    // Газон: полосы + текстура
    const stripes = this.theme.pitchStripes || 8;
    const stripeW = FIELD_W / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? c.pitchA : c.pitchB;
      ctx.fillRect(i * stripeW, 0, stripeW + 0.01, FIELD_H);
    }
    // текстура газона
    const turf = document.createElement('canvas');
    turf.width = 96;
    turf.height = 96;
    const tctx = turf.getContext('2d');
    if (tctx) {
      const rnd = makeRng(77);
      for (let i = 0; i < 900; i++) {
        const x = rnd() * 96;
        const y = rnd() * 96;
        const light = rnd() > 0.5;
        tctx.fillStyle = light ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.055)';
        tctx.fillRect(x, y, 1.4, 1.4);
      }
      const pat = ctx.createPattern(turf, 'repeat');
      if (pat) {
        ctx.save();
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, FIELD_W, FIELD_H);
        ctx.restore();
      }
    }
    // вытоптанные зоны у ворот
    for (const gx of [1.6, FIELD_W - 1.6]) {
      const grad = ctx.createRadialGradient(gx, PITCH_CY, 0.3, gx, PITCH_CY, 3.8);
      grad.addColorStop(0, 'rgba(255,255,255,0.13)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(gx, PITCH_CY, 3.8, 4.4, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Разметка
    ctx.strokeStyle = c.line;
    ctx.fillStyle = c.line;
    ctx.lineWidth = 0.13;
    ctx.lineJoin = 'round';
    ctx.strokeRect(0, 0, FIELD_W, FIELD_H);
    ctx.beginPath();
    ctx.moveTo(PITCH_CX, 0);
    ctx.lineTo(PITCH_CX, FIELD_H);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(PITCH_CX, PITCH_CY, 5.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(PITCH_CX, PITCH_CY, 0.16, 0, Math.PI * 2);
    ctx.fill();

    // штрафные и вратарские
    const penDepth = 11;
    const penHalf = 11.5;
    const gaDepth = 4.2;
    const gaHalf = 6.2;
    ctx.strokeRect(0, PITCH_CY - penHalf, penDepth, penHalf * 2);
    ctx.strokeRect(FIELD_W - penDepth, PITCH_CY - penHalf, penDepth, penHalf * 2);
    ctx.strokeRect(0, PITCH_CY - gaHalf, gaDepth, gaHalf * 2);
    ctx.strokeRect(FIELD_W - gaDepth, PITCH_CY - gaHalf, gaDepth, gaHalf * 2);
    // 11-метровые (условные) и дуги
    for (const side of [0, 1]) {
      const spotX = side === 0 ? 8 : FIELD_W - 8;
      ctx.beginPath();
      ctx.arc(spotX, PITCH_CY, 0.14, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      if (side === 0) {
        ctx.arc(spotX, PITCH_CY, 6.2, -Math.acos((penDepth - 8) / 6.2), Math.acos((penDepth - 8) / 6.2));
      } else {
        const a = Math.acos((penDepth - 8) / 6.2);
        ctx.arc(spotX, PITCH_CY, 6.2, Math.PI - a, Math.PI + a);
      }
      ctx.stroke();
    }
    // угловые дуги
    const corners: [number, number, number][] = [
      [0, 0, 0],
      [FIELD_W, 0, Math.PI / 2],
      [FIELD_W, FIELD_H, Math.PI],
      [0, FIELD_H, -Math.PI / 2],
    ];
    for (const [cx, cy, start] of corners) {
      ctx.beginPath();
      ctx.arc(cx, cy, 0.95, start, start + Math.PI / 2);
      ctx.stroke();
    }

    // Ворота: сетка + каркас
    for (const side of [0, 1]) {
      const x0 = side === 0 ? -GOAL_DEPTH : FIELD_W;
      const x1 = side === 0 ? 0 : FIELD_W + GOAL_DEPTH;
      const y0 = PITCH_CY - GOAL_HALF;
      const y1 = PITCH_CY + GOAL_HALF;
      ctx.fillStyle = 'rgba(235,245,255,0.12)';
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.strokeStyle = 'rgba(240,248,255,0.34)';
      ctx.lineWidth = 0.045;
      for (let gx = x0 + 0.3; gx < x1; gx += 0.4) {
        ctx.beginPath();
        ctx.moveTo(gx, y0);
        ctx.lineTo(gx, y1);
        ctx.stroke();
      }
      for (let gy = y0 + 0.3; gy < y1; gy += 0.4) {
        ctx.beginPath();
        ctx.moveTo(x0, gy);
        ctx.lineTo(x1, gy);
        ctx.stroke();
      }
      ctx.strokeStyle = c.line;
      ctx.lineWidth = 0.1;
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      // штанги
      ctx.fillStyle = c.line;
      for (const py of [PITCH_CY - GOAL_HALF, PITCH_CY + GOAL_HALF]) {
        ctx.beginPath();
        ctx.arc(side === 0 ? 0 : FIELD_W, py, POST_RADIUS + 0.04, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    this.staticLayer = off;
  }

  private playerKit(p: Player): {
    fill: string;
    secondary: string;
    stroke: string;
    number: string;
    shorts: string;
    socks: string;
  } {
    const c = this.theme.colors;
    if (p.role === 'GK') {
      return p.team === 0
        ? {
            fill: c.homeGK,
            secondary: mixColor(c.homeGK, '#000000', 0.2),
            stroke: c.homeGKStroke,
            number: '#2b2308',
            shorts: c.homeGKStroke,
            socks: '#f4f6fa',
          }
        : {
            fill: c.awayGK,
            secondary: mixColor(c.awayGK, '#000000', 0.2),
            stroke: c.awayGKStroke,
            number: '#ffffff',
            shorts: c.awayGKStroke,
            socks: '#e7edf2',
          };
    }
    return p.team === 0
      ? {
          fill: c.homeKit,
          secondary: c.homeKitSecondary,
          stroke: c.homeKitStroke,
          number: c.homeNumber,
          shorts: mixColor(c.homeKitSecondary, '#000000', 0.2),
          socks: '#f4f6fa',
        }
      : {
          fill: c.awayKit,
          secondary: c.awayKitSecondary,
          stroke: c.awayKitStroke,
          number: c.awayNumber,
          shorts: '#eef2f7',
          socks: '#7a1745',
        };
  }

  private drawBall(ctx: CanvasRenderingContext2D, x: number, y: number, rot: number): void {
    const c = this.theme.colors;
    ctx.save();
    ctx.translate(x, y);
    const grad = ctx.createRadialGradient(
      -BALL_RADIUS * 0.35,
      -BALL_RADIUS * 0.35,
      BALL_RADIUS * 0.08,
      0,
      0,
      BALL_RADIUS * 1.05,
    );
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.55, c.ball);
    grad.addColorStop(1, mixColor(c.ball, '#000000', 0.22));
    ctx.fillStyle = grad;
    ctx.strokeStyle = c.ballStroke;
    ctx.lineWidth = 0.07;
    ctx.beginPath();
    ctx.arc(0, 0, BALL_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.rotate(rot);
    ctx.fillStyle = c.ballStroke;
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
      const px = Math.cos(a) * 0.1;
      const py = Math.sin(a) * 0.1;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * 0.19, Math.sin(a) * 0.19, 0.045, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawChibiFigure(
    ctx: CanvasRenderingContext2D,
    p: Player,
    kit: { fill: string; secondary: string; stroke: string; number: string; shorts: string; socks: string },
    look: { skin: string; hair: string; style: number },
    speed: number,
    pose: 'run' | 'slide' | 'dive',
  ): void {
    const sock = kit.socks;
    const bodyGrad = ctx.createLinearGradient(0, -0.34, 0, 0.14);
    bodyGrad.addColorStop(0, mixColor(kit.fill, '#ffffff', 0.28));
    bodyGrad.addColorStop(1, mixColor(kit.fill, '#000000', 0.32));

    const moving = clamp(speed / 5.2, 0, 1);
    const phase = this.time * (9 + speed * 1.9) + p.id * 1.9;
    const swing = pose === 'run' ? Math.sin(phase) * 0.21 * moving : 0;
    const armSwing = pose === 'run' ? -Math.sin(phase) * 0.14 * moving : 0;

    // длинные стройные ноги: бедро -> колено -> гетра -> бутса
    ctx.lineCap = 'round';
    for (const sy of [-1, 1]) {
      const hipX = sy * 0.085;
      const hipY = 0.17;
      const sw = sy === -1 ? swing : -swing;
      const kneeX = hipX + sy * 0.02 + sw * 0.1;
      const kneeY = 0.38 - sw * 0.55;
      const ankleX = hipX + sy * 0.01 + sw * 0.3;
      const ankleY = 0.6 - sw * 1.05;
      ctx.strokeStyle = kit.shorts;
      ctx.lineWidth = 0.13;
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(kneeX, kneeY);
      ctx.stroke();
      ctx.strokeStyle = sock;
      ctx.lineWidth = 0.09;
      ctx.beginPath();
      ctx.moveTo(kneeX, kneeY);
      ctx.lineTo(ankleX, ankleY);
      ctx.stroke();
      // полоска-манжета гетры
      ctx.strokeStyle = kit.secondary;
      ctx.lineWidth = 0.095;
      ctx.beginPath();
      ctx.moveTo(kneeX + (ankleX - kneeX) * 0.16, kneeY + (ankleY - kneeY) * 0.16);
      ctx.lineTo(kneeX + (ankleX - kneeX) * 0.34, kneeY + (ankleY - kneeY) * 0.34);
      ctx.stroke();
      // бутса с подошвой
      ctx.fillStyle = '#1b222b';
      ctx.beginPath();
      ctx.ellipse(ankleX + 0.035, ankleY + 0.045, 0.115, 0.06, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.4)';
      ctx.beginPath();
      ctx.ellipse(ankleX + 0.055, ankleY + 0.028, 0.045, 0.018, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // шорты (не широкие)
    ctx.fillStyle = kit.shorts;
    ctx.beginPath();
    ctx.roundRect(-0.19, 0.085, 0.38, 0.19, 0.055);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.32)';
    ctx.fillRect(-0.195, 0.11, 0.035, 0.13);
    ctx.fillRect(0.16, 0.11, 0.035, 0.13);

    // руки: тонкие, с локтем
    for (const sy of [-1, 1]) {
      let handX = sy * 0.285;
      let handY = 0.05 + armSwing * sy;
      if (pose === 'slide') {
        handX = sy * 0.3;
        handY = -0.42;
      } else if (pose === 'dive') {
        handX = sy * 0.13;
        handY = -0.94;
      }
      const shX = sy * 0.2;
      const shY = -0.26;
      const elbowX = (shX + handX) / 2 + sy * 0.035;
      const elbowY = (shY + handY) / 2 + 0.02;
      ctx.strokeStyle = kit.fill;
      ctx.lineWidth = 0.1;
      ctx.beginPath();
      ctx.moveTo(shX, shY);
      ctx.lineTo(elbowX, elbowY);
      ctx.stroke();
      ctx.strokeStyle = look.skin;
      ctx.lineWidth = 0.072;
      ctx.beginPath();
      ctx.moveTo(elbowX, elbowY);
      ctx.lineTo(handX, handY);
      ctx.stroke();
      ctx.fillStyle = p.role === 'GK' ? '#f7f9fc' : look.skin;
      ctx.beginPath();
      ctx.arc(handX, handY, p.role === 'GK' ? 0.095 : 0.062, 0, Math.PI * 2);
      ctx.fill();
      if (p.role === 'GK') {
        ctx.strokeStyle = 'rgba(20,30,40,0.55)';
        ctx.lineWidth = 0.028;
        ctx.stroke();
      }
    }

    // торс: покатые плечи, узкая талия
    ctx.beginPath();
    ctx.moveTo(-0.215, -0.27);
    ctx.quadraticCurveTo(-0.23, -0.33, -0.15, -0.335);
    ctx.lineTo(0.15, -0.335);
    ctx.quadraticCurveTo(0.23, -0.33, 0.215, -0.27);
    ctx.lineTo(0.155, 0.12);
    ctx.lineTo(-0.155, 0.12);
    ctx.closePath();
    ctx.fillStyle = bodyGrad;
    ctx.fill();
    ctx.strokeStyle = kit.stroke;
    ctx.lineWidth = 0.035;
    ctx.stroke();

    // полосы клуба (красно-синие / сине-гранатовые)
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-0.215, -0.27);
    ctx.quadraticCurveTo(-0.23, -0.33, -0.15, -0.335);
    ctx.lineTo(0.15, -0.325);
    ctx.quadraticCurveTo(0.23, -0.32, 0.215, -0.27);
    ctx.lineTo(0.155, 0.12);
    ctx.lineTo(-0.155, 0.12);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = kit.secondary;
    ctx.globalAlpha = 0.92;
    for (const sx of [-0.2, 0.15]) {
      ctx.fillRect(sx, -0.35, 0.05, 0.5);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // воротник и блик
    ctx.strokeStyle = kit.stroke;
    ctx.lineWidth = 0.035;
    ctx.beginPath();
    ctx.moveTo(-0.085, -0.33);
    ctx.lineTo(0, -0.2);
    ctx.lineTo(0.085, -0.33);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = 0.03;
    ctx.beginPath();
    ctx.moveTo(-0.16, -0.25);
    ctx.quadraticCurveTo(-0.18, -0.3, -0.1, -0.31);
    ctx.stroke();

    // шея
    ctx.fillStyle = look.skin;
    ctx.fillRect(-0.055, -0.43, 0.11, 0.11);

    // голова (аккуратная, не шарик): овал + подбородок
    const headY = pose === 'dive' ? -0.62 : -0.56;
    ctx.fillStyle = look.skin;
    ctx.beginPath();
    ctx.ellipse(0, headY, 0.168, 0.19, 0, 0, Math.PI * 2);
    ctx.fill();
    for (const sy of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(sy * 0.165, headY + 0.02, 0.035, 0.05, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // причёска
    ctx.fillStyle = look.hair;
    if (look.style === 2) {
      ctx.beginPath();
      ctx.ellipse(0, headY - 0.115, 0.155, 0.08, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (look.style === 1) {
      ctx.beginPath();
      ctx.ellipse(0, headY - 0.085, 0.178, 0.145, 0, Math.PI, Math.PI * 2);
      ctx.fill();
      for (const sy of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(sy * 0.155, headY + 0.07, 0.06, 0.19, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.beginPath();
      ctx.ellipse(0, headY - 0.095, 0.178, 0.13, 0, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(-0.175, headY - 0.11, 0.35, 0.055);
      // чёлка
      ctx.beginPath();
      ctx.moveTo(-0.09, headY - 0.11);
      ctx.lineTo(-0.04, headY - 0.035);
      ctx.lineTo(0.01, headY - 0.11);
      ctx.closePath();
      ctx.fill();
    }
    // брови
    ctx.strokeStyle = look.hair;
    ctx.lineWidth = 0.028;
    ctx.lineCap = 'round';
    for (const sy of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(sy * 0.035, headY - 0.02);
      ctx.lineTo(sy * 0.095, headY - 0.04);
      ctx.stroke();
    }
    // глаза, нос, рот
    ctx.fillStyle = 'rgba(20,25,32,0.92)';
    for (const sy of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(sy * 0.065, headY + 0.015, 0.022, 0.03, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(120,70,55,0.55)';
    ctx.lineWidth = 0.02;
    ctx.beginPath();
    ctx.moveTo(0.012, headY + 0.05);
    ctx.lineTo(-0.012, headY + 0.075);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(110,45,45,0.85)';
    ctx.lineWidth = 0.024;
    ctx.beginPath();
    ctx.arc(0, headY + 0.1, 0.05, 0.18, Math.PI - 0.18);
    ctx.stroke();
  }

  private drawPlayer(
    ctx: CanvasRenderingContext2D,
    p: Player,
    px: number,
    py: number,
    s: SimState,
  ): void {
    const c = this.theme.colors;
    const kit = this.playerKit(p);
    const isActive = p.id === s.active;
    const look = this.appearances[p.id] ?? { skin: '#eec39a', hair: '#3b2416', style: 0 };
    const speed = Math.hypot(p.vx, p.vy);
    const bob = isActive ? 0.035 * Math.sin(this.time * 5) : 0;

    // тень под ногами
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.beginPath();
    ctx.ellipse(px + 0.05, py + 0.56, 0.36, 0.14, 0, 0, Math.PI * 2);
    ctx.fill();

    if (isActive) {
      const pulse = 0.03 * Math.sin(this.time * 6);
      ctx.strokeStyle = c.activeRing;
      ctx.lineWidth = 0.085;
      ctx.beginPath();
      ctx.ellipse(px, py + 0.55, 0.48 + pulse, 0.21 + pulse * 0.4, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    let pose: 'run' | 'slide' | 'dive' = 'run';
    if (p.role === 'GK' && p.diveTimer > 0) pose = 'dive';
    else if (p.slideTimer > 0) pose = 'slide';

    ctx.save();
    ctx.translate(px, py + bob);
    if (pose !== 'run') {
      const ang =
        pose === 'dive'
          ? (p.diveDirY || 1) >= 0
            ? Math.PI / 2
            : -Math.PI / 2
          : Math.atan2(p.slideDirY, p.slideDirX);
      ctx.rotate(ang + Math.PI / 2);
    } else {
      const flip = p.dirX < -0.12 ? -1 : 1;
      ctx.scale(flip, 1);
    }
    ctx.scale(1.08, 1.08);
    this.drawChibiFigure(ctx, p, kit, look, speed, pose);
    ctx.restore();

    // номер на футболке (не зеркалится)
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 0.34px "Arial", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillText(String(p.number), px + 0.02, py - 0.105 + bob);
    ctx.fillStyle = kit.number;
    ctx.fillText(String(p.number), px, py - 0.135 + bob);
    ctx.restore();

    // маркер забегания (кнопка O)
    if (p.runTimer > 0 || p.crossRunTimer > 0) {
      const rp = 0.03 * Math.sin(this.time * 8);
      ctx.strokeStyle = '#7fe3ff';
      ctx.lineWidth = 0.075;
      ctx.setLineDash([0.22, 0.16]);
      ctx.beginPath();
      ctx.ellipse(px, py + 0.55, 0.43 + rp, 0.19 + rp * 0.4, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      const cy = py - 1.0 + rp;
      ctx.fillStyle = '#7fe3ff';
      ctx.beginPath();
      ctx.moveTo(px - 0.18, cy - 0.16);
      ctx.lineTo(px, cy);
      ctx.lineTo(px + 0.18, cy - 0.16);
      ctx.lineTo(px + 0.18, cy - 0.3);
      ctx.lineTo(px, cy - 0.14);
      ctx.lineTo(px - 0.18, cy - 0.3);
      ctx.closePath();
      ctx.fill();
    }

    if (isActive) {
      const tipY = py - 1.12;
      const arrowBob = 0.06 * Math.sin(this.time * 5);
      ctx.fillStyle = c.activeRing;
      ctx.strokeStyle = 'rgba(10,20,30,0.55)';
      ctx.lineWidth = 0.045;
      ctx.beginPath();
      ctx.moveTo(px - 0.21, tipY - 0.3 + arrowBob);
      ctx.lineTo(px + 0.21, tipY - 0.3 + arrowBob);
      ctx.lineTo(px, tipY + arrowBob);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // кольцо заряда удара
    if (s.charging && isActive) {
      const r = PLAYER_RADIUS + 0.62;
      ctx.strokeStyle = 'rgba(0,0,0,0.28)';
      ctx.lineWidth = 0.17;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = s.charge > 0.75 ? '#ff5a4f' : '#ffd23f';
      ctx.lineWidth = 0.16;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(px, py, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(s.charge, 0.02, 1));
      ctx.stroke();
      ctx.lineCap = 'butt';
    }
  }

  render(s: SimState, prev: RenderSnapshot | null, alpha: number): void {
    const now = performance.now();
    const dt = this.lastNow ? Math.min(0.1, (now - this.lastNow) / 1000) : 0.016;
    this.lastNow = now;
    this.time += dt;

    const ctx = this.ctx;
    const c = this.theme.colors;
    const cw = this.cw;
    const ch = this.ch;
    const dpr = this.dpr;

    // выбор масштаба: на широком экране — всё поле, на узком/портретном — камера за мячом
    const portrait = cw < ch * 0.92;
    let scale: number;
    if (portrait) {
      scale = Math.min(cw / 36, ch / (FIELD_H + 11));
    } else {
      scale = Math.min(cw / (FIELD_W + 10), ch / (FIELD_H + 11));
    }
    scale = Math.max(scale, 1);

    const activePlayer = s.players[s.active] ?? s.players[0];
    let targetCamX = PITCH_CX;
    if (portrait) {
      const hint = activePlayer.x * 0.6 + s.ball.x * 0.4;
      const halfW = cw / (2 * scale);
      const minCam = STATIC_WORLD.x + halfW + 6;
      const maxCam = STATIC_WORLD.x + STATIC_WORLD.w - halfW - 6;
      targetCamX = clamp(hint, Math.min(minCam, PITCH_CX), Math.max(maxCam, PITCH_CX));
    }
    const smooth = Math.min(1, dt * 4.5);
    this.camX += (targetCamX - this.camX) * smooth;
    this.camY += (PITCH_CY - this.camY) * smooth;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = c.background;
    ctx.fillRect(0, 0, cw, ch);

    ctx.setTransform(
      dpr * scale,
      0,
      0,
      dpr * scale,
      dpr * (cw / 2 - this.camX * scale),
      dpr * (ch / 2 - this.camY * scale),
    );

    if (this.staticLayer) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(
        this.staticLayer,
        STATIC_WORLD.x,
        STATIC_WORLD.y,
        STATIC_WORLD.w,
        STATIC_WORLD.h,
      );
    }

    // След мяча при быстром полёте
    const ballSpeed = Math.hypot(s.ball.vx, s.ball.vy);
    const ballX = prev ? prev.ball.x + (s.ball.x - prev.ball.x) * alpha : s.ball.x;
    const ballY = prev ? prev.ball.y + (s.ball.y - prev.ball.y) * alpha : s.ball.y;
    const ballRot = prev ? prev.ball.rot + (s.ball.rot - prev.ball.rot) * alpha : s.ball.rot;
    if (s.phase === 'playing' && !s.ball.owner && ballSpeed > 8) {
      this.trail.push({ x: ballX, y: ballY });
      if (this.trail.length > 9) this.trail.shift();
    } else if (this.trail.length > 0) {
      this.trail.shift();
    }
    for (let i = 0; i < this.trail.length; i++) {
      const t = this.trail[i];
      const a = ((i + 1) / this.trail.length) * 0.28;
      ctx.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(t.x, t.y, BALL_RADIUS * (0.45 + 0.4 * ((i + 1) / this.trail.length)), 0, Math.PI * 2);
      ctx.fill();
    }

    // Круг ограничения дистанции при стандартах
    if (s.restart) {
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 0.06;
      ctx.setLineDash([0.35, 0.35]);
      ctx.beginPath();
      ctx.arc(s.ball.x, s.ball.y, 2.4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // игроки
    for (let i = 0; i < s.players.length; i++) {
      const p = s.players[i];
      if (s.training && p.team === 1 && p.role !== 'GK' && p.x > FIELD_W + 1) continue;
      const pr = prev?.players[i];
      let px = p.x;
      let py = p.y;
      if (pr && s.phase !== 'kickoff' && s.phase !== 'halftime') {
        const dx = p.x - pr.x;
        const dy = p.y - pr.y;
        if (Math.hypot(dx, dy) < 8) {
          px = pr.x + dx * alpha;
          py = pr.y + dy * alpha;
        }
      }
      this.drawPlayer(ctx, p, px, py, s);
    }

    // мяч
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(ballX + 0.14, ballY + 0.18, BALL_RADIUS, BALL_RADIUS * 0.8, 0, 0, Math.PI * 2);
    ctx.fill();
    this.drawBall(ctx, ballX, ballY, ballRot);

    // Линия прицела (заряд, штрафной, угловой): кривая учитывает закрутку
    const showAim =
      Math.abs(s.aimX) > 0.01 ||
      Math.abs(s.aimY) > 0.01;
    const isSetPieceAim =
      s.restart !== null &&
      (s.restart.type === 'freekick' || s.restart.type === 'corner') &&
      s.restart.team === 0 &&
      s.restart.taker === s.active;
    if (showAim && (s.charging || isSetPieceAim)) {
      const activeP = s.players[s.active];
      if (activeP) {
        let adx = s.aimX;
        let ady = s.aimY;
        const al = Math.hypot(adx, ady) || 1;
        adx /= al;
        ady /= al;
        const ad = activeP.team === 0 ? 1 : -1;
        const goalX = activeP.team === 0 ? FIELD_W : 0;
        let tipX = ballX + adx * 14;
        let tipY = ballY + ady * 14;
        let onGoal = false;
        if (isSetPieceAim) {
          tipX = goalX - ad * 0.2;
          tipY = s.setPieceAimY;
          onGoal = true;
        } else if (adx * ad > 0) {
          const t = (goalX - ballX) / adx;
          if (t > 0 && t < 40) {
            const hy = ballY + ady * t;
            if (Math.abs(hy - PITCH_CY) < GOAL_HALF + 1.0) {
              tipX = goalX - ad * 0.2;
              tipY = hy;
              onGoal = true;
            }
          }
        }
        const curl = s.aimSpin || 0;
        ctx.save();
        ctx.strokeStyle = 'rgba(255,210,63,0.85)';
        ctx.lineWidth = 0.085;
        ctx.setLineDash([0.42, 0.28]);
        ctx.beginPath();
        ctx.moveTo(ballX, ballY);
        if (Math.abs(curl) > 0.05) {
          const mx = (ballX + tipX) / 2 - (tipY - ballY) * curl * 0.5;
          const my = (ballY + tipY) / 2 + (tipX - ballX) * curl * 0.5;
          ctx.quadraticCurveTo(mx, my, tipX, tipY);
        } else {
          ctx.lineTo(tipX, tipY);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = onGoal ? '#ffd23f' : 'rgba(255,255,255,0.75)';
        ctx.lineWidth = 0.09;
        ctx.beginPath();
        ctx.arc(tipX, tipY, onGoal ? 0.42 : 0.26, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = onGoal ? '#ffd23f' : 'rgba(255,255,255,0.8)';
        ctx.beginPath();
        ctx.arc(tipX, tipY, onGoal ? 0.13 : 0.09, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}
