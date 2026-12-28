/**
 * Federinho — ядро симуляции матча (v0.1).
 *
 * Чистые функции без привязки к рендеру и DOM. Тот же код позже
 * запускается на Node-сервере для онлайна (v0.7).
 * Фиксированный таймстеп 60 Гц, детерминированный PRNG (seed).
 */

import { statEffectsFrom, type PlayerStats, type StatEffects } from './player';

export type Team = 0 | 1;
export type Role = 'GK' | 'DEF' | 'MID' | 'FWD';
export type Phase = 'kickoff' | 'playing' | 'goal' | 'halftime' | 'setpiece' | 'ended';
export type Tactic = 0 | 1 | 2;
export type FoulKind = 'slide' | 'collision' | 'handball';
export type BallKickType = 'pass' | 'shot' | 'clear' | null;
export type TrainingObjectiveId = 'sprint' | 'pass' | 'through' | 'cross' | 'goal' | 'freekick' | 'corner' | 'penalty' | 'tackle' | 'tackleSlide';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type SchemeId = '2-2-2' | '1-3-2' | '3-1-2' | '2-1-3';

export interface SchemeInfo {
  id: SchemeId;
  title: string;
  desc: string;
}

export const SCHEME_LIST: SchemeInfo[] = [
  { id: '2-2-2', title: '2-2-2 · Баланс', desc: '2 защитника, 2 полузащитника, 2 нападающих' },
  { id: '1-3-2', title: '1-3-2 · Контроль центра', desc: '1 защитник, 3 полузащитника, 2 нападающих' },
  { id: '3-1-2', title: '3-1-2 · Оборона и контратака', desc: '3 защитника, 1 полузащитник, 2 нападающих' },
  { id: '2-1-3', title: '2-1-3 · Атака', desc: '2 защитника, 1 полузащитник, 3 нападающих' },
];

export const DIFFICULTY_NAMES: Record<Difficulty, string> = {
  easy: 'Лёгкий',
  medium: 'Средний',
  hard: 'Сложный',
};

interface DifficultyTuning {
  aiSpeed: number;
  aiDecisionMin: number;
  aiDecisionMax: number;
  aiControlDelay: number;
  aiPassError: number;
  aiShootFactor: number;
  aiSlideChance: number;
  /** Насколько легче/сложнее сохранить мяч нашему вратарю (team 0). */
  homeGkSaveBonus: number;
  /** Насколько слабее вратарь соперника (team 1). */
  awayGkSaveNerf: number;
  homeGkReactBonus: number;
  awayGkReactPenalty: number;
  homeGkDive: number;
  awayGkDive: number;
}

const DIFFICULTY_TUNING: Record<Difficulty, DifficultyTuning> = {
  easy: {
    aiSpeed: 0.84,
    aiDecisionMin: 0.3,
    aiDecisionMax: 0.5,
    aiControlDelay: 0.45,
    aiPassError: 0.09,
    aiShootFactor: 0.6,
    aiSlideChance: 0.002,
    homeGkSaveBonus: 0.1,
    awayGkSaveNerf: 0.12,
    homeGkReactBonus: 0.04,
    awayGkReactPenalty: 0.07,
    homeGkDive: 10.4,
    awayGkDive: 7.8,
  },
  medium: {
    aiSpeed: 0.93,
    aiDecisionMin: 0.2,
    aiDecisionMax: 0.38,
    aiControlDelay: 0.34,
    aiPassError: 0.065,
    aiShootFactor: 1,
    aiSlideChance: 0.014,
    homeGkSaveBonus: 0.05,
    awayGkSaveNerf: 0.02,
    homeGkReactBonus: 0.025,
    awayGkReactPenalty: 0.015,
    homeGkDive: 10.0,
    awayGkDive: 9.2,
  },
  hard: {
    aiSpeed: 0.99,
    aiDecisionMin: 0.14,
    aiDecisionMax: 0.25,
    aiControlDelay: 0.26,
    aiPassError: 0.048,
    aiShootFactor: 1.15,
    aiSlideChance: 0.024,
    homeGkSaveBonus: 0,
    awayGkSaveNerf: 0,
    homeGkReactBonus: 0,
    awayGkReactPenalty: -0.03,
    homeGkDive: 9.6,
    awayGkDive: 10.4,
  },
};

export const FIXED_DT = 1 / 60;

export const FIELD_W = 60;
export const FIELD_H = 40;
export const PITCH_CX = FIELD_W / 2;
export const PITCH_CY = FIELD_H / 2;

export const GOAL_WIDTH = 6.6;
export const GOAL_HALF = GOAL_WIDTH / 2;
export const GOAL_DEPTH = 2.3;

export const BALL_RADIUS = 0.27;
export const PLAYER_RADIUS = 0.55;
export const POST_RADIUS = 0.12;

export const HALF_DURATION = 90;
export const KICKOFF_TIME = 3;
export const GOAL_CELEBRATION = 1.6;
export const HALFTIME_BREAK = 2.2;

export const BALL_FRICTION = 2.9;
export const SLIDE_TIME = 0.42;
export const SLIDE_RECOVER = 0.55;
export const SLIDE_COOLDOWN = 1.4;
export const SHOT_CHARGE_TIME = 0.85;

export const TEAM_SIZE = 7;
export const FORMATION_NAME = '2-2-2';
export const TACTIC_NAMES: readonly string[] = ['Прессинг', 'Баланс', 'Назад'];

export interface Slot {
  role: Role;
  number: number;
  x: number;
  y: number;
}

/** Расстановка 2-2-2 в системе координат «свои ворота слева, атака вправо». */
export const SLOTS_222: readonly Slot[] = [
  { role: 'GK', number: 1, x: 3.2, y: 20 },
  { role: 'DEF', number: 2, x: 12.5, y: 12.5 },
  { role: 'DEF', number: 3, x: 12.5, y: 27.5 },
  { role: 'MID', number: 8, x: 21, y: 13.5 },
  { role: 'MID', number: 10, x: 21, y: 26.5 },
  { role: 'FWD', number: 7, x: 27, y: 15.5 },
  { role: 'FWD', number: 9, x: 27, y: 24.5 },
];

/** Все схемы 6+1. Последний слот (индекс 6) всегда нападающий — он разыгрывает кикофф. */
export const FORMATIONS: Record<SchemeId, readonly Slot[]> = {
  '2-2-2': SLOTS_222,
  '1-3-2': [
    { role: 'GK', number: 1, x: 3.2, y: 20 },
    { role: 'DEF', number: 2, x: 12.5, y: 20 },
    { role: 'MID', number: 4, x: 21, y: 9.5 },
    { role: 'MID', number: 8, x: 21, y: 20 },
    { role: 'MID', number: 10, x: 21, y: 30.5 },
    { role: 'FWD', number: 7, x: 27.5, y: 14.5 },
    { role: 'FWD', number: 9, x: 27.5, y: 25.5 },
  ],
  '3-1-2': [
    { role: 'GK', number: 1, x: 3.2, y: 20 },
    { role: 'DEF', number: 2, x: 12, y: 9.5 },
    { role: 'DEF', number: 3, x: 12, y: 20 },
    { role: 'DEF', number: 4, x: 12, y: 30.5 },
    { role: 'MID', number: 8, x: 22, y: 20 },
    { role: 'FWD', number: 7, x: 28, y: 14.5 },
    { role: 'FWD', number: 9, x: 28, y: 25.5 },
  ],
  '2-1-3': [
    { role: 'GK', number: 1, x: 3.2, y: 20 },
    { role: 'DEF', number: 2, x: 12, y: 13.5 },
    { role: 'DEF', number: 3, x: 12, y: 26.5 },
    { role: 'MID', number: 8, x: 21.5, y: 20 },
    { role: 'FWD', number: 7, x: 28, y: 9.5 },
    { role: 'FWD', number: 10, x: 28, y: 20 },
    { role: 'FWD', number: 9, x: 28, y: 30.5 },
  ],
};

const ROLE_SPEED: Record<Role, number> = {
  GK: 4.6,
  DEF: 5.0,
  MID: 5.3,
  FWD: 5.6,
};

const SPRINT_MULT = 1.3;

const POSTS: readonly { x: number; y: number }[] = [
  { x: 0, y: PITCH_CY - GOAL_HALF },
  { x: 0, y: PITCH_CY + GOAL_HALF },
  { x: FIELD_W, y: PITCH_CY - GOAL_HALF },
  { x: FIELD_W, y: PITCH_CY + GOAL_HALF },
];

export interface Player {
  id: number;
  team: Team;
  role: Role;
  number: number;
  slot: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  dirX: number;
  dirY: number;
  stamina: number;
  sprinting: boolean;
  slideTimer: number;
  recoverTimer: number;
  stumbleTimer: number;
  slideDirX: number;
  slideDirY: number;
  slideWon: boolean;
  slideHit: boolean;
  kickCooldown: number;
  slideCooldown: number;
  aiTimer: number;
  gkHoldTimer: number;
  diveTimer: number;
  diveDirY: number;
  /** Активное забегание в свободную зону (сек). */
  runTimer: number;
  /** После паса игрок уходит в ширину, а не бежит за мячом (сек). */
  passSupportTimer: number;
  tackleCooldown: number;
  /** Рывок в штрафную под навес (кнопка J в атаке). */
  crossRunTimer: number;
  crossRunX: number;
  crossRunY: number;
  gkApproaching: boolean;
  gkAttempted: boolean;
  gkReactTimer: number;
}

export interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  rot: number;
  owner: number | null;
  ownerTime: number;
  lastTouchTeam: Team | null;
  lastTouchPlayer: number | null;
  kickType: BallKickType;
  /** Защитник уже проверялся на игру рукой при этом ударе. */
  handChecked: boolean;
  /** Мяч летит поверх стенки/полевых (стандарты) — полевые его не перехватывают. */
  overWallTimer: number;
}

export type RestartType = 'kickoff' | 'kickin' | 'goalkick' | 'freekick' | 'corner';

export interface Restart {
  type: RestartType;
  team: Team;
  x: number;
  y: number;
  taker: number;
  timer: number;
}

export interface GoalInfo {
  team: Team;
  scorer: number | null;
  ownGoal: boolean;
  minute: number;
}

export interface MatchStats {
  shots: [number, number];
  saves: [number, number];
  passCount: [number, number];
  possession: [number, number];
  /** Действия игрока (пасы, удары, навесы, отборы) — для анти-афк при начислении XP. */
  humanActions: number;
}

export type SimEvent =
  | { type: 'goal'; team: Team; scorer: number | null; minute: number }
  | { type: 'shot'; team: Team; player: number; charge: number }
  | { type: 'pass'; team: Team; player: number; target: number | null; through: boolean; cross?: boolean }
  | { type: 'tackle'; team: Team; player: number; won: boolean; kind?: 'standing' | 'slide' }
  | { type: 'save'; team: Team; player: number }
  | { type: 'post'; x: number; y: number }
  | { type: 'kickin'; team: Team }
  | { type: 'goal_kick'; team: Team }
  | { type: 'kickoff'; team: Team }
  | { type: 'foul'; team: Team; victim: number; kind: FoulKind; x: number; y: number }
  | { type: 'setpiece'; piece: 'freekick' | 'corner'; team: Team; x: number; y: number }
  | { type: 'whistle' }
  | { type: 'run'; team: Team; player: number }
  | { type: 'training_reset' }
  | { type: 'half_end'; half: 1 }
  | { type: 'match_end'; score: [number, number] }
  | { type: 'tactic'; tactic: Tactic };

export interface SimState {
  seed: number;
  rng: number;
  half: 1 | 2;
  halfTimeLeft: number;
  halfDuration: number;
  /** Секунды реального игрового времени (без пауз, празднования голов). */
  elapsed: number;
  phase: Phase;
  phaseTimer: number;
  difficulty: Difficulty;
  scheme: SchemeId;
  /** Бонусы характеристик «Моего игрока» (только для активного игрока команды 0). */
  effects: StatEffects | null;
  players: Player[];
  ball: Ball;
  score: [number, number];
  active: number;
  switchCooldown: number;
  manualControlTimer: number;
  charging: boolean;
  charge: number;
  tactic: Tactic;
  restart: Restart | null;
  kickoffTeam: Team;
  lastGoal: GoalInfo | null;
  passTarget: number | null;
  passTimer: number;
  events: SimEvent[];
  stats: MatchStats;
  /** Режим тренировки: без таймера и счёта, соперники-манекены. */
  training: boolean;
  trainingFreekickStarted: boolean;
  /** Тренировка обороны: манекен с мячом активен и ведёт мяч. */
  trainingDefenseActive: boolean;
  trainingDefenseLevel: number;
  /** Обратный отсчёт перед стартом упражнения обороны (сек). */
  trainingDefenseCountdown: number;
  /** Направление прицела активного игрока (видно при заряде и на стандартах). */
  aimX: number;
  aimY: number;
  /** Закрутка при стандарте: -1..1 (A/D). */
  aimSpin: number;
  /** Буфер удара/паса сходу: нажали до приёма мяча. */
  /** Переключать ли управление на получателя паса (для навеса — нет). */
  passSwitchPending: boolean;
  oneTouch: 'pass' | 'through' | 'shoot' | null;
  oneTouchTimer: number;
  shootWasDown: boolean;
  /** Забегание: кулдаун и кто недавно отдал пас (для стенки). */
  runCooldown: number;
  lastPasserId: number | null;
  lastPasserTimer: number;
  /** Прицел стандарта: точка в створе (мировая Y) и закрутка -1..1. */
  setPieceAimY: number;
  setPieceCurl: number;
  setPieceMoveXPrev: number;
  /** O на стандарте: партнёры на 5 с подтягиваются к штрафной. */
  attackPushTimer: number;
}

export interface InputFrame {
  moveX: number;
  moveY: number;
  sprint: boolean;
  /** Нажат в этом кадре (edge). */
  pass: boolean;
  /** Нажат в этом кадре (edge). Пас вперёд / на ход. */
  through: boolean;
  /** Удерживается: заряд удара копится, пока держим. */
  shoot: boolean;
  /** Нажат в этом кадре (edge). Подкат / отбор. */
  slide: boolean;
  /** Нажат в этом кадре (edge). Ручная смена игрока. */
  switch: boolean;
  /** Нажат в этом кадре (edge). Смена тактики. */
  tactic: boolean;
  /** Нажат в этом кадре (edge). Забегание партнёра (O). */
  run: boolean;
}

export function emptyInput(): InputFrame {
  return {
    moveX: 0,
    moveY: 0,
    sprint: false,
    pass: false,
    through: false,
    shoot: false,
    slide: false,
    switch: false,
    tactic: false,
    run: false,
  };
}

// ---------------------------------------------------------------------------
// Утилиты
// ---------------------------------------------------------------------------

function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}

function attackDir(team: Team): number {
  return team === 0 ? 1 : -1;
}

function framePos(team: Team, x: number, y: number): { x: number; y: number } {
  return team === 0 ? { x, y } : { x: FIELD_W - x, y: FIELD_H - y };
}

function worldPos(team: Team, fx: number, fy: number): { x: number; y: number } {
  return team === 0 ? { x: fx, y: fy } : { x: FIELD_W - fx, y: FIELD_H - fy };
}

function nextRand(s: SimState): number {
  let x = s.rng | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  s.rng = x | 0;
  return ((x >>> 0) % 1000003) / 1000003;
}

function formationPos(team: Team, slot: number, scheme: SchemeId = '2-2-2'): { x: number; y: number } {
  const sl = FORMATIONS[scheme][slot];
  return team === 0 ? { x: sl.x, y: sl.y } : { x: FIELD_W - sl.x, y: FIELD_H - sl.y };
}

export function kickoffTakerIndex(team: Team): number {
  return team * TEAM_SIZE + 6;
}

function nearestOutfieldIndex(s: SimState, team: Team, x: number, y: number): number {
  let best = team * TEAM_SIZE + 1;
  let bestD = Infinity;
  for (let slot = 1; slot < TEAM_SIZE; slot++) {
    const p = s.players[team * TEAM_SIZE + slot];
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestD) {
      bestD = d;
      best = p.id;
    }
  }
  return best;
}

export function matchMinute(s: SimState): number {
  const progress = 1 - s.halfTimeLeft / s.halfDuration;
  return Math.min(90, Math.floor(((s.half - 1) + progress) * 45) + 1);
}

export function getWinner(s: SimState): Team | null {
  if (s.score[0] === s.score[1]) return null;
  return s.score[0] > s.score[1] ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Создание матча
// ---------------------------------------------------------------------------

function makePlayer(team: Team, slot: number, sl: Slot): Player {
  return {
    id: team * TEAM_SIZE + slot,
    team,
    role: sl.role,
    number: sl.number,
    slot,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    dirX: attackDir(team),
    dirY: 0,
    stamina: 100,
    sprinting: false,
    slideTimer: 0,
    recoverTimer: 0,
    stumbleTimer: 0,
    slideDirX: 0,
    slideDirY: 0,
    slideWon: false,
    slideHit: false,
    kickCooldown: 0,
    slideCooldown: 0,
    aiTimer: 0.15,
    gkHoldTimer: 0,
    diveTimer: 0,
    diveDirY: 0,
    runTimer: 0,
    passSupportTimer: 0,
    tackleCooldown: 0,
    crossRunTimer: 0,
    crossRunX: 0,
    crossRunY: 0,
    gkApproaching: false,
    gkAttempted: false,
    gkReactTimer: 0,
  };
}

export function createMatch(
  opts: {
    seed?: number;
    halfDuration?: number;
    difficulty?: Difficulty;
    scheme?: SchemeId;
    playerStats?: PlayerStats;
  } = {},
): SimState {
  const seed = (opts.seed ?? 1234567) | 0;
  const difficulty = opts.difficulty ?? 'medium';
  const scheme = opts.scheme ?? '2-2-2';
  const effects = opts.playerStats ? statEffectsFrom(opts.playerStats) : null;
  const players: Player[] = [];
  for (const team of [0, 1] as Team[]) {
    for (let slot = 0; slot < FORMATIONS[scheme].length; slot++) {
      players.push(makePlayer(team, slot, FORMATIONS[scheme][slot]));
    }
  }
  const halfDuration = opts.halfDuration ?? HALF_DURATION;
  const s: SimState = {
    seed,
    rng: seed || 1,
    half: 1,
    halfTimeLeft: halfDuration,
    halfDuration,
    elapsed: 0,
    phase: 'kickoff',
    phaseTimer: KICKOFF_TIME,
    difficulty,
    scheme,
    effects,
    players,
    ball: {
      x: PITCH_CX,
      y: PITCH_CY,
      vx: 0,
      vy: 0,
      spin: 0,
      rot: 0,
      owner: null,
      ownerTime: 0,
      lastTouchTeam: null,
      lastTouchPlayer: null,
      kickType: null,
      handChecked: false,
      overWallTimer: 0,
    },
    score: [0, 0],
    active: kickoffTakerIndex(0),
    switchCooldown: 0,
    manualControlTimer: 0,
    charging: false,
    charge: 0,
    tactic: 1,
    restart: null,
    kickoffTeam: 0,
    lastGoal: null,
    passTarget: null,
    passTimer: 0,
    events: [],
    stats: {
      shots: [0, 0],
      saves: [0, 0],
      passCount: [0, 0],
      possession: [0, 0],
      humanActions: 0,
    },
    training: false,
    trainingFreekickStarted: false,
    trainingDefenseActive: false,
    trainingDefenseLevel: 0,
    trainingDefenseCountdown: 0,
    aimX: 0,
    aimY: 0,
    aimSpin: 0,
    passSwitchPending: true,
    oneTouch: null,
    oneTouchTimer: 0,
    shootWasDown: false,
    runCooldown: 0,
    lastPasserId: null,
    lastPasserTimer: 0,
    setPieceAimY: PITCH_CY,
    setPieceCurl: 0,
    setPieceMoveXPrev: 0,
    attackPushTimer: 0,
  };
  setupKickoff(s, 0);
  return s;
}

function setupKickoff(s: SimState, kickoffTeam: Team): void {
  s.kickoffTeam = kickoffTeam;
  s.restart = null;
  s.phase = 'kickoff';
  s.phaseTimer = KICKOFF_TIME;
  s.passTarget = null;
  s.passTimer = 0;
  s.charging = false;
  s.charge = 0;
  s.manualControlTimer = 0;
  s.aimX = 0;
  s.aimY = 0;
  s.aimSpin = 0;
  s.oneTouch = null;
  s.oneTouchTimer = 0;
  s.shootWasDown = false;
  s.runCooldown = 0;
  s.lastPasserId = null;
  s.lastPasserTimer = 0;
  s.attackPushTimer = 0;
  s.setPieceCurl = 0;
  s.setPieceMoveXPrev = 0;
  s.setPieceAimY = PITCH_CY;

  const b = s.ball;
  b.x = PITCH_CX;
  b.y = PITCH_CY;
  b.vx = 0;
  b.vy = 0;
  b.spin = 0;
  b.owner = null;
  b.ownerTime = 0;
  b.lastTouchTeam = null;
  b.lastTouchPlayer = null;
  b.kickType = null;
  b.handChecked = false;

  for (const p of s.players) {
    const pos = formationPos(p.team, p.slot, s.scheme);
    p.x = pos.x;
    p.y = pos.y;
    p.vx = 0;
    p.vy = 0;
    p.dirX = attackDir(p.team);
    p.dirY = 0;
    p.sprinting = false;
    p.slideTimer = 0;
    p.recoverTimer = 0;
    p.stumbleTimer = 0;
    p.slideWon = false;
    p.slideHit = false;
    p.kickCooldown = 0;
    p.slideCooldown = 0;
    p.gkHoldTimer = 0;
    p.diveTimer = 0;
    p.diveDirY = 0;
    p.gkApproaching = false;
    p.gkAttempted = false;
    p.gkReactTimer = 0;
    p.runTimer = 0;
    p.passSupportTimer = 0;
    p.crossRunTimer = 0;
    p.aiTimer = 0.1 + nextRand(s) * 0.12;
  }

  const taker = s.players[kickoffTakerIndex(kickoffTeam)];
  const ad = attackDir(kickoffTeam);
  taker.x = PITCH_CX - ad * 0.9;
  taker.y = PITCH_CY;
  taker.dirX = ad;
  taker.dirY = 0;

  s.active = kickoffTeam === 0 ? taker.id : nearestOutfieldIndex(s, 0, PITCH_CX, PITCH_CY);
  s.switchCooldown = 0.7;
}

// ---------------------------------------------------------------------------
// Ввод / переключение игроков
// ---------------------------------------------------------------------------

function manualSwitch(s: SimState): void {
  if (s.phase !== 'playing' || s.restart) return;
  const b = s.ball;
  if (b.owner !== null) {
    const owner = s.players[b.owner];
    if (owner.team === 0 && owner.role === 'GK') return; // вратарём управляет игрок
  }
  const cands = s.players
    .filter((p) => p.team === 0 && p.role !== 'GK')
    .sort((a, c) => Math.hypot(a.x - b.x, a.y - b.y) - Math.hypot(c.x - b.x, c.y - b.y));
  if (cands.length === 0) return;
  const next = cands.find((p) => p.id !== s.active) ?? cands[0];
  s.active = next.id;
  s.switchCooldown = 0.35;
  s.manualControlTimer = 2.5;
  s.charging = false;
  s.charge = 0;
}

function setActivePlayer(s: SimState, id: number): void {
  if (s.active === id) return;
  s.active = id;
  s.charging = false;
  s.charge = 0;
}

function updateActive(s: SimState): void {
  if (s.phase !== 'playing') return;
  if (s.restart) {
    if (s.restart.team === 0) setActivePlayer(s, s.restart.taker);
    return;
  }
  const b = s.ball;
  const owner = b.owner !== null ? s.players[b.owner] : null;

  // Наш вратарь поймал мяч — управление переходит к нему, ввод мяча за игроком.
  if (owner && owner.team === 0 && owner.role === 'GK') {
    setActivePlayer(s, owner.id);
    s.manualControlTimer = 0;
    s.switchCooldown = Math.max(s.switchCooldown, 0.2);
    return;
  }

  if (s.manualControlTimer > 0) return;
  if (s.passTimer > 0 && s.passTarget !== null) {
    const t = s.players[s.passTarget];
    if (s.passSwitchPending && t.team === 0) setActivePlayer(s, t.id);
    return;
  }
  if (owner && owner.team === 0) {
    if (s.active !== owner.id) {
      setActivePlayer(s, owner.id);
      s.switchCooldown = Math.max(s.switchCooldown, 0.2);
    }
    return;
  }
  if (s.switchCooldown > 0) return;
  const cand = nearestOutfieldIndex(s, 0, b.x, b.y);
  if (cand !== s.active) {
    const cur = s.players[s.active];
    const candP = s.players[cand];
    const dCur = Math.hypot(cur.x - b.x, cur.y - b.y);
    const dCand = Math.hypot(candP.x - b.x, candP.y - b.y);
    if (
      cur.role === 'GK' ||
      cur.slideTimer > 0 ||
      cur.stumbleTimer > 0.2 ||
      dCand + 0.9 < dCur
    ) {
      setActivePlayer(s, cand);
      s.switchCooldown = 0.45;
    }
  }
}

// ---------------------------------------------------------------------------
// Удары, пасы, подкаты
// ---------------------------------------------------------------------------

function kickBall(
  s: SimState,
  p: Player,
  dirX: number,
  dirY: number,
  speed: number,
  spin: number,
  kickType: BallKickType = null,
): void {
  const len = Math.hypot(dirX, dirY) || 1;
  const nx = dirX / len;
  const ny = dirY / len;
  const b = s.ball;
  if (s.restart) s.restart = null;
  b.vx = nx * speed;
  b.vy = ny * speed;
  b.spin = spin;
  b.owner = null;
  b.ownerTime = 0;
  b.kickType = kickType;
  b.handChecked = false;
  b.overWallTimer = 0;
  b.lastTouchTeam = p.team;
  b.lastTouchPlayer = p.id;
  p.kickCooldown = Math.max(p.kickCooldown, 0.36);
  p.dirX = nx;
  p.dirY = ny;
  p.stamina = Math.max(0, p.stamina - speed * 0.07);
  if (s.active === p.id && p.role === 'GK') s.switchCooldown = 0;
}

function doPass(
  s: SimState,
  passer: Player,
  mate: Player,
  tx: number,
  ty: number,
  errRad: number,
  speedOverride?: number,
  through = false,
  cross = false,
  switchActive = true,
): void {
  const b = s.ball;
  let dx = tx - b.x;
  let dy = ty - b.y;
  const d = Math.hypot(dx, dy) || 1;
  let speed =
    speedOverride ?? clamp(Math.sqrt(2 * BALL_FRICTION * Math.max(d, 1)) + 2.3, 8.5, 18);
  let err = errRad;
  if (s.effects && passer.team === 0 && passer.id === s.active) {
    speed *= s.effects.passSpeedMult;
    err *= s.effects.passErrorMult;
  }
  const ang = (nextRand(s) * 2 - 1) * err;
  const nx = dx / d;
  const ny = dy / d;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const rx = nx * ca - ny * sa;
  const ry = nx * sa + ny * ca;
  s.passTarget = null;
  s.passTimer = 0;
  s.passSwitchPending = switchActive;
  kickBall(s, passer, rx, ry, speed, 0, 'pass');
  s.stats.passCount[passer.team]++;
  s.passTarget = mate.id;
  s.passTimer = clamp(d / speed + 0.8, 0.8, 2.1);
  passer.passSupportTimer = 1.6;
  if (passer.team === 0) {
    s.lastPasserId = passer.id;
    s.lastPasserTimer = 3.0;
  }
  s.events.push({
    type: 'pass',
    team: passer.team,
    player: passer.id,
    target: mate.id,
    through,
    cross,
  });
  if (passer.team === 0) {
    if (switchActive) setActivePlayer(s, mate.id);
    s.switchCooldown = 0.5;
    s.manualControlTimer = 0;
  }
}

function humanPass(s: SimState, p: Player, input: InputFrame, through: boolean): void {
  const b = s.ball;
  if (p.team === 0 && p.id === s.active) s.stats.humanActions++;
  const lofted =
    through && s.restart !== null && (s.restart.type === 'freekick' || s.restart.type === 'corner');
  let ax = input.moveX;
  let ay = input.moveY;
  const al = Math.hypot(ax, ay);
  if (al < 0.2) {
    ax = p.dirX;
    ay = p.dirY;
  } else {
    ax /= al;
    ay /= al;
  }
  const ad = attackDir(p.team);

  let best: Player | null = null;
  let bestScore = -Infinity;
  for (const m of s.players) {
    if (m.team !== p.team || m.id === p.id || m.role === 'GK') continue;
    const mx = m.x - b.x;
    const my = m.y - b.y;
    const d = Math.hypot(mx, my) || 1;
    const align = (mx * ax + my * ay) / d;
    const fwd = (m.x - p.x) * ad;
    if (through && fwd < 1.5 && d < 12) continue;
    let score = align * 1.6 - d * 0.028 + (m.role === 'FWD' ? 0.08 : 0);
    if (m.runTimer > 0) score += through ? 1.4 : 0.35;
    if (through) {
      score += fwd * 0.035 + (m.role === 'FWD' ? 0.15 : 0) + 0.25;
    } else if (align < -0.15) {
      score -= 1.5;
    }
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }

  if (!best) {
    kickBall(s, p, ax, ay, 8.5, 0, 'pass');
    s.events.push({ type: 'pass', team: p.team, player: p.id, target: null, through });
    return;
  }

  let tx: number;
  let ty: number;
  if (through) {
    const d = Math.hypot(best.x - p.x, best.y - p.y);
    const run = clamp(1.8 + d * 0.14, 2.5, 7.5);
    tx = clamp(best.x + ad * run + best.vx * 0.3, 1.8, FIELD_W - 1.8);
    ty = clamp(best.y + (PITCH_CY - best.y) * 0.08 + best.vy * 0.2, 1, FIELD_H - 1);
    doPass(s, p, best, tx, ty, 0.06, undefined, true);
    if (lofted) s.ball.overWallTimer = 0.42;
  } else {
    const d = Math.hypot(best.x - p.x, best.y - p.y);
    const lead = clamp(d / 13, 0.05, 0.45);
    tx = clamp(best.x + best.vx * lead * 0.5, 1.5, FIELD_W - 1.5);
    ty = clamp(best.y + best.vy * lead * 0.5, 0.8, FIELD_H - 0.8);
    doPass(s, p, best, tx, ty, 0.04);
  }
}

/** Направление удара с доводкой в створ (без разброса). */
function computeShotAim(
  s: SimState,
  p: Player,
  aimX: number,
  aimY: number,
): { dx: number; dy: number } {
  const b = s.ball;
  const ad = attackDir(p.team);
  const goalX = p.team === 0 ? FIELD_W : 0;
  const dGoal = Math.hypot(goalX - b.x, PITCH_CY - b.y);
  const humanKicker =
    p.id === s.active &&
    (b.owner === p.id || (s.restart !== null && s.restart.taker === p.id));

  if (humanKicker) {
    const setPieceKick =
      s.restart !== null && (s.restart.type === 'freekick' || s.restart.type === 'corner');
    if (setPieceKick) {
      // Точка прицела выбрана W/S; для закрутки слегка смещаем начальное направление,
      // чтобы мяч по дуге пришёл именно в выбранную точку.
      const ty = clamp(
        s.setPieceAimY - s.setPieceCurl * 0.13 * Math.min(dGoal, 25),
        PITCH_CY - GOAL_HALF + 0.2,
        PITCH_CY + GOAL_HALF - 0.2,
      );
      const gx = goalX - b.x;
      const gy = ty - b.y;
      const gl = Math.hypot(gx, gy) || 1;
      return { dx: gx / gl, dy: gy / gl };
    }
    // Человек всегда бьёт в сторону ворот соперника: WASD двигает игрока,
    // но не сбивает прицел. Вверх/вниз — выбор точки в створе.
    const lat = Math.abs(aimY) < 0.15 ? 0 : clamp(aimY, -1, 1);
    let targetY: number;
    if (Math.abs(lat) < 0.22 && dGoal < 30) {
      const oppGk = s.players[((1 - p.team) as Team) * TEAM_SIZE];
      const side =
        Math.abs(oppGk.y - PITCH_CY) < 0.25
          ? p.id % 2 === 0
            ? 1
            : -1
          : oppGk.y > PITCH_CY
            ? -1
            : 1;
      targetY = PITCH_CY + side * (GOAL_HALF - 1.0);
    } else {
      targetY = PITCH_CY + lat * (GOAL_HALF - 0.9);
    }
    const gx = goalX - b.x;
    const gy = targetY - b.y;
    const gl = Math.hypot(gx, gy) || 1;
    return { dx: gx / gl, dy: gy / gl };
  }

  // ИИ: aimX/aimY — вектор на цель.
  const al = Math.hypot(aimX, aimY);
  let dx: number;
  let dy: number;
  if (al < 0.05) {
    const dl = Math.hypot(p.dirX, p.dirY) || 1;
    dx = p.dirX / dl;
    dy = p.dirY / dl;
  } else {
    dx = aimX / al;
    dy = aimY / al;
  }
  if (dx * ad > 0 && dGoal < 38) {
    const lat = clamp((aimY - (PITCH_CY - b.y)) / (GOAL_HALF - 0.9), -1, 1);
    const toGx = goalX - b.x;
    const toGy = PITCH_CY - b.y;
    const dG = Math.hypot(toGx, toGy) || 1;
    const align = (dx * toGx + dy * toGy) / dG;
    if (align > 0.1) {
      const targetY = PITCH_CY + lat * (GOAL_HALF - 0.9);
      const tgx = toGx / dG;
      const tgy = (targetY - b.y) / dG;
      const w = clamp((align - 0.1) / 0.7, 0, 1) * 0.76;
      dx = dx * (1 - w) + tgx * w;
      dy = dy * (1 - w) + tgy * w;
      const nl = Math.hypot(dx, dy) || 1;
      dx /= nl;
      dy /= nl;
    }
  }
  return { dx, dy };
}

function performShot(
  s: SimState,
  p: Player,
  charge: number,
  aimX: number,
  aimY: number,
  oneTouch = false,
): void {
  const aim = computeShotAim(s, p, aimX, aimY);
  const dx = aim.dx;
  const dy = aim.dy;
  const setPieceKick =
    s.restart !== null && (s.restart.type === 'freekick' || s.restart.type === 'corner');
  const human = p.id === s.active;
  const curl = human && setPieceKick ? s.setPieceCurl * 0.95 : 0;
  const boosted = !!s.effects && p.team === 0 && p.id === s.active;
  if (boosted) s.stats.humanActions++;
  let spread = (0.02 + 0.085 * charge) * (p.stamina < 25 ? 1.35 : 1) * (oneTouch ? 1.9 : 1);
  if (boosted && s.effects) spread *= s.effects.shotSpreadMult;
  const ang = (nextRand(s) * 2 - 1) * spread;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const rx = dx * ca - dy * sa;
  const ry = dx * sa + dy * ca;
  let speed = (14.5 + 11.5 * charge + (p.stamina > 70 ? 0.7 : 0)) * (oneTouch ? 0.95 : 1);
  if (boosted && s.effects) speed *= s.effects.shotPowerMult;
  const perpX = -ry;
  const perpY = rx;
  const latVel = p.vx * perpX + p.vy * perpY;
  const spin =
    clamp(latVel * 0.055, -0.45, 0.45) +
    (nextRand(s) * 2 - 1) * 0.12 * charge +
    curl;
  s.passTarget = null;
  s.passTimer = 0;
  s.aimX = 0;
  s.aimY = 0;
  s.aimSpin = 0;
  kickBall(s, p, rx, ry, speed, spin, 'shot');
  if (setPieceKick) s.ball.overWallTimer = 0.4;
  s.stats.shots[p.team]++;
  s.events.push({ type: 'shot', team: p.team, player: p.id, charge });
}

/** Навес в атаке (кнопка J при владении): мяч летит в штрафную на дальнюю штангу. */
function humanCross(s: SimState, p: Player, switchActive = false): void {
  const b = s.ball;
  if (b.owner !== p.id) return;
  if (p.team === 0 && p.id === s.active) s.stats.humanActions++;
  if (p.slideTimer > 0 || p.stumbleTimer > 0 || p.recoverTimer > 0) return;
  if (Math.hypot(p.x - b.x, p.y - b.y) > 1.65) return;
  const team = p.team;
  const ad = attackDir(team);
  const goalX = team === 0 ? FIELD_W : 0;
  let mate: Player | null = null;
  let bestScore = -Infinity;
  for (const m of s.players) {
    if (m.team !== team || m.id === p.id || m.role === 'GK') continue;
    const mf = framePos(team, m.x, m.y);
    const score = mf.x + (m.role === 'FWD' ? 3 : 0) - Math.abs(mf.y - PITCH_CY) * 0.25 - Math.hypot(m.x - b.x, m.y - b.y) * 0.08;
    if (score > bestScore) {
      bestScore = score;
      mate = m;
    }
  }
  const side = b.y < PITCH_CY ? 1 : -1;
  const farPostY = PITCH_CY + side * 2.2;
  let tx = goalX - ad * 7.5;
  let ty = farPostY;
  if (mate) {
    // Целимся в точку в 4-5 м впереди адресата по направлению к воротам,
    // чтобы он реально успевал набежать на навес (и в сторону дальней штанги).
    const mateTargetY = mate.y + (farPostY - mate.y) * 0.55;
    ty = clamp(mateTargetY, 5.5, FIELD_H - 5.5);
    const ahead = mate.x + ad * 4.6;
    tx = team === 0 ? Math.min(ahead, FIELD_W - 5.2) : Math.max(ahead, 5.2);
    tx = clamp(tx, 3, FIELD_W - 3);
    mate.crossRunTimer = 2.4;
    mate.crossRunX = tx;
    mate.crossRunY = ty;
  }
  // Второй партнёр делает рывок к ближней штанге / центру штрафной.
  const other = s.players
    .filter((m) => m.team === team && m.id !== p.id && m.role !== 'GK' && m.id !== mate?.id)
    .sort(
      (a, c) =>
        framePos(team, c.x, c.y).x +
        (c.role === 'FWD' ? 3 : 0) -
        Math.hypot(c.x - b.x, c.y - b.y) * 0.08 -
        (framePos(team, a.x, a.y).x +
          (a.role === 'FWD' ? 3 : 0) -
          Math.hypot(a.x - b.x, a.y - b.y) * 0.08),
    )[0];
  if (other) {
    other.crossRunTimer = 2.4;
    other.crossRunX = clamp(goalX - ad * 9.5, 4, FIELD_W - 4);
    other.crossRunY = clamp(PITCH_CY - side * 1.8, 5.5, FIELD_H - 5.5);
  }
  s.attackPushTimer = Math.max(s.attackPushTimer, 2.6);
  const dist = Math.hypot(tx - b.x, ty - b.y);
  const speed = clamp(dist * 0.78 + 5.2, 12, 16.2);
  if (mate) {
    doPass(s, p, mate, tx, ty, 0.06, speed, false, true, switchActive);
    s.ball.overWallTimer = 0.42;
  } else {
    kickBall(s, p, tx - b.x, ty - b.y, speed, 0.08, 'clear');
    s.ball.overWallTimer = 0.35;
    s.events.push({ type: 'pass', team, player: p.id, target: null, through: false, cross: true });
  }
}

function canSlide(p: Player): boolean {
  return (
    p.slideTimer <= 0 &&
    p.recoverTimer <= 0 &&
    p.slideCooldown <= 0 &&
    p.stumbleTimer <= 0 &&
    p.stamina >= 8
  );
}

function triggerSlide(s: SimState, p: Player, dx: number, dy: number): void {
  if (p.team === 0 && p.id === s.active) s.stats.humanActions++;
  let len = Math.hypot(dx, dy);
  let nx: number;
  let ny: number;
  if (len < 0.05) {
    nx = p.dirX;
    ny = p.dirY;
  } else {
    nx = dx / len;
    ny = dy / len;
  }
  len = Math.hypot(nx, ny) || 1;
  nx /= len;
  ny /= len;
  p.slideTimer = SLIDE_TIME;
  p.slideDirX = nx;
  p.slideDirY = ny;
  p.slideWon = false;
  p.slideHit = false;
  p.vx = nx * 9.6;
  p.vy = ny * 9.6;
  p.stamina = Math.max(0, p.stamina - 12);
  p.kickCooldown = Math.max(p.kickCooldown, 0.15);
  p.slideCooldown = SLIDE_COOLDOWN;
  p.sprinting = false;
  if (p.id === s.active) {
    s.charging = false;
    s.charge = 0;
  }
}

function handleHumanKicks(s: SimState, input: InputFrame, dt: number): void {
  const p = s.players[s.active];
  if (p.team !== 0) {
    s.shootWasDown = input.shoot;
    return;
  }
  const b = s.ball;
  const d = Math.hypot(p.x - b.x, p.y - b.y);
  const ownerOk = b.owner === null || b.owner === p.id;
  const restartOk = !s.restart || s.restart.taker === p.id;
  const able =
    restartOk &&
    ownerOk &&
    d <= 1.65 &&
    p.slideTimer <= 0 &&
    p.stumbleTimer <= 0 &&
    p.recoverTimer <= 0;
  const setPieceHuman =
    s.restart !== null &&
    (s.restart.type === 'freekick' || s.restart.type === 'corner') &&
    s.restart.team === 0 &&
    s.restart.taker === p.id;
  const shootEdge = input.shoot && !s.shootWasDown;
  const ballOwner = b.owner !== null ? s.players[b.owner] : null;
  // Как в FC: при обороне L — это отбор, при владении — удар.
  if (ballOwner !== null && ballOwner.team === 1) {
    if (shootEdge) attemptStandingTackle(s, p);
    s.charging = false;
    s.charge = 0;
    s.aimX = 0;
    s.aimY = 0;
    s.aimSpin = 0;
    s.shootWasDown = input.shoot;
    return;
  }
  const bSpeed = Math.hypot(b.vx, b.vy);
  const incoming = b.owner === null && bSpeed > 4 && d < 9 && d > 1.15;

  // Одно касание: нажали пас/удар, пока мяч ещё летит после паса партнёра.
  if (incoming) {
    if (input.pass) {
      s.oneTouch = 'pass';
      s.oneTouchTimer = 0.95;
    } else if (input.through) {
      s.oneTouch = 'through';
      s.oneTouchTimer = 0.95;
    } else if (shootEdge) {
      s.oneTouch = 'shoot';
      s.oneTouchTimer = 0.95;
    }
  }

  if (!able) {
    if (s.charging) {
      s.charging = false;
      s.charge = 0;
    }
    if (!setPieceHuman) {
      s.aimX = 0;
      s.aimY = 0;
      s.aimSpin = 0;
    }
    s.shootWasDown = input.shoot;
    return;
  }

  // Исполняем буфер одно касание сразу, как только мяч в радиусе удара.
  if (s.oneTouch) {
    const ot = s.oneTouch;
    s.oneTouch = null;
    s.oneTouchTimer = 0;
    s.charging = false;
    s.charge = 0;
    if (ot === 'pass') {
      s.aimX = 0;
      s.aimY = 0;
      s.aimSpin = 0;
      humanPass(s, p, input, false);
      s.shootWasDown = input.shoot;
      return;
    }
    if (ot === 'through') {
      s.aimX = 0;
      s.aimY = 0;
      s.aimSpin = 0;
      humanPass(s, p, input, true);
      s.shootWasDown = input.shoot;
      return;
    }
    if (ot === 'shoot') {
      performShot(s, p, 0.45, input.moveX, input.moveY, true);
      s.shootWasDown = input.shoot;
      return;
    }
  }

  // Прицел: при заряде удара и постоянно на штрафном/угловом.
  if (setPieceHuman) {
    // W/S плавно двигают точку в створе, A/D — закрутка (как в FC: сначала прицел, потом обводка).
    const minY = PITCH_CY - (GOAL_HALF - 0.45);
    const maxY = PITCH_CY + (GOAL_HALF - 0.45);
    s.setPieceAimY = clamp(s.setPieceAimY + input.moveY * 4.2 * dt, minY, maxY);
    const mx = clamp(input.moveX, -1, 1);
    // Короткое нажатие A/D сразу даёт заметный шаг закрутки, удержание — докручивает.
    if (Math.abs(mx) > 0.5 && Math.abs(s.setPieceMoveXPrev) < 0.5) {
      s.setPieceCurl = clamp(s.setPieceCurl + Math.sign(mx) * 0.3, -1, 1);
    }
    if (Math.abs(mx) > 0.5) {
      s.setPieceCurl = clamp(s.setPieceCurl + mx * 2.0 * dt, -1, 1);
    }
    s.setPieceMoveXPrev = mx;
  }
  if (input.shoot || setPieceHuman) {
    const aim = computeShotAim(s, p, input.moveX, input.moveY);
    s.aimX = aim.dx;
    s.aimY = aim.dy;
    s.aimSpin = setPieceHuman ? s.setPieceCurl : 0;
  }

  if (input.shoot) {
    s.charging = true;
    s.charge = Math.min(1, s.charge + dt / SHOT_CHARGE_TIME);
  } else if (s.charging) {
    const charge = s.charge;
    s.charging = false;
    s.charge = 0;
    performShot(s, p, charge, input.moveX, input.moveY, false);
  }

  if (input.pass) {
    s.charging = false;
    s.charge = 0;
    s.aimX = 0;
    s.aimY = 0;
    s.aimSpin = 0;
    humanPass(s, p, input, false);
  } else if (input.through) {
    s.charging = false;
    s.charge = 0;
    s.aimX = 0;
    s.aimY = 0;
    s.aimSpin = 0;
    humanPass(s, p, input, true);
  }
  s.shootWasDown = input.shoot;
}

// ---------------------------------------------------------------------------
// ИИ
// ---------------------------------------------------------------------------

interface MoveIntent {
  x: number;
  y: number;
  sprint: boolean;
  speedOverride?: number;
}

const ZERO_INTENT: MoveIntent = { x: 0, y: 0, sprint: false };

function makeIntent(x: number, y: number, sprint: boolean, speedOverride?: number): MoveIntent {
  return { x, y, sprint, speedOverride };
}

function moveToward(
  p: Player,
  x: number,
  y: number,
  sprint: boolean,
  speedOverride?: number,
  deadzone = 0.12,
): MoveIntent {
  const dx = x - p.x;
  const dy = y - p.y;
  const d = Math.hypot(dx, dy);
  if (d < deadzone) return ZERO_INTENT;
  return makeIntent(dx / d, dy / d, sprint, speedOverride);
}

function aiPass(
  s: SimState,
  p: Player,
  forwardPref: boolean,
  allowBack: boolean,
  errRad: number,
): boolean {
  const pf = framePos(p.team, p.x, p.y);
  let best: Player | null = null;
  let bestScore = -Infinity;

  for (const m of s.players) {
    if (m.team !== p.team || m.id === p.id) continue;
    if (m.role === 'GK') continue;
    const d = Math.hypot(m.x - p.x, m.y - p.y);
    if (d < 2.0 || d > 40) continue;
    const mf = framePos(p.team, m.x, m.y);
    const fwd = mf.x - pf.x;
    if (!allowBack && fwd < -6) continue;

    let open = 7;
    for (const o of s.players) {
      if (o.team !== p.team) open = Math.min(open, Math.hypot(o.x - m.x, o.y - m.y));
    }
    let lane = 6;
    const ux = m.x - p.x;
    const uy = m.y - p.y;
    const d2 = d * d;
    for (const o of s.players) {
      if (o.team === p.team) continue;
      const t = clamp(((o.x - p.x) * ux + (o.y - p.y) * uy) / d2, 0, 0.9);
      const px = p.x + ux * t;
      const py = p.y + uy * t;
      lane = Math.min(lane, Math.hypot(o.x - px, o.y - py));
    }
    const lanePenalty = lane < 1.4 ? (1.4 - lane) * 3.5 : 0;
    let score =
      (forwardPref ? fwd * 0.3 : 0) +
      Math.min(open, 6) * 0.35 +
      Math.min(lane, 5) * 0.45 -
      d * 0.09 -
      lanePenalty;
    if (allowBack) score += Math.max(0, -fwd) * 0.04;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }

  if (!best || bestScore < -2.2) return false;

  const d = Math.hypot(best.x - p.x, best.y - p.y);
  const lead = clamp(d / 14, 0.05, 0.45);
  const ad = attackDir(p.team);
  let tx = best.x + best.vx * lead * 0.6 + ad * (forwardPref ? Math.min(2.2, d * 0.06) : 0);
  let ty = best.y + best.vy * lead * 0.5;
  tx = clamp(tx, 1.8, FIELD_W - 1.8);
  ty = clamp(ty, 1, FIELD_H - 1);
  doPass(s, p, best, tx, ty, errRad);
  return true;
}

function aiOwnerDecision(s: SimState, p: Player): void {
  const b = s.ball;
  const goalX = p.team === 0 ? FIELD_W : 0;
  const dGoal = Math.hypot(goalX - p.x, PITCH_CY - p.y);

  let pressure = Infinity;
  for (const o of s.players) {
    if (o.team !== p.team) pressure = Math.min(pressure, Math.hypot(o.x - p.x, o.y - p.y));
  }

  const tuning = DIFFICULTY_TUNING[s.difficulty];

  if (dGoal < 24 && Math.abs(p.y - PITCH_CY) < 15) {
    const shootProb =
      Math.min(0.95, (dGoal < 11 ? 0.7 : dGoal < 17 ? 0.42 : 0.22) * tuning.aiShootFactor);
    if ((pressure < 2.8 || dGoal < 14) && nextRand(s) < shootProb) {
      const charge = clamp(0.3 + dGoal / 38, 0.32, 0.84);
      const lat = (nextRand(s) * 2 - 1) * (GOAL_HALF - 1.1);
      performShot(s, p, charge, goalX - b.x, PITCH_CY + lat - b.y);
      p.aiTimer = 0.8;
      return;
    }
  }

  if (pressure < 2.6 || nextRand(s) < 0.14) {
    const forwardPref = pressure < 1.7 || nextRand(s) < 0.55;
    const err =
      tuning.aiPassError + (pressure < 1.6 ? 0.025 : 0) + Math.min(0.035, dGoal * 0.0008);
    if (aiPass(s, p, forwardPref, pressure < 1.3, err)) {
      p.aiTimer = 0.6;
    }
  }
}

function presserIds(s: SimState, team: Team): number[] {
  const b = s.ball;
  return s.players
    .filter((p) => p.team === team && p.role !== 'GK')
    .sort((a, c) => Math.hypot(a.x - b.x, a.y - b.y) - Math.hypot(c.x - b.x, c.y - b.y))
    .map((p) => p.id);
}

function defenderPressCount(s: SimState, team: Team): number {
  const bf = framePos(team, s.ball.x, s.ball.y);
  if (team === 0) {
    if (s.tactic === 0) return 2;
    if (s.tactic === 2) return 1;
    return bf.x < 14 ? 2 : 1;
  }
  // ИИ соперника: сложность меняет интенсивность прессинга.
  if (s.difficulty === 'easy') return bf.x >= 28 ? 1 : 0;
  if (s.difficulty === 'hard') return bf.x < 32 ? 2 : 1;
  return bf.x < 14 ? 2 : 1;
}

function defenseLineShift(s: SimState, team: Team): number {
  if (team === 0) {
    if (s.tactic === 0) return 3;
    if (s.tactic === 2) return -3;
  }
  return 0;
}

function gkMove(s: SimState, p: Player): MoveIntent {
  const b = s.ball;
  const ownX = p.team === 0 ? 0 : FIELD_W;
  const inward = p.team === 0 ? 1 : -1;
  let targetX = ownX + inward * 0.95;
  let targetY = PITCH_CY + clamp((b.y - PITCH_CY) * 0.42, -GOAL_HALF + 0.4, GOAL_HALF - 0.4);
  const dBallGoal = Math.abs(b.x - ownX);
  if (dBallGoal < 10) targetX = ownX + inward * (0.95 + 1.05 * (1 - dBallGoal / 10));
  const distIn = clamp(Math.abs(targetX - ownX), 0.85, 2.2);
  targetX = ownX + inward * distIn;

  let urgent = false;
  const dirToGoal = -inward;
  const approaching =
    b.owner === null &&
    b.vx * dirToGoal > 2.5 &&
    Math.hypot(b.vx, b.vy) > 4 &&
    Math.abs(b.x - ownX) < 34;
  if (approaching) {
    if (!p.gkApproaching) {
      p.gkApproaching = true;
      p.gkAttempted = false;
      const tr = DIFFICULTY_TUNING[s.difficulty];
      let react = 0.1 + Math.min(0.05, Math.hypot(b.vx, b.vy) * 0.002);
      react =
        p.team === 0
          ? Math.max(0.04, react - tr.homeGkReactBonus)
          : Math.max(0.04, react + tr.awayGkReactPenalty);
      p.gkReactTimer = react;
    }
    if (p.gkReactTimer <= 0) {
      const planeX = ownX + inward * 0.55;
      const tHit = (planeX - b.x) / b.vx;
      if (tHit > -0.05 && tHit < 1.5) {
        const yHit = b.y + b.vy * tHit;
        if (Math.abs(yHit - PITCH_CY) < GOAL_HALF + 3.5) {
          targetY = clamp(yHit, PITCH_CY - GOAL_HALF - 0.6, PITCH_CY + GOAL_HALF + 0.6);
          if (tHit < 0.8) {
            urgent = true;
            // нырок вдоль линии ворот: не тратим скорость на диагональ
            const xNear = ownX + inward * 0.85;
            const xFar = ownX + inward * 2.2;
            targetX = clamp(p.x, Math.min(xNear, xFar), Math.max(xNear, xFar));
            p.diveTimer = Math.max(p.diveTimer, 0.16);
            p.diveDirY = Math.sign(targetY - p.y);
          } else {
            targetX = ownX + inward * 0.7;
          }
        }
      }
    }
  } else {
    p.gkApproaching = false;
    p.gkAttempted = false;
    p.gkReactTimer = 0;
  }
  const tr = DIFFICULTY_TUNING[s.difficulty];
  const diveSpeed = p.team === 0 ? tr.homeGkDive : tr.awayGkDive;
  return moveToward(p, targetX, targetY, false, urgent ? diveSpeed : undefined);
}

function computeAIMove(s: SimState, p: Player): MoveIntent {
  const b = s.ball;
  const team = p.team;

  if (s.training && p.team === 1 && p.role !== 'GK') {
    if (!s.trainingDefenseActive) return ZERO_INTENT;
    // Соперник в тренировке обороны ведёт мяч и петляет, пока его не отберут.
    const pf = framePos(1, p.x, p.y);
    const lvl = Math.max(0, Math.min(3, s.trainingDefenseLevel));
    const dirX = pf.x > FIELD_W - 12 ? -1 : 1;
    const tx = clamp(pf.x + dirX * (8 + lvl * 0.7), 12, FIELD_W - 9);
    const ty = clamp(
      PITCH_CY + Math.sin(s.elapsed * (1.15 + lvl * 0.22) + p.id) * (7.5 + lvl * 1.4),
      6,
      FIELD_H - 6,
    );
    const w = worldPos(1, tx, ty);
    const speedOverride = 4.8 + lvl * 0.85;
    if (s.trainingDefenseCountdown > 0) return ZERO_INTENT;
    if (b.owner === p.id || b.owner === null) return moveToward(p, w.x, w.y, false, speedOverride);
    return ZERO_INTENT;
  }

  if (s.restart) {
    if (s.restart.taker === p.id) {
      const ad = attackDir(team);
      const bx = s.restart.x - ad * 0.85;
      const by = s.restart.y;
      const d = Math.hypot(bx - p.x, by - p.y);
      if (d < 0.12) return ZERO_INTENT;
      return makeIntent((bx - p.x) / d, (by - p.y) / d, d > 2.2);
    }
    const r = s.restart;
    if (
      (r.type === 'freekick' || r.type === 'corner') &&
      p.team === r.team &&
      p.role !== 'GK' &&
      s.attackPushTimer > 0
    ) {
      let tx: number;
      let ty: number;
      if (p.role === 'FWD') {
        tx = clamp(FIELD_W - 8.5 + (p.slot === 5 ? -2.5 : 0), 30, FIELD_W - 6.5);
        ty = clamp(PITCH_CY + (p.slot === 5 ? -3.4 : 2.8), 7, FIELD_H - 7);
      } else if (p.role === 'MID') {
        tx = clamp(FIELD_W - 19 + (p.slot === 3 ? -2 : 2), 20, FIELD_W - 13);
        ty = clamp(PITCH_CY + (p.slot === 3 ? -5.5 : 5.5), 7, FIELD_H - 7);
      } else {
        tx = clamp(FIELD_W - 32, 10, 28);
        ty = clamp(PITCH_CY + (p.slot === 1 ? -5 : 5), 8, FIELD_H - 8);
      }
      const w = worldPos(p.team, tx, ty);
      return moveToward(p, w.x, w.y, true);
    }
    return ZERO_INTENT;
  }

  if (p.role === 'GK') return gkMove(s, p);

  if (s.passTarget === p.id && s.passTimer > 0 && b.owner === null) {
    const distToBall = Math.hypot(b.x - p.x, b.y - p.y);
    const lead = b.kickType === 'pass' ? clamp(distToBall / 20, 0.15, 0.55) : 0.22;
    const tx = clamp(b.x + b.vx * lead, 0.5, FIELD_W - 0.5);
    const ty = clamp(b.y + b.vy * lead, 0.5, FIELD_H - 0.5);
    return moveToward(p, tx, ty, true, 6.4);
  }

  const owner = b.owner !== null ? s.players[b.owner] : null;
  const bf = framePos(team, b.x, b.y);
  const sSlot = FORMATIONS[s.scheme][p.slot];

  // Забегание по O работает и во время полёта паса (мяч без владельца).
  const teamHasBall =
    (owner !== null && owner.team === team) ||
    (owner === null && s.passTimer > 0 && s.ball.lastTouchTeam === team);
  if (p.crossRunTimer > 0 && teamHasBall) {
    return moveToward(p, p.crossRunX, p.crossRunY, true, undefined, 0.35);
  }
  if (p.runTimer > 0 && teamHasBall) {
    const pf = framePos(team, p.x, p.y);
    const tx = clamp(bf.x + 15, 26, FIELD_W - 6);
    const ty = clamp(
      pf.y + (pf.y < PITCH_CY ? -2.5 : 2.5) + (bf.y - PITCH_CY) * 0.15,
      6,
      FIELD_H - 6,
    );
    const w = worldPos(team, tx, ty);
    return moveToward(p, w.x, w.y, true);
  }
  // Пасовавший уходит в ширину, даже пока мяч летит к партнёру (owner === null).
  if (p.passSupportTimer > 0 && p.id !== b.owner) {
    const pf = framePos(team, p.x, p.y);
    const side = pf.y >= bf.y ? 1 : -1;
    const tx = clamp(pf.x + (bf.x < pf.x ? 3 : -3), 10, FIELD_W - 12);
    const ty = clamp(bf.y + side * 10.5, 6, FIELD_H - 6);
    const w = worldPos(team, tx, ty);
    return moveToward(p, w.x, w.y, true);
  }

  if (owner && owner.team === team) {
    if (owner.id === p.id) {
      let tx = FIELD_W - 7.5;
      let ty = PITCH_CY + clamp((sSlot.y - PITCH_CY) * 0.75, -6, 6);
      const pf = framePos(team, p.x, p.y);
      for (const o of s.players) {
        if (o.team === team) continue;
        const of = framePos(team, o.x, o.y);
        const dx = pf.x - of.x;
        const dy = pf.y - of.y;
        const d = Math.hypot(dx, dy);
        if (d < 4.2 && d > 0.01) {
          const w = (4.2 - d) * 1.1;
          tx += (dx / d) * w;
          ty += (dy / d) * w;
        }
      }
      if (pf.y < 4) ty = Math.max(ty, 10);
      else if (pf.y > FIELD_H - 4) ty = Math.min(ty, FIELD_H - 10);
      tx = clamp(tx, 8, FIELD_W - 4);
      ty = clamp(ty, 3, FIELD_H - 3);
      const w = worldPos(team, tx, ty);
      const sprint = p.stamina > 30;
      return moveToward(p, w.x, w.y, sprint, undefined, 0.1);
    }
    // Забегание по кнопке O: рывок в свободную зону впереди мяча.
    if (p.runTimer > 0) {
      const pf = framePos(team, p.x, p.y);
      const tx = clamp(bf.x + 15, 26, FIELD_W - 6);
      const ty = clamp(pf.y + (pf.y < PITCH_CY ? -2.5 : 2.5) + (bf.y - PITCH_CY) * 0.15, 6, FIELD_H - 6);
      const w = worldPos(team, tx, ty);
      return moveToward(p, w.x, w.y, true);
    }
    // После паса пасовавший уходит в ширину и открывается под обратный пас.
    if (p.passSupportTimer > 0) {
      const pf = framePos(team, p.x, p.y);
      const side = pf.y >= bf.y ? 1 : -1;
      const tx = clamp(pf.x + (bf.x < pf.x ? 3 : -3), 10, FIELD_W - 12);
      const ty = clamp(bf.y + side * 10.5, 6, FIELD_H - 6);
      const w = worldPos(team, tx, ty);
      return moveToward(p, w.x, w.y, true);
    }
    // Атака без мяча: партнёры постоянно открываются и предлагают варианты,
    // даже если владелец мяча стоит. Один поддерживает сбоку/сзади (стенка),
    // второй впереди на противоположной стороне, нападающие бегут в свободные зоны.
    let tx: number;
    let ty: number;
    const ballSideY = (bf.y - PITCH_CY) * 0.25;
    const tm = s.elapsed;
    const baseDy = sSlot.y - PITCH_CY;
    const laneSign = baseDy < 0 ? -1 : 1;
    if (p.role === 'FWD') {
      if (Math.abs(baseDy) < 4) {
        // центральный нападающий
        tx = clamp(bf.x + 12 + Math.cos(tm * 0.75 + p.id) * 1.6, 30, FIELD_W - 6.5);
        ty = clamp(PITCH_CY + Math.sin(tm * 0.8 + p.id * 1.1) * 3.4 + ballSideY, 8, FIELD_H - 8);
      } else {
        // фланговый нападающий — держит свою бровку/полуфланг
        tx = clamp(bf.x + 8 + Math.sin(tm * 0.65 + p.id) * 1.3, 26, FIELD_W - 9);
        ty = clamp(
          PITCH_CY + laneSign * 9.5 + Math.sin(tm * 0.7 + p.id) * 2.4 + ballSideY * 0.5,
          5.5,
          FIELD_H - 5.5,
        );
      }
    } else if (p.role === 'MID') {
      if (Math.abs(baseDy) < 3.5) {
        // центральный полузащитник — связующий
        tx = clamp(bf.x + 1 + Math.sin(tm * 0.6 + p.id) * 1.2, 16, FIELD_W - 18);
        ty = clamp(PITCH_CY + Math.sin(tm * 0.75 + p.id) * 3.2 + (bf.y - PITCH_CY) * 0.2, 9, FIELD_H - 9);
      } else if (laneSign < 0) {
        // левый/верхний полузащитник — поддержка сзади-сбоку (для стенки)
        tx = clamp(bf.x - 5 + Math.sin(tm * 0.7 + p.id) * 1.1, 10, 36);
        ty = clamp(PITCH_CY - 8.5 + Math.sin(tm * 0.85 + p.id) * 1.5 + (bf.y - PITCH_CY) * 0.15, 6, FIELD_H - 6);
      } else {
        // правый/нижний полузащитник — впереди, открывается под пас
        tx = clamp(bf.x + 3 + Math.sin(tm * 0.6 + p.id) * 1.4, 16, FIELD_W - 16);
        ty = clamp(PITCH_CY + 8.5 + Math.sin(tm * 0.8 + p.id) * 1.8 + (bf.y - PITCH_CY) * 0.15, 6, FIELD_H - 6);
      }
    } else {
      tx = clamp(bf.x - 17 + Math.sin(tm * 0.45 + p.id) * 0.8, 7, 27);
      ty = clamp(PITCH_CY + baseDy * 0.8 + ballSideY * 0.8, 4.5, FIELD_H - 4.5);
    }

    if (s.attackPushTimer > 0) {
      if (p.role === 'FWD') tx = clamp(Math.max(tx, FIELD_W - 8.5), 30, FIELD_W - 6.5);
      else if (p.role === 'MID') tx = clamp(Math.max(tx, FIELD_W - 18), 18, FIELD_W - 12);
      else tx = clamp(Math.max(tx, 26), 12, 32);
    }
    // мягкое расталкивание от партнёров, чтобы не сбивались в кучу у мяча
    for (const m of s.players) {
      if (m.id === p.id || m.team !== team) continue;
      const mf = framePos(team, m.x, m.y);
      const dx = tx - mf.x;
      const dy = ty - mf.y;
      const d = Math.hypot(dx, dy);
      const minGap = m.role === 'GK' ? 7 : 4.2;
      if (d < minGap && d > 0.01) {
        const push = (minGap - d) * 0.55;
        tx += (dx / d) * push;
        ty += (dy / d) * push;
      }
    }
    // не встаём вплотную к мячу (если мяч у партнёра/у человека)
    const dToBall = Math.hypot(tx - bf.x, ty - bf.y);
    if (dToBall < 4.0 && dToBall > 0.01) {
      const k = (4.0 - dToBall) / dToBall;
      tx += (tx - bf.x) * k * 0.6;
      ty += (ty - bf.y) * k * 0.6;
    } else if (dToBall <= 0.01) {
      ty += 5;
    }

    const w = worldPos(team, clamp(tx, 3, FIELD_W - 3), clamp(ty, 3, FIELD_H - 3));
    const d = Math.hypot(w.x - p.x, w.y - p.y);
    return moveToward(p, w.x, w.y, d > 6 && p.stamina > 40);
  }

  // Мяч не у нашей команды (или свободный)
  const keeperHolding =
    !!owner && owner.role === 'GK' && owner.team !== team;
  const press = presserIds(s, team);
  const rank = press.indexOf(p.id);
  const pressCount = defenderPressCount(s, team);

  if (!owner && !keeperHolding && pressCount > 0) {
    const chaseLimit =
      pressCount > 1 && rank === 1 && Math.hypot(p.x - b.x, p.y - b.y) < 16;
    if (rank === 0 || chaseLimit) {
      const tx = clamp(b.x + b.vx * 0.2, 0.5, FIELD_W - 0.5);
      const ty = clamp(b.y + b.vy * 0.2, 0.5, FIELD_H - 0.5);
      return moveToward(p, tx, ty, p.stamina > 20);
    }
  }

  if (
    !keeperHolding &&
    owner &&
    owner.team !== team &&
    rank >= 0 &&
    rank < pressCount
  ) {
    const tx = clamp(b.x + b.vx * 0.16, 0.5, FIELD_W - 0.5);
    const ty = clamp(b.y + b.vy * 0.16, 0.5, FIELD_H - 0.5);
    return moveToward(p, tx, ty, p.stamina > 25);
  }

  // Оборонительная формация / зонная опека
  const shift = defenseLineShift(s, team);
  const dSlot = FORMATIONS[s.scheme][p.slot];
  let tx: number;
  let ty: number;
  const ownHalf = bf.x < 30;
  if (p.role === 'FWD') {
    tx = clamp(bf.x + (ownHalf ? 8 : 4) + shift * 0.2, 20, 36);
    ty = clamp(PITCH_CY + (dSlot.y - PITCH_CY) * 0.7 + (bf.y - PITCH_CY) * 0.35, 5, FIELD_H - 5);
  } else if (p.role === 'MID') {
    tx = clamp(bf.x - 8 + shift, 12, 34);
    ty = clamp(PITCH_CY + (dSlot.y - PITCH_CY) * 0.66 + (bf.y - PITCH_CY) * 0.5, 5, FIELD_H - 5);
  } else {
    tx = clamp(bf.x - 15 + shift, 7, 24);
    ty = clamp(PITCH_CY + (dSlot.y - PITCH_CY) * 0.6 + (bf.y - PITCH_CY) * 0.55, 5, FIELD_H - 5);
  }
  // Компактная опека: защитники и полузащитники держат ближайшего соперника со стороны своих ворот.
  if (p.role !== 'FWD') {
    let mark: Player | null = null;
    let bestM = 8.0;
    for (const o of s.players) {
      if (o.team === team || o.role === 'GK') continue;
      const of = framePos(team, o.x, o.y);
      const d = Math.hypot(of.x - tx, of.y - ty);
      if (d < bestM) {
        bestM = d;
        mark = o;
      }
    }
    if (mark) {
      const mf = framePos(team, mark.x, mark.y);
      tx = tx * 0.5 + (mf.x - 2.2) * 0.5;
      ty = ty * 0.5 + mf.y * 0.5;
    }
  }
  const w = worldPos(team, clamp(tx, 3, FIELD_W - 3), clamp(ty, 3, FIELD_H - 3));
  const d = Math.hypot(w.x - p.x, w.y - p.y);
  return moveToward(p, w.x, w.y, d > 9 && p.stamina > 55);
}

function maybeAISlide(s: SimState, p: Player): void {
  if (!canSlide(p)) return;
  const b = s.ball;
  const owner = b.owner !== null ? s.players[b.owner] : null;
  if (!owner || owner.team === p.team) return;
  if (owner.role === 'GK') return;
  const d = Math.hypot(p.x - b.x, p.y - b.y);
  if (d < 1.2 || d > 3.0) return;
  const pf = framePos(p.team, p.x, p.y);
  if (pf.x < 12) return;
  const press = presserIds(s, p.team);
  const rank = press.indexOf(p.id);
  if (rank < 0 || rank >= defenderPressCount(s, p.team)) return;
  const tuning = DIFFICULTY_TUNING[s.difficulty];
  const slideChance = p.team === 1 ? tuning.aiSlideChance : 0.014;
  if (nextRand(s) < slideChance) {
    const px = b.x + b.vx * 0.12;
    const py = b.y + b.vy * 0.12;
    triggerSlide(s, p, px - p.x, py - p.y);
  }
}

// ---------------------------------------------------------------------------
// Физика игроков
// ---------------------------------------------------------------------------

function clampPlayerToField(p: Player): void {
  const minX = PLAYER_RADIUS;
  const maxX = FIELD_W - PLAYER_RADIUS;
  const minY = PLAYER_RADIUS;
  const maxY = FIELD_H - PLAYER_RADIUS;
  if (p.x < minX) {
    p.x = minX;
    if (p.vx < 0) p.vx = 0;
  } else if (p.x > maxX) {
    p.x = maxX;
    if (p.vx > 0) p.vx = 0;
  }
  if (p.y < minY) {
    p.y = minY;
    if (p.vy < 0) p.vy = 0;
  } else if (p.y > maxY) {
    p.y = maxY;
    if (p.vy > 0) p.vy = 0;
  }
}

function integratePlayer(s: SimState, p: Player, it: MoveIntent, dt: number): void {
  // «Манекены» тренировки, убранные за поле, не двигаются и не прижимаются к бровке.
  if (s.training && p.team === 1 && p.role !== 'GK' && p.x > FIELD_W + 1) return;

  if (p.slideTimer > 0) {
    let sp = Math.hypot(p.vx, p.vy);
    const dec = 11.5 * dt;
    if (sp <= dec || sp < 0.01) {
      p.vx = 0;
      p.vy = 0;
    } else {
      const k = (sp - dec) / sp;
      p.vx *= k;
      p.vy *= k;
      sp = sp - dec;
    }
    if (sp > 0.5) {
      p.dirX = p.vx / sp;
      p.dirY = p.vy / sp;
    }
    p.sprinting = false;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    clampPlayerToField(p);
    return;
  }

  if (p.stumbleTimer > 0 || p.recoverTimer > 0) {
    const sp = Math.hypot(p.vx, p.vy);
    const dec = 22 * dt;
    if (sp <= dec) {
      p.vx = 0;
      p.vy = 0;
    } else {
      const k = (sp - dec) / sp;
      p.vx *= k;
      p.vy *= k;
    }
    p.sprinting = false;
    p.stamina = Math.min(100, p.stamina + 4 * dt);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    clampPlayerToField(p);
    return;
  }

  const len = Math.hypot(it.x, it.y);
  if (len > 0.02) {
    const mag = Math.min(1, len);
    const ux = it.x / len;
    const uy = it.y / len;
    const base = ROLE_SPEED[p.role];
    const staminaFactor = 0.72 + 0.28 * (p.stamina / 100);
    let maxSpeed = it.speedOverride ?? base * staminaFactor;
    // Скорость ИИ соперника зависит от сложности (v0.1).
    if (p.team === 1 && it.speedOverride === undefined) {
      maxSpeed *= DIFFICULTY_TUNING[s.difficulty].aiSpeed;
    }
    const fx = s.effects && p.team === 0 && p.id === s.active ? s.effects : null;
    if (fx) maxSpeed *= fx.speedMult;
    const canSprint = it.sprint && p.stamina > 1.5 && it.speedOverride === undefined;
    p.sprinting = canSprint && mag > 0.25;
    if (p.sprinting) maxSpeed *= SPRINT_MULT;
    const tvx = ux * maxSpeed * mag;
    const tvy = uy * maxSpeed * mag;
    const accel =
      (it.speedOverride !== undefined ? 140 : p.sprinting ? 26 : 21) * dt;
    const dvx = tvx - p.vx;
    const dvy = tvy - p.vy;
    const dv = Math.hypot(dvx, dvy);
    if (dv <= accel) {
      p.vx = tvx;
      p.vy = tvy;
    } else {
      p.vx += (dvx / dv) * accel;
      p.vy += (dvy / dv) * accel;
    }
    p.dirX = ux;
    p.dirY = uy;
    const speed = Math.hypot(p.vx, p.vy);
    if (p.sprinting) p.stamina = Math.max(0, p.stamina - 12.5 * dt * (fx?.staminaDrainMult ?? 1));
    else if (speed > maxSpeed * 0.55) p.stamina = Math.max(0, p.stamina - 0.45 * dt * (fx?.staminaDrainMult ?? 1));
    else p.stamina = Math.min(100, p.stamina + (speed < 1.2 ? 14 : 7) * dt * (fx?.staminaRecoveryMult ?? 1));
  } else {
    p.sprinting = false;
    const sp = Math.hypot(p.vx, p.vy);
    const dec = 20 * dt;
    if (sp <= dec) {
      p.vx = 0;
      p.vy = 0;
    } else {
      const k = (sp - dec) / sp;
      p.vx *= k;
      p.vy *= k;
    }
    const fxIdle = s.effects && p.team === 0 && p.id === s.active ? s.effects : null;
    p.stamina = Math.min(100, p.stamina + (sp < 1.2 ? 15 : 7) * dt * (fxIdle?.staminaRecoveryMult ?? 1));
  }
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  clampPlayerToField(p);
}

interface FoulInfo {
  kind: FoulKind;
  offender: number;
  victim: number;
  x: number;
  y: number;
}

function resolveCollisions(s: SimState): FoulInfo | null {
  const ps = s.players;
  const b = s.ball;
  const minD = PLAYER_RADIUS * 2;
  let foul: FoulInfo | null = null;
  for (let i = 0; i < ps.length; i++) {
    for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i];
      const c = ps[j];
      let dx = c.x - a.x;
      let dy = c.y - a.y;
      let d = Math.hypot(dx, dy);
      if (d >= minD) continue;
      if (d < 0.0001) {
        dx = 1;
        dy = 0;
        d = 1;
      }
      const nx = dx / d;
      const ny = dy / d;
      const aSpeedBefore = Math.hypot(a.vx, a.vy);
      const cSpeedBefore = Math.hypot(c.vx, c.vy);
      const aSprintingBefore = a.sprinting;
      const cSprintingBefore = c.sprinting;
      const overlap = minD - d;
      a.x -= nx * overlap * 0.5;
      a.y -= ny * overlap * 0.5;
      c.x += nx * overlap * 0.5;
      c.y += ny * overlap * 0.5;
      clampPlayerToField(a);
      clampPlayerToField(c);

      const rvx = c.vx - a.vx;
      const rvy = c.vy - a.vy;
      const vn = rvx * nx + rvy * ny;
      const closing = vn < 0 ? -vn : 0;
      if (vn < 0) {
        const imp = -vn * 0.55;
        a.vx -= nx * imp;
        a.vy -= ny * imp;
        c.vx += nx * imp;
        c.vy += ny * imp;
      }

      if (a.team !== c.team) {
        const aSp = Math.hypot(a.vx, a.vy);
        const cSp = Math.hypot(c.vx, c.vy);
        const aGkHolding = a.role === 'GK' && b.owner === a.id;
        const cGkHolding = c.role === 'GK' && b.owner === c.id;
        if (
          a.slideTimer > 0 &&
          !a.slideHit &&
          aSp > 3 &&
          c.slideTimer <= 0 &&
          !cGkHolding
        ) {
          const cleanTackle = a.slideWon;
          c.stumbleTimer = Math.max(c.stumbleTimer, 0.34);
          c.vx += nx * 2.5;
          c.vy += ny * 2.5;
          a.slideHit = true;
          if (!cleanTackle && !foul && !s.training) {
            foul = { kind: 'slide', offender: a.id, victim: c.id, x: c.x, y: c.y };
          }
        }
        if (
          c.slideTimer > 0 &&
          !c.slideHit &&
          cSp > 3 &&
          a.slideTimer <= 0 &&
          !aGkHolding
        ) {
          const cleanTackle = c.slideWon;
          a.stumbleTimer = Math.max(a.stumbleTimer, 0.34);
          a.vx -= nx * 2.5;
          a.vy -= ny * 2.5;
          c.slideHit = true;
          if (!cleanTackle && !foul && !s.training) {
            foul = { kind: 'slide', offender: c.id, victim: a.id, x: a.x, y: a.y };
          }
        }

        // Фол при силовом столкновении (спринт в соперника без игры в мяч).
        if (!foul && !s.training && a.role !== 'GK' && c.role !== 'GK' && closing > 3.0) {
          // Фол только за силовой наскок на владеющего мячом (не за обычные стыки).
          if (
            aSprintingBefore &&
            !cSprintingBefore &&
            c.slideTimer <= 0 &&
            aSpeedBefore > 6.4 &&
            b.owner === c.id
          ) {
            foul = { kind: 'collision', offender: a.id, victim: c.id, x: c.x, y: c.y };
          } else if (
            cSprintingBefore &&
            !aSprintingBefore &&
            a.slideTimer <= 0 &&
            cSpeedBefore > 6.4 &&
            b.owner === a.id
          ) {
            foul = { kind: 'collision', offender: c.id, victim: a.id, x: a.x, y: a.y };
          }
        }

        const aHolding = a.role === 'GK' && b.owner === a.id;
        const cHolding = c.role === 'GK' && b.owner === c.id;
        const canBodySteal = !(s.training && s.trainingDefenseActive);
        if (canBodySteal && !aHolding && b.owner === a.id && b.ownerTime > 0.35) {
          b.owner = null;
          b.ownerTime = 0;
          b.kickType = null;
          b.handChecked = false;
          b.vx = c.vx * 0.6 + nx * 1.8;
          b.vy = c.vy * 0.6 + ny * 1.8;
          s.passTarget = null;
          s.passTimer = 0;
          a.kickCooldown = Math.max(a.kickCooldown, 0.25);
        } else if (canBodySteal && !cHolding && b.owner === c.id && b.ownerTime > 0.35) {
          b.owner = null;
          b.ownerTime = 0;
          b.kickType = null;
          b.handChecked = false;
          b.vx = a.vx * 0.6 - nx * 1.8;
          b.vy = a.vy * 0.6 - ny * 1.8;
          s.passTarget = null;
          s.passTimer = 0;
          c.kickCooldown = Math.max(c.kickCooldown, 0.25);
        }
      }
    }
  }
  return foul;
}

function processSlideTackles(s: SimState): void {
  if (s.restart) return;
  const b = s.ball;
  if (b.owner !== null) {
    const holder = s.players[b.owner];
    // Вратарь с мячом в руках защищён от подкатов.
    if (holder.role === 'GK') return;
  }
  for (const p of s.players) {
    if (p.slideTimer <= 0 || p.slideWon) continue;
    const ownerTeam = b.owner !== null ? s.players[b.owner].team : null;
    if (ownerTeam === p.team && b.owner !== null && b.owner !== p.id) continue;
    const d = Math.hypot(p.x - b.x, p.y - b.y);
    if (d >= PLAYER_RADIUS + BALL_RADIUS + 0.65) continue;
    const oldOwner = b.owner !== null ? s.players[b.owner] : null;
    p.slideWon = true;
    const sp = Math.hypot(p.vx, p.vy);
    const dx = sp > 0.5 ? p.vx / sp : p.slideDirX;
    const dy = sp > 0.5 ? p.vy / sp : p.slideDirY;
    const power = 6.2 + nextRand(s) * 2.0;
    b.vx = dx * power;
    b.vy = dy * power;
    b.spin = (nextRand(s) * 2 - 1) * 0.12;
    b.owner = null;
    b.ownerTime = 0;
    b.kickType = null;
    b.handChecked = false;
    b.lastTouchTeam = p.team;
    b.lastTouchPlayer = p.id;
    p.kickCooldown = Math.max(p.kickCooldown, 0.32);
    s.passTarget = null;
    s.passTimer = 0;
    s.events.push({ type: 'tackle', team: p.team, player: p.id, won: true, kind: 'slide' });
    if (oldOwner && oldOwner.team !== p.team && oldOwner.role !== 'GK') {
      oldOwner.stumbleTimer = Math.max(oldOwner.stumbleTimer, 0.3);
      oldOwner.vx += dx * 1.5;
      oldOwner.vy += dy * 1.5;
    }
  }
}

// ---------------------------------------------------------------------------
// Владение мячом, вратари, физика мяча
// ---------------------------------------------------------------------------

function updateBallControl(s: SimState, dt: number): void {
  const b = s.ball;
  b.ownerTime += dt;
  if (b.owner !== null) {
    const o = s.players[b.owner];
    if (o.role === 'GK') return;
    const d = Math.hypot(o.x - b.x, o.y - b.y);
    if (o.slideTimer > 0 || o.stumbleTimer > 0 || d > 2.0) {
      b.owner = null;
      b.ownerTime = 0;
    }
  }
  if (b.owner !== null) return;

  const bSpeed = Math.hypot(b.vx, b.vy);
  let best: Player | null = null;
  let bestScore = Infinity;
  for (const p of s.players) {
    if (p.role === 'GK' || b.overWallTimer > 0) continue;
    if (
      p.kickCooldown > 0 ||
      p.stumbleTimer > 0 ||
      p.slideTimer > 0 ||
      p.recoverTimer > 0.15
    ) {
      continue;
    }
    const isTarget = s.passTarget === p.id && s.passTimer > 0;
    let radius = isTarget ? 1.65 : 1.25;
    if (bSpeed > 17 && !isTarget) radius = 0.95;
    const d = Math.hypot(p.x - b.x, p.y - b.y);
    if (d >= radius) continue;
    const score = d - (isTarget ? 0.5 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = p;
    }
  }
  if (!best) return;

  // На тренировке «манекены»-соперники не забирают мяч, а отбивают его.
  if (s.training && !s.trainingDefenseActive && best.team === 1 && best.role !== 'GK') {
    const bSpeedNow = Math.hypot(b.vx, b.vy);
    b.vx = -b.vx * 0.35 + (nextRand(s) * 2 - 1) * 3.5;
    b.vy = -b.vy * 0.35 + (nextRand(s) * 2 - 1) * 3.5;
    if (bSpeedNow < 1) b.vy += 3;
    b.kickType = null;
    b.handChecked = false;
    best.kickCooldown = Math.max(best.kickCooldown, 0.25);
    return;
  }

  b.owner = best.id;
  best.runTimer = 0;
  b.ownerTime = 0;
  b.kickType = null;
  b.handChecked = false;
  b.lastTouchTeam = best.team;
  b.lastTouchPlayer = best.id;
  s.passTarget = null;
  s.passTimer = 0;
}

function aiTakeRestart(s: SimState): void {
  const r = s.restart;
  if (!r) return;
  const p = s.players[r.taker];
  const b = s.ball;
  if (Math.hypot(p.x - b.x, p.y - b.y) > 1.55) return;
  s.restart = null;
  const ad = attackDir(p.team);
  let ok = false;

  if (r.type === 'corner' || r.type === 'freekick') {
    const goalX = p.team === 0 ? FIELD_W : 0;
    const dGoal = Math.hypot(goalX - p.x, PITCH_CY - p.y);
    let best: Player | null = null;
    let bestFx = -Infinity;
    for (const m of s.players) {
      if (m.team !== p.team || m.role === 'GK' || m.id === p.id) continue;
      const fx = framePos(p.team, m.x, m.y).x;
      if (fx > bestFx) {
        bestFx = fx;
        best = m;
      }
    }
    if (r.type === 'corner' || dGoal >= 26) {
      // Навес/прострел в штрафную на дальнюю штангу
      if (best) {
        const sideY =
          r.type === 'corner' ? (b.y < PITCH_CY ? 1 : -1) : nextRand(s) < 0.5 ? -1 : 1;
        const tx = clamp(
          goalX - ad * 6.0 + (nextRand(s) * 2 - 1) * 1.2,
          1.5,
          FIELD_W - 1.5,
        );
        const ty = clamp(
          PITCH_CY + sideY * (GOAL_HALF - 0.8) + (nextRand(s) * 2 - 1) * 0.9,
          1.5,
          FIELD_H - 1.5,
        );
        doPass(
          s,
          p,
          best,
          tx,
          ty,
          r.type === 'corner' ? 0.09 : 0.075,
          r.type === 'corner' ? 15.5 : 14.0,
          false,
        );
        s.ball.overWallTimer = 0.45;
        ok = true;
      }
    } else {
      // Прямой удар со штрафного в угол ворот
      const side = nextRand(s) < 0.5 ? -1 : 1;
      const targetY = PITCH_CY + side * (GOAL_HALF - 1.0);
      const charge = clamp(0.55 + dGoal / 38, 0.55, 0.92);
      performShot(s, p, charge, goalX - b.x, targetY - b.y);
      ok = true;
    }
  } else if (r.type === 'kickoff') {
    ok = aiPass(s, p, false, true, 0.045);
  } else if (r.type === 'goalkick') {
    ok = aiPass(s, p, true, true, 0.05) || aiPass(s, p, false, true, 0.05);
  } else {
    ok = aiPass(s, p, false, true, 0.055);
  }

  if (!ok) {
    kickBall(s, p, ad, 0, 11, 0, 'clear');
    s.events.push({
      type: 'pass',
      team: p.team,
      player: p.id,
      target: null,
      through: false,
    });
  }
}

function aiActions(s: SimState): void {
  const b = s.ball;
  const tuning = DIFFICULTY_TUNING[s.difficulty];
  for (const p of s.players) {
    if (p.id === s.active || p.role === 'GK') continue;
    const controlDelay = p.team === 1 ? tuning.aiControlDelay : 0.34;
    if (
      b.owner === p.id &&
      b.ownerTime > controlDelay &&
      p.kickCooldown <= 0 &&
      p.slideTimer <= 0 &&
      p.stumbleTimer <= 0
    ) {
      if (p.aiTimer <= 0) {
        p.aiTimer =
          p.team === 1
            ? tuning.aiDecisionMin + nextRand(s) * (tuning.aiDecisionMax - tuning.aiDecisionMin)
            : 0.2 + nextRand(s) * 0.18;
        aiOwnerDecision(s, p);
      }
    }
  }
}

function updateGoalkeepers(s: SimState): void {
  const b = s.ball;
  for (const team of [0, 1] as Team[]) {
    const gk = s.players[team * TEAM_SIZE];
    if (b.owner === gk.id) {
      const inward = team === 0 ? 1 : -1;
      b.x = clamp(gk.x + inward * 0.7, 0.5, FIELD_W - 0.5);
      b.y = clamp(gk.y, 1, FIELD_H - 1);
      b.vx = 0;
      b.vy = 0;
      b.spin = 0;
      if (team === 0) {
        // Вратарём нашей команды управляет игрок: сам отдаёт пас или выбивает мяч.
        continue;
      }
      if (gk.gkHoldTimer > 0) continue;
      if (gk.kickCooldown <= 0) {
        b.owner = null;
        b.ownerTime = 0;
        if (s.training) {
          // На тренировке вратарь просто выбивает мяч обратно в поле.
          const angle = (nextRand(s) * 2 - 1) * 0.35;
          kickBall(s, gk, -1, angle, 12, 0, 'clear');
          gk.kickCooldown = 0.4;
          continue;
        }
        const forwardPref = nextRand(s) < 0.6;
        const ok = aiPass(s, gk, forwardPref, true, 0.05);
        if (!ok) {
          kickBall(s, gk, attackDir(team), 0, 12, 0, 'clear');
          s.events.push({ type: 'pass', team, player: gk.id, target: null, through: false });
        }
        gk.kickCooldown = 0.4;
      }
    } else if (gk.gkHoldTimer > 0) {
      gk.gkHoldTimer = 0;
    }
  }
}

function goalkeeperSaves(s: SimState): void {
  const b = s.ball;
  if (b.owner !== null) return;
  const speed = Math.hypot(b.vx, b.vy);
  if (speed < 2.5) return;
  for (const team of [0, 1] as Team[]) {
    const gk = s.players[team * TEAM_SIZE];
    if (gk.gkHoldTimer > 0) continue;
    const ownX = team === 0 ? 0 : FIELD_W;
    const dirToGoal = team === 0 ? -1 : 1;
    if (b.vx * dirToGoal <= 2.5) {
      gk.gkAttempted = false;
      continue;
    }
    if (Math.abs(b.x - ownX) > 13) continue;
    const reach = 1.12 + (gk.diveTimer > 0 ? 0.32 : 0);
    const d = Math.hypot(gk.x - b.x, gk.y - b.y);
    if (d > reach) continue;
    if (gk.gkAttempted) continue;
    gk.gkAttempted = true;
    const power = clamp(speed / 27, 0, 1);
    const tr = DIFFICULTY_TUNING[s.difficulty];
    const saveMod = team === 0 ? tr.homeGkSaveBonus : -tr.awayGkSaveNerf;
    const chance = clamp(0.96 - 0.38 * power + saveMod, 0.25, 0.97);
    if (nextRand(s) > chance) continue;
    s.stats.saves[team]++;
    s.events.push({ type: 'save', team, player: gk.id });
    const catchable = speed < 12 || nextRand(s) < 0.32;
    s.passTarget = null;
    s.passTimer = 0;
    if (catchable) {
      b.owner = gk.id;
      b.ownerTime = 0;
      b.vx = 0;
      b.vy = 0;
      b.spin = 0;
      b.lastTouchTeam = team;
      b.lastTouchPlayer = gk.id;
      if (team === 0) {
        // Наш вратарь: мяч в руках, ввод — по кнопке игрока.
        gk.gkHoldTimer = 0;
        gk.dirX = 1;
        gk.dirY = 0;
        setActivePlayer(s, gk.id);
        s.switchCooldown = Math.max(s.switchCooldown, 0.25);
      } else {
        gk.gkHoldTimer = 1.2;
      }
    } else {
      const inward = team === 0 ? 1 : -1;
      b.vx = inward * (3.8 + nextRand(s) * 2.8);
      b.vy = (nextRand(s) < 0.5 ? -1 : 1) * (2.5 + nextRand(s) * 4.5) + (b.y - PITCH_CY) * 0.15;
      b.spin = 0;
      b.owner = null;
      b.ownerTime = 0;
      b.lastTouchTeam = team;
      b.lastTouchPlayer = gk.id;
      gk.kickCooldown = Math.max(gk.kickCooldown, 0.3);
    }
    break;
  }
}

function collidePosts(s: SimState): void {
  const b = s.ball;
  const minD = POST_RADIUS + BALL_RADIUS;
  for (const post of POSTS) {
    const dx = b.x - post.x;
    const dy = b.y - post.y;
    const d = Math.hypot(dx, dy);
    if (d >= minD || d < 0.0001) continue;
    const nx = dx / d;
    const ny = dy / d;
    b.x = post.x + nx * minD;
    b.y = post.y + ny * minD;
    const vn = b.vx * nx + b.vy * ny;
    if (vn < 0) {
      const tx = -ny;
      const ty = nx;
      const vt = b.vx * tx + b.vy * ty;
      const nv = -vn * 0.62;
      b.vx = nx * nv + tx * vt * 0.94;
      b.vy = ny * nv + ty * vt * 0.94;
      b.spin *= 0.5;
      if (-vn > 1.5) s.events.push({ type: 'post', x: b.x, y: b.y });
    }
  }
}

function moveBall(s: SimState, dt: number): void {
  const b = s.ball;
  if (b.owner !== null) {
    const o = s.players[b.owner];
    if (o.role === 'GK') return;
    const footX = o.x + o.dirX * 0.82;
    const footY = o.y + o.dirY * 0.82;
    let vx = o.vx + (footX - b.x) * 14;
    let vy = o.vy + (footY - b.y) * 14;
    const sp = Math.hypot(vx, vy);
    const maxSp = Math.hypot(o.vx, o.vy) + 4.5;
    if (sp > maxSp) {
      vx = (vx / sp) * maxSp;
      vy = (vy / sp) * maxSp;
    }
    b.vx = vx;
    b.vy = vy;
    b.x += vx * dt;
    b.y += vy * dt;
    b.spin *= Math.exp(-8 * dt);
    b.rot += (Math.hypot(vx, vy) * dt) / BALL_RADIUS;
    return;
  }

  let sp = Math.hypot(b.vx, b.vy);
  if (sp > 0.001) {
    if (Math.abs(b.spin) > 0.001) {
      const perpX = -b.vy / sp;
      const perpY = b.vx / sp;
      const curve = b.spin * sp * 0.5;
      b.vx += perpX * curve * dt;
      b.vy += perpY * curve * dt;
      b.spin *= Math.exp(-0.8 * dt);
      sp = Math.hypot(b.vx, b.vy);
    }
    const dec = BALL_FRICTION * dt;
    if (sp <= dec) {
      b.vx = 0;
      b.vy = 0;
    } else {
      const k = (sp - dec) / sp;
      b.vx *= k;
      b.vy *= k;
    }
    b.rot += (sp * dt) / BALL_RADIUS;
  } else {
    b.spin = 0;
    b.vx = 0;
    b.vy = 0;
  }
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  collidePosts(s);
}

function startRestart(
  s: SimState,
  type: RestartType,
  team: Team,
  x: number,
  y: number,
  taker: number,
): void {
  let timer: number;
  if (type === 'kickoff') timer = team === 0 ? 2.8 : 0.75;
  else timer = team === 0 ? 10.0 : 0.9;
  s.restart = {
    type,
    team,
    x,
    y,
    taker,
    timer,
  };
  const b = s.ball;
  b.x = x;
  b.y = y;
  b.vx = 0;
  b.vy = 0;
  b.spin = 0;
  b.owner = null;
  b.ownerTime = 0;
  b.kickType = null;
  b.handChecked = false;
  b.overWallTimer = 0;
  s.passTarget = null;
  s.passTimer = 0;
  s.passSwitchPending = true;
  s.oneTouch = null;
  s.oneTouchTimer = 0;
  s.shootWasDown = false;
  s.aimSpin = 0;
  s.attackPushTimer = 0;
  s.setPieceCurl = 0;
  s.charging = false;
  s.charge = 0;
  s.manualControlTimer = 0;
  s.aimX = 0;
  s.aimY = 0;
  const takerP = s.players[taker];
  takerP.slideTimer = 0;
  takerP.recoverTimer = 0;
  takerP.stumbleTimer = 0;
  takerP.vx = 0;
  takerP.vy = 0;
  takerP.dirX = attackDir(team);
  takerP.dirY = 0;
  if (team === 0) {
    s.active = taker;
    s.switchCooldown = 0.7;
  } else {
    s.active = nearestOutfieldIndex(s, 0, x, y);
    s.switchCooldown = 0.7;
  }
  if (type === 'kickin') s.events.push({ type: 'kickin', team });
  else if (type === 'goalkick') s.events.push({ type: 'goal_kick', team });
}

function scoreGoal(s: SimState, scoringTeam: Team): void {
  s.score[scoringTeam]++;
  s.phase = 'goal';
  s.phaseTimer = s.training ? 1.1 : GOAL_CELEBRATION;
  const lastPlayer = s.ball.lastTouchPlayer;
  const ownGoal = s.ball.lastTouchTeam !== null && s.ball.lastTouchTeam !== scoringTeam;
  const minute = s.training ? 0 : matchMinute(s);
  s.lastGoal = {
    team: scoringTeam,
    scorer: ownGoal ? null : lastPlayer,
    ownGoal,
    minute,
  };
  s.events.push({ type: 'goal', team: scoringTeam, scorer: ownGoal ? null : lastPlayer, minute });
  s.charging = false;
  s.charge = 0;
  s.aimX = 0;
  s.aimY = 0;
  s.aimSpin = 0;
  s.oneTouch = null;
  s.oneTouchTimer = 0;
  s.passTarget = null;
  s.passTimer = 0;
  s.restart = null;
  s.ball.owner = null;
  s.ball.ownerTime = 0;
  s.ball.kickType = null;
}

function checkBounds(s: SimState): void {
  const b = s.ball;
  const inMouth = Math.abs(b.y - PITCH_CY) < GOAL_HALF - BALL_RADIUS * 0.4;

  if (inMouth) {
    if (b.x < -BALL_RADIUS) {
      scoreGoal(s, 1);
      return;
    }
    if (b.x > FIELD_W + BALL_RADIUS) {
      scoreGoal(s, 0);
      return;
    }
    // Мяч частично на линии в створе ворот — ещё в игре, ждём полного пересечения.
    if (b.x < 0 || b.x > FIELD_W) return;
  }

  if (b.y < 0 || b.y > FIELD_H) {
    if (s.training) {
      resetTrainingPositions(s);
      s.events.push({ type: 'training_reset' });
      return;
    }
    const team: Team = b.lastTouchTeam === null ? 0 : b.lastTouchTeam === 0 ? 1 : 0;
    const x = clamp(b.x, 1.5, FIELD_W - 1.5);
    const y = b.y < 0 ? 0.25 : FIELD_H - 0.25;
    const taker = nearestOutfieldIndex(s, team, x, y);
    startRestart(s, 'kickin', team, x, y, taker);
    return;
  }

  if (b.x < 0 || b.x > FIELD_W) {
    if (s.training) {
      resetTrainingPositions(s);
      s.events.push({ type: 'training_reset' });
      return;
    }
    const defending: Team = b.x < 0 ? 0 : 1;
    const attacking: Team = defending === 0 ? 1 : 0;
    if (b.lastTouchTeam === defending) {
      // Мяч вышел за лицевую от защищающихся — угловой.
      const cx = defending === 0 ? 0.35 : FIELD_W - 0.35;
      const cy = b.y < PITCH_CY ? 0.35 : FIELD_H - 0.35;
      startSetPiece(s, 'corner', attacking, cx, cy);
    } else {
      const spotX = defending === 0 ? 5.5 : FIELD_W - 5.5;
      const spotY = b.y < PITCH_CY ? PITCH_CY - 8 : PITCH_CY + 8;
      const taker = defending * TEAM_SIZE;
      startRestart(s, 'goalkick', defending, spotX, spotY, taker);
    }
  }
}

/** Свисток: фол -> штрафной со стенкой или угловой -> расстановка. */
function startSetPiece(
  s: SimState,
  type: 'freekick' | 'corner',
  team: Team,
  x: number,
  y: number,
  wall = true,
): void {
  const b = s.ball;
  b.x = x;
  b.y = y;
  b.vx = 0;
  b.vy = 0;
  b.spin = 0;
  b.owner = null;
  b.ownerTime = 0;
  b.kickType = null;
  b.handChecked = false;
  b.overWallTimer = 0;
  s.passTarget = null;
  s.passTimer = 0;
  s.passSwitchPending = true;
  s.oneTouch = null;
  s.oneTouchTimer = 0;
  s.shootWasDown = false;
  s.charging = false;  s.charge = 0;
  s.aimX = 0;
  s.aimY = 0;
  s.aimSpin = 0;
  s.manualControlTimer = 0;
  if (s.training) s.trainingFreekickStarted = true;

  for (const p of s.players) {
    p.vx = 0;
    p.vy = 0;
    p.sprinting = false;
    p.slideTimer = 0;
    p.recoverTimer = 0;
    p.stumbleTimer = 0;
    p.kickCooldown = 0;
    p.tackleCooldown = 0;
  }

  const goalX = team === 0 ? FIELD_W : 0;
  s.attackPushTimer = 0;
  s.setPieceCurl = 0;
  s.setPieceMoveXPrev = 0;
  const oppGkForAim = s.players[(team === 0 ? 1 : 0) * TEAM_SIZE];
  s.setPieceAimY =
    PITCH_CY + (oppGkForAim.y > PITCH_CY ? -1 : 1) * (GOAL_HALF - 0.8);
  let takerIdx: number;

  if (type === 'freekick') {
    takerIdx = nearestOutfieldIndex(s, team, x, y);
    const taker = s.players[takerIdx];
    const ad = attackDir(team);
    taker.x = clamp(x - ad * 0.9, 0.7, FIELD_W - 0.7);
    taker.y = clamp(y, 0.8, FIELD_H - 0.8);
    const gdx = goalX - x;
    const gdy = PITCH_CY - y;
    const gd = Math.hypot(gdx, gdy) || 1;
    taker.dirX = gdx / gd;
    taker.dirY = gdy / gd;

    // Стенка из ИИ: 3 ближайших защитника на линии мяч -> свои ворота (для пенальти/тренировки — без стенки).
    if (!wall) {
      const defTeamOff: Team = team === 0 ? 1 : 0;
      for (const p of s.players) {
        if (p.team === defTeamOff && p.role !== 'GK' && p.x > FIELD_W + 1) continue;
      }
    } else {
    const defTeam: Team = team === 0 ? 1 : 0;
    const ownGoalX = defTeam === 0 ? 0 : FIELD_W;
    const toGoalX = ownGoalX - x;
    const toGoalY = PITCH_CY - y;
    const toGoalLen = Math.hypot(toGoalX, toGoalY) || 1;
    const nx = toGoalX / toGoalLen;
    const ny = toGoalY / toGoalLen;
    const wallDist = clamp(Math.abs(ownGoalX - x) - 1.2, 2.8, 5.5);
    const wcx = x + nx * wallDist;
    const wcy = y + ny * wallDist;
    const defs = s.players
      .filter((p) => p.team === defTeam && p.role !== 'GK')
      .sort((a, c) => Math.hypot(a.x - wcx, a.y - wcy) - Math.hypot(c.x - wcx, c.y - wcy))
      .slice(0, 3);
    const perpX = -ny;
    const perpY = nx;
    defs.forEach((p, i) => {
      const off = (i - 1) * 0.95;
      p.x = clamp(wcx + perpX * off, 0.7, FIELD_W - 0.7);
      p.y = clamp(wcy + perpY * off, 0.8, FIELD_H - 0.8);
      p.dirX = -nx;
      p.dirY = -ny;
    });
    }
  } else {
    takerIdx = nearestOutfieldIndex(s, team, x, y);
    const taker = s.players[takerIdx];
    const inX = x < PITCH_CX ? 1 : -1;
    const inY = y < PITCH_CY ? 1 : -1;
    taker.x = clamp(x + inX * 1.0, 0.7, FIELD_W - 0.7);
    taker.y = clamp(y + inY * 1.0, 0.8, FIELD_H - 0.8);
    const gdx = goalX - taker.x;
    const gdy = PITCH_CY - taker.y;
    const gd = Math.hypot(gdx, gdy) || 1;
    taker.dirX = gdx / gd;
    taker.dirY = gdy / gd;
  }

  s.restart = {
    type,
    team,
    x,
    y,
    taker: takerIdx,
    timer: team === 0 ? 12.0 : 0.95,
  };
  if (team === 0) {
    s.active = takerIdx;
    s.switchCooldown = 0.7;
  } else {
    s.active = nearestOutfieldIndex(s, 0, x, y);
    s.switchCooldown = 0.7;
  }
  enforceRestartDistance(s);

  s.phase = 'setpiece';
  s.phaseTimer = type === 'corner' ? 1.1 : 1.35;
  s.events.push({ type: 'whistle' });
  s.events.push({ type: 'setpiece', piece: type, team, x, y });
}

function commitFoul(
  s: SimState,
  kind: FoulKind,
  offenderId: number,
  victimId: number,
  x: number,
  y: number,
): void {
  if (s.training) return;
  const offender = s.players[offenderId];
  if (!offender) return;
  const fouledTeam: Team = offender.team === 0 ? 1 : 0;
  const fx = clamp(x, 1.6, FIELD_W - 1.6);
  const fy = clamp(y, 1.6, FIELD_H - 1.6);
  s.events.push({
    type: 'foul',
    team: offender.team,
    victim: victimId,
    kind,
    x: fx,
    y: fy,
  });
  startSetPiece(s, 'freekick', fouledTeam, fx, fy);
}

/** Упрощённая игра рукой: защитник ловит/останавливает быстрый удар рукой. */
function checkHandball(s: SimState): boolean {
  const b = s.ball;
  if (b.owner !== null || b.kickType !== 'shot' || b.handChecked) return false;
  if (b.overWallTimer > 0) return false;
  if (b.lastTouchTeam === null) return false;
  const speed = Math.hypot(b.vx, b.vy);
  if (speed < 12) return false;
  const reach = PLAYER_RADIUS + BALL_RADIUS + 0.3;
  for (const p of s.players) {
    if (p.role === 'GK' || p.team === b.lastTouchTeam) continue;
    if (p.kickCooldown > 0 || p.stumbleTimer > 0 || p.slideTimer > 0) continue;
    if (Math.hypot(p.x - b.x, p.y - b.y) >= reach) continue;
    b.handChecked = true;
    if (nextRand(s) < 0.24) {
      commitFoul(s, 'handball', p.id, b.lastTouchPlayer ?? p.id, b.x, b.y);
      return true;
    }
    return false;
  }
  return false;
}

function stepSetPiece(s: SimState, dt: number): void {
  s.phaseTimer -= dt;
  const r = s.restart;
  if (r) {
    const b = s.ball;
    b.x = r.x;
    b.y = r.y;
    b.vx = 0;
    b.vy = 0;
    b.owner = null;
  }
  if (s.phaseTimer > 0) return;
  s.phase = 'playing';
  if (s.restart) {
    if (s.restart.team === 0) setActivePlayer(s, s.restart.taker);
    else setActivePlayer(s, nearestOutfieldIndex(s, 0, s.restart.x, s.restart.y));
    s.switchCooldown = 0.65;
  }
}

function enforceRestartDistance(s: SimState): void {
  const r = s.restart;
  if (!r) return;
  for (const p of s.players) {
    if (p.team === r.team) continue;
    let dx = p.x - r.x;
    let dy = p.y - r.y;
    let d = Math.hypot(dx, dy);
    if (d >= 2.4) continue;
    if (d < 0.001) {
      dx = p.id % 2 === 0 ? -1 : 1;
      dy = 0.2;
      d = Math.hypot(dx, dy);
    }
    const k = 2.4 / d;
    p.x = clamp(r.x + dx * k, PLAYER_RADIUS, FIELD_W - PLAYER_RADIUS);
    p.y = clamp(r.y + dy * k, PLAYER_RADIUS, FIELD_H - PLAYER_RADIUS);
    const nx = dx / d;
    const ny = dy / d;
    const vr = p.vx * nx + p.vy * ny;
    if (vr < 0) {
      p.vx -= nx * vr;
      p.vy -= ny * vr;
    }
  }
}

// ---------------------------------------------------------------------------
// Фазы матча
// ---------------------------------------------------------------------------

function triggerHalfEnd(s: SimState): void {
  if (s.training) return;
  s.charging = false;
  s.charge = 0;
  s.restart = null;
  s.passTarget = null;
  s.passTimer = 0;
  s.ball.owner = null;
  s.ball.ownerTime = 0;
  if (s.half === 1) {
    s.phase = 'halftime';
    s.phaseTimer = HALFTIME_BREAK;
    s.ball.vx = 0;
    s.ball.vy = 0;
    s.ball.spin = 0;
    s.events.push({ type: 'half_end', half: 1 });
  } else {
    s.phase = 'ended';
    s.phaseTimer = 0;
    s.events.push({ type: 'match_end', score: [s.score[0], s.score[1]] });
  }
}

function stepKickoff(s: SimState, dt: number): void {
  s.phaseTimer -= dt;
  if (s.phaseTimer > 0) return;
  s.phase = 'playing';
  const team = s.kickoffTeam;
  const taker = s.players[kickoffTakerIndex(team)];
  s.restart = {
    type: 'kickoff',
    team,
    x: PITCH_CX,
    y: PITCH_CY,
    taker: taker.id,
    timer: team === 0 ? 2.8 : 0.75,
  };
  s.active = team === 0 ? taker.id : nearestOutfieldIndex(s, 0, PITCH_CX, PITCH_CY);
  s.switchCooldown = 0.7;
  s.events.push({ type: 'kickoff', team });
}

function stepGoalPhase(s: SimState, dt: number): void {
  s.phaseTimer -= dt;
  for (const p of s.players) {
    const sp = Math.hypot(p.vx, p.vy);
    const dec = 16 * dt;
    if (sp <= dec) {
      p.vx = 0;
      p.vy = 0;
    } else {
      const k = (sp - dec) / sp;
      p.vx *= k;
      p.vy *= k;
    }
    if (!(s.training && p.team === 1 && p.x > FIELD_W + 1)) {
      p.x = clamp(p.x + p.vx * dt, PLAYER_RADIUS, FIELD_W - PLAYER_RADIUS);
      p.y = clamp(p.y + p.vy * dt, PLAYER_RADIUS, FIELD_H - PLAYER_RADIUS);
    }
    p.slideTimer = 0;
    p.recoverTimer = 0;
    p.stumbleTimer = 0;
  }
  const b = s.ball;
  const sp = Math.hypot(b.vx, b.vy);
  if (sp > 0.01) {
    const ns = Math.max(0, sp - 6 * dt);
    b.vx = (b.vx / sp) * ns;
    b.vy = (b.vy / sp) * ns;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
  }
  b.x = clamp(b.x, -GOAL_DEPTH + BALL_RADIUS, FIELD_W + GOAL_DEPTH - BALL_RADIUS);
  b.y = clamp(b.y, PITCH_CY - GOAL_HALF + BALL_RADIUS, PITCH_CY + GOAL_HALF - BALL_RADIUS);

  if (s.phaseTimer > 0) return;
  if (s.training) {
    resetTrainingPositions(s);
    return;
  }
  if (s.halfTimeLeft <= 0) {
    triggerHalfEnd(s);
    return;
  }
  const conceding: Team = s.lastGoal && s.lastGoal.team === 0 ? 1 : 0;
  setupKickoff(s, conceding);
}

/** Расставить всех для тренировки: наш игрок с мячом в центре, вратарь ИИ в воротах. */
function resetTrainingPositions(s: SimState): void {
  s.phase = 'playing';
  s.phaseTimer = 0;
  s.restart = null;
  s.passTarget = null;
  s.passTimer = 0;
  s.charging = false;
  s.charge = 0;
  s.aimX = 0;
  s.aimY = 0;
  s.aimSpin = 0;
  s.oneTouch = null;
  s.oneTouchTimer = 0;
  s.shootWasDown = false;
  s.manualControlTimer = 0;
  s.switchCooldown = 0.5;

  for (const p of s.players) {
    if (p.team === 0) {
      const pos = formationPos(0, p.slot, s.scheme);
      p.x = pos.x;
      p.y = pos.y;
      p.vx = 0;
      p.vy = 0;
      p.slideTimer = 0;
      p.recoverTimer = 0;
      p.stumbleTimer = 0;
      p.kickCooldown = 0;
      p.slideCooldown = 0;
      p.stamina = Math.max(p.stamina, 85);
      p.dirX = 1;
      p.dirY = 0;
    } else if (p.role === 'GK') {
      p.x = FIELD_W - 1.0;
      p.y = PITCH_CY;
      p.vx = 0;
      p.vy = 0;
      p.dirX = -1;
      p.dirY = 0;
      p.gkHoldTimer = 0;
      p.gkAttempted = false;
      p.gkApproaching = false;
      p.gkReactTimer = 0;
      p.kickCooldown = 0;
    } else if (!s.trainingFreekickStarted) {
      // «Манекены» убраны за пределы поля, пока не начнётся отработка штрафного.
      p.x = FIELD_W + 16 + p.slot * 1.3;
      p.y = 4 + p.slot * 4.5;
      p.vx = 0;
      p.vy = 0;
    }
  }

  const activeP = s.players[6];
  activeP.x = PITCH_CX - 1;
  activeP.y = PITCH_CY;
  activeP.dirX = 1;
  activeP.dirY = 0;
  s.active = activeP.id;

  const b = s.ball;
  b.x = activeP.x + 0.82;
  b.y = activeP.y;
  b.vx = 0;
  b.vy = 0;
  b.spin = 0;
  b.owner = activeP.id;
  b.ownerTime = 1;
  b.lastTouchTeam = 0;
  b.lastTouchPlayer = activeP.id;
  b.kickType = null;
  b.handChecked = false;
}

export function createTraining(
  opts: { seed?: number; difficulty?: Difficulty; playerStats?: PlayerStats } = {},
): SimState {
  const s = createMatch({
    seed: opts.seed ?? 424242,
    difficulty: opts.difficulty ?? 'easy',
    playerStats: opts.playerStats,
  });
  s.training = true;
  s.trainingFreekickStarted = false;
  s.trainingDefenseActive = false;
  s.halfTimeLeft = 9999;
  s.score = [0, 0];
  resetTrainingPositions(s);
  return s;
}

/** Поставить штрафной у ворот для тренировки (вызывается из UI после задания «Удар»). */
export function startTrainingFreekick(s: SimState, variant = 0): void {
  if (!s.training) return;
  const spots: [number, number][] = [
    [FIELD_W - 18, PITCH_CY],
    [FIELD_W - 21, PITCH_CY - 6],
    [FIELD_W - 14, PITCH_CY + 5],
    [FIELD_W - 20, PITCH_CY + 7],
  ];
  const [x, y] = spots[((variant % spots.length) + spots.length) % spots.length];
  startSetPiece(s, 'freekick', 0, x, y);
}

/** Угловой в тренировке: разыграть и забить (или 15 с). */
export function startTrainingCorner(s: SimState, variant = 0): void {
  if (!s.training) return;
  const cy = variant % 2 === 0 ? 0.35 : FIELD_H - 0.35;
  startSetPiece(s, 'corner', 0, FIELD_W - 0.35, cy);
}

/** Пенальти в тренировке: удар с 8 м без стенки. */
export function startTrainingPenalty(s: SimState): void {
  if (!s.training) return;
  startSetPiece(s, 'freekick', 0, FIELD_W - 8, PITCH_CY, false);
}

/** Оборона в тренировке: неподвижный соперник с мячом, нужно отобрать. */
export function startTrainingDefense(s: SimState, level = 0): void {
  if (!s.training) return;
  s.trainingDefenseActive = true;
  s.trainingDefenseLevel = level;
  s.trainingDefenseCountdown = 3.0;
  resetTrainingPositions(s);
  const dummy = s.players[TEAM_SIZE + 5];
  dummy.x = PITCH_CX + 2.8 + Math.max(0, Math.min(3, level)) * 2.2;
  dummy.y = PITCH_CY;
  dummy.vx = 0;
  dummy.vy = 0;
  dummy.dirX = -1;
  dummy.dirY = 0;
  dummy.runTimer = 0;
  dummy.kickCooldown = 0;
  const activeP = s.players[6];
  activeP.x = PITCH_CX - 2.4;
  activeP.y = PITCH_CY;
  activeP.dirX = 1;
  activeP.dirY = 0;
  s.active = activeP.id;
  const b = s.ball;
  b.owner = dummy.id;
  b.ownerTime = 1;
  b.x = dummy.x - 0.82;
  b.y = dummy.y;
  b.vx = 0;
  b.vy = 0;
  b.kickType = null;
  b.handChecked = false;
  b.lastTouchTeam = 1;
  b.lastTouchPlayer = dummy.id;
}

function attemptStandingTackle(s: SimState, p: Player): void {
  if (
    p.tackleCooldown > 0 ||
    p.slideTimer > 0 ||
    p.stumbleTimer > 0 ||
    p.recoverTimer > 0 ||
    p.role === 'GK'
  ) {
    return;
  }
  const b = s.ball;
  const owner = b.owner !== null ? s.players[b.owner] : null;
  if (!owner || owner.team === p.team) return;
  if (owner.role === 'GK' && b.owner === owner.id) return; // вратаря с рук не отбираем
  const dx = b.x - p.x;
  const dy = b.y - p.y;
  const d = Math.hypot(dx, dy);
  if (d > 2.4 || d < 0.01) return;
  const nx = dx / d;
  const ny = dy / d;
  p.dirX = nx;
  p.dirY = ny;
  if (p.team === 0 && p.id === s.active) s.stats.humanActions++;
  if (d > 1.9) {
    // Далеко: только короткий выпад в сторону мяча без штрафа и потери мяча.
    p.vx += nx * 2.2;
    p.vy += ny * 2.2;
    p.tackleCooldown = 0.28;
    p.stamina = Math.max(0, p.stamina - 2);
    return;
  }
  p.vx += nx * 2.4;
  p.vy += ny * 2.4;
  p.stamina = Math.max(0, p.stamina - 6);
  p.tackleCooldown = 0.85;
  {
    const chance = clamp(
      0.64 + (p.stamina - owner.stamina) * 0.0015 + (s.training ? 0.2 : 0),
      0.35,
      0.88,
    );
    if (nextRand(s) < chance) {
      const power = 6.0 + nextRand(s) * 1.8;
      b.owner = null;
      b.ownerTime = 0;
      b.vx = nx * power + p.vx * 0.3;
      b.vy = ny * power + p.vy * 0.3;
      b.kickType = null;
      b.handChecked = false;
      b.lastTouchTeam = p.team;
      b.lastTouchPlayer = p.id;
      p.kickCooldown = Math.max(p.kickCooldown, 0.22);
      p.tackleCooldown = 0.65;
      owner.stumbleTimer = Math.max(owner.stumbleTimer, 0.28);
      owner.vx *= 0.4;
      owner.vy *= 0.4;
      s.passTarget = null;
      s.passTimer = 0;
      s.events.push({ type: 'tackle', team: p.team, player: p.id, won: true, kind: 'standing' });
      return;
    }
  }
  p.stumbleTimer = Math.max(p.stumbleTimer, 0.2);
  s.events.push({ type: 'tackle', team: p.team, player: p.id, won: false, kind: 'standing' });
}

function stepHalftime(s: SimState, dt: number): void {
  s.phaseTimer -= dt;
  if (s.phaseTimer > 0) return;
  s.half = 2;
  s.halfTimeLeft = s.halfDuration;
  for (const p of s.players) p.stamina = Math.min(100, p.stamina + 25);
  setupKickoff(s, 1);
}

// ---------------------------------------------------------------------------
// Главный шаг симуляции
// ---------------------------------------------------------------------------

function triggerRun(s: SimState): void {
  if (s.phase !== 'playing' || s.restart || s.runCooldown > 0) return;
  let cand: Player | null = null;
  if (s.lastPasserId !== null && s.lastPasserTimer > 0) {
    const lp = s.players[s.lastPasserId];
    if (lp && lp.team === 0 && lp.role !== 'GK' && lp.id !== s.ball.owner) cand = lp;
  }
  if (!cand) {
    let best = -Infinity;
    const ad = attackDir(0);
    for (const p of s.players) {
      if (p.team !== 0 || p.role === 'GK' || p.id === s.active || p.id === s.ball.owner || p.runTimer > 0) continue;
      const score = (p.x - s.ball.x) * ad * 0.2 - Math.abs(p.y - PITCH_CY) * 0.05 + (p.role === 'FWD' ? 1 : 0);
      if (score > best) {
        best = score;
        cand = p;
      }
    }
  }
  if (!cand) return;
  cand.runTimer = 1.8;
  cand.passSupportTimer = 0;
  s.runCooldown = 2.2;
  s.events.push({ type: 'run', team: 0, player: cand.id });
}

export function step(s: SimState, input: InputFrame = emptyInput()): void {
  const dt = FIXED_DT;
  if (s.phase === 'kickoff') {
    stepKickoff(s, dt);
    return;
  }
  if (s.phase === 'goal') {
    stepGoalPhase(s, dt);
    return;
  }
  if (s.phase === 'halftime') {
    stepHalftime(s, dt);
    return;
  }
  if (s.phase === 'setpiece') {
    stepSetPiece(s, dt);
    return;
  }
  if (s.phase === 'ended') return;

  s.elapsed += dt;
  // Игровое время тайма идёт только в живой игре (во время стандартов и тренировки — пауза часов).
  if (!s.restart && !s.training) s.halfTimeLeft = Math.max(0, s.halfTimeLeft - dt);
  s.switchCooldown = Math.max(0, s.switchCooldown - dt);
  s.manualControlTimer = Math.max(0, s.manualControlTimer - dt);
  if (s.passTimer > 0) {
    s.passTimer -= dt;
    if (s.passTimer <= 0) {
      s.passTimer = 0;
      s.passTarget = null;
    }
  }
  if (s.restart) s.restart.timer = Math.max(0, s.restart.timer - dt);
  if (s.ball.overWallTimer > 0) s.ball.overWallTimer = Math.max(0, s.ball.overWallTimer - dt);
  if (s.runCooldown > 0) s.runCooldown = Math.max(0, s.runCooldown - dt);
  if (s.lastPasserTimer > 0) {
    s.lastPasserTimer = Math.max(0, s.lastPasserTimer - dt);
    if (s.lastPasserTimer <= 0) s.lastPasserId = null;
  }
  if (s.attackPushTimer > 0) s.attackPushTimer = Math.max(0, s.attackPushTimer - dt);
  if (s.trainingDefenseCountdown > 0) s.trainingDefenseCountdown = Math.max(0, s.trainingDefenseCountdown - dt);
  if (s.oneTouchTimer > 0) {
    s.oneTouchTimer = Math.max(0, s.oneTouchTimer - dt);
    if (s.oneTouchTimer <= 0) s.oneTouch = null;
  }

  for (const p of s.players) {
    p.kickCooldown = Math.max(0, p.kickCooldown - dt);
    p.slideCooldown = Math.max(0, p.slideCooldown - dt);
    p.stumbleTimer = Math.max(0, p.stumbleTimer - dt);
    p.diveTimer = Math.max(0, p.diveTimer - dt);
    if (p.gkReactTimer > 0) p.gkReactTimer = Math.max(0, p.gkReactTimer - dt);
    if (p.aiTimer > 0) p.aiTimer = Math.max(0, p.aiTimer - dt);
    if (p.runTimer > 0) p.runTimer = Math.max(0, p.runTimer - dt);
    if (p.passSupportTimer > 0) p.passSupportTimer = Math.max(0, p.passSupportTimer - dt);
    if (p.tackleCooldown > 0) p.tackleCooldown = Math.max(0, p.tackleCooldown - dt);
    if (p.crossRunTimer > 0) p.crossRunTimer = Math.max(0, p.crossRunTimer - dt);
    if (p.gkHoldTimer > 0) p.gkHoldTimer = Math.max(0, p.gkHoldTimer - dt);
    if (p.slideTimer > 0) {
      p.slideTimer -= dt;
      if (p.slideTimer <= 0) {
        p.slideTimer = 0;
        p.recoverTimer = Math.max(p.recoverTimer, SLIDE_RECOVER);
        p.slideCooldown = Math.max(p.slideCooldown, 0.35);
        if (!p.slideWon) {
          s.events.push({ type: 'tackle', team: p.team, player: p.id, won: false, kind: 'slide' });
        }
      }
    } else if (p.recoverTimer > 0) {
      p.recoverTimer = Math.max(0, p.recoverTimer - dt);
    }
  }

  if (input.tactic) {
    s.tactic = ((s.tactic + 1) % 3) as Tactic;
    s.events.push({ type: 'tactic', tactic: s.tactic });
  }
  if (input.switch) manualSwitch(s);
  if (input.run) {
    if (
      s.restart &&
      (s.restart.type === 'freekick' || s.restart.type === 'corner') &&
      s.restart.team === 0
    ) {
      s.attackPushTimer = 5.0;
      s.events.push({ type: 'run', team: 0, player: s.active });
    } else {
      triggerRun(s);
    }
  }

  const active = s.players[s.active];
  const gkHolding = active.role === 'GK' && s.ball.owner === active.id;
  if (input.slide && !s.restart && !gkHolding && active.role !== 'GK') {
    const ownerNow = s.ball.owner !== null ? s.players[s.ball.owner] : null;
    const ourPossession = ownerNow !== null && ownerNow.team === 0;
    if (ourPossession) {
      // В атаке J — навес в штрафную (а не подкат).
      if (ownerNow.id === active.id) humanCross(s, active);
    } else if (canSlide(active)) {
      triggerSlide(s, active, input.moveX, input.moveY);
    }
  }

  const intents: MoveIntent[] = new Array(s.players.length);
  for (const p of s.players) {
    if (p.id === s.active) {
      const setPieceTaker = s.restart !== null && (s.restart.type === 'freekick' || s.restart.type === 'corner') && s.restart.team === 0 && s.restart.taker === p.id;
      if (
        (p.role === 'GK' && s.ball.owner === p.id) ||
        setPieceTaker ||
        (s.training && s.trainingDefenseActive && s.trainingDefenseCountdown > 0)
      ) {
        // вратарь с мячом в руках / исполнитель стандарта стоят и целятся
        intents[p.id] = ZERO_INTENT;
      } else {
        let mx = input.moveX;
        let my = input.moveY;
        const l = Math.hypot(mx, my);
        if (l > 1) {
          mx /= l;
          my /= l;
        }
        intents[p.id] = makeIntent(mx, my, input.sprint);
      }
    } else {
      intents[p.id] = computeAIMove(s, p);
    }
  }

  if (!s.restart) {
    for (const p of s.players) {
      if (p.id === s.active || p.role === 'GK') continue;
      maybeAISlide(s, p);
    }
  }

  for (const p of s.players) {
    integratePlayer(s, p, intents[p.id], dt);
  }
  processSlideTackles(s);
  const collisionFoul = resolveCollisions(s);
  if (collisionFoul) {
    commitFoul(
      s,
      collisionFoul.kind,
      collisionFoul.offender,
      collisionFoul.victim,
      collisionFoul.x,
      collisionFoul.y,
    );
    return;
  }

  let humanKicksHandled = false;

  if (s.restart) {
    enforceRestartDistance(s);
    const r = s.restart;
    if (r) {
      const b = s.ball;
      b.x = r.x;
      b.y = r.y;
      b.vx = 0;
      b.vy = 0;
      b.spin = 0;
      b.owner = null;
      b.ownerTime = 0;

      handleHumanKicks(s, input, dt);
      humanKicksHandled = true;

      if (s.restart) {
        const r2 = s.restart;
        const takerP = s.players[r2.taker];
        // Если игрок затянул со стандартом — помогаем разыграть, чтобы матч не зависал.
        if (r2.timer <= 0) {
          if (Math.hypot(takerP.x - b.x, takerP.y - b.y) > 1.55) {
            const ad = attackDir(r2.team);
            takerP.x = clamp(r2.x - ad * 0.85, 0.7, FIELD_W - 0.7);
            takerP.y = clamp(r2.y, 0.8, FIELD_H - 0.8);
            takerP.vx = 0;
            takerP.vy = 0;
          }
          aiTakeRestart(s);
        }
      }
      if (s.restart) {
        enforceRestartDistance(s);
        updateActive(s);
        if (s.halfTimeLeft <= 0) triggerHalfEnd(s);
        return;
      }
    }
  }

  // Живая игра
  if (!s.training && checkHandball(s)) {
    updateActive(s);
    return;
  }
  updateBallControl(s, dt);
  if (!humanKicksHandled) handleHumanKicks(s, input, dt);
  aiActions(s);
  updateGoalkeepers(s);
  moveBall(s, dt);

  if (s.phase === 'playing' && !s.restart) {
    goalkeeperSaves(s);
    if (s.phase === 'playing' && !s.restart) {
      checkBounds(s);
    }
  }

  if (s.phase === 'playing' && !s.restart) {
    const owner = s.ball.owner !== null ? s.players[s.ball.owner] : null;
    const pt = owner ? owner.team : s.ball.lastTouchTeam;
    if (pt !== null) s.stats.possession[pt] += dt;
  }

  updateActive(s);
  if (s.phase === 'playing' && s.halfTimeLeft <= 0) triggerHalfEnd(s);
}

/** Досрочно завершить матч (например, из паузы). */
export function abandonMatch(s: SimState): void {
  if (s.phase === 'ended') return;
  s.phase = 'ended';
  s.phaseTimer = 0;
  s.charging = false;
  s.charge = 0;
  s.restart = null;
  s.passTarget = null;
  s.passTimer = 0;
  s.ball.owner = null;
  s.events.push({ type: 'match_end', score: [s.score[0], s.score[1]] });
}
