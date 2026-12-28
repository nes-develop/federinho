/**
 * v0.4 «Мой игрок» — профиль, опыт, уровни и параметры.
 * Чистые функции без DOM и сети: тестируются отдельно, позже могут
 * считаться на сервере для онлайна (v0.7).
 */

export type XpDifficulty = 'easy' | 'medium' | 'hard';
export type StatId = 'speed' | 'shot' | 'pass' | 'stamina';

export interface PlayerStats {
  speed: number;
  shot: number;
  pass: number;
  stamina: number;
}

export interface StatEffects {
  speedMult: number;
  shotPowerMult: number;
  shotSpreadMult: number;
  passSpeedMult: number;
  passErrorMult: number;
  staminaDrainMult: number;
  staminaRecoveryMult: number;
}

export interface PlayerProfile {
  /** Всего накоплено опыта (уровень вычисляется из него). */
  totalXp: number;
  stats: PlayerStats;
  matches: number;
  wins: number;
  goals: number;
  /** Локальный день YYYY-MM-DD, к которому относятся тренировки ниже. */
  trainingDay: string;
  trainingXpToday: number;
  trainingDoneToday: string[];
  createdAt: string;
}

export const MAX_LEVEL = 20;
export const STAT_MIN = 1;
export const STAT_MAX = 10;
export const POINTS_PER_LEVEL = 2;

export const STAT_LIST: { id: StatId; title: string; icon: string; desc: string }[] = [
  { id: 'speed', title: 'Скорость', icon: '⚡', desc: 'Быстрее бег и ускорение' },
  { id: 'shot', title: 'Удар', icon: '🎯', desc: 'Сильнее и точнее удар' },
  { id: 'pass', title: 'Пас', icon: '👟', desc: 'Быстрее и точнее передача' },
  { id: 'stamina', title: 'Выносливость', icon: '🔋', desc: 'Медленнее устаёт и быстрее восстанавливается' },
];

/** Опыт за матч против ИИ (только за доигранный матч). */
export const MATCH_XP = {
  win: 60,
  draw: 35,
  loss: 10,
  perGoal: 12,
  cap: 200,
  /** Минимум действий игрока с мячом (пас, удар, отбор, навес), чтобы получить опыт. */
  minActions: 3,
} as const;

export const DIFFICULTY_XP_MULT: Record<XpDifficulty, number> = {
  easy: 0.75,
  medium: 1.0,
  hard: 1.4,
};

export const TRAINING_XP_DAILY_CAP = 60;

/** Опыт за полностью пройденный раздел тренировки: 10 + 5 за каждое задание. */
export function trainingSectionXp(objectives: number): number {
  return 10 + 5 * Math.max(1, objectives);
}

export function todayKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function defaultStats(): PlayerStats {
  return { speed: STAT_MIN, shot: STAT_MIN, pass: STAT_MIN, stamina: STAT_MIN };
}

export function defaultProfile(): PlayerProfile {
  return {
    totalXp: 0,
    stats: defaultStats(),
    matches: 0,
    wins: 0,
    goals: 0,
    trainingDay: '',
    trainingXpToday: 0,
    trainingDoneToday: [],
    createdAt: new Date().toISOString(),
  };
}

function toInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? Math.floor(value) : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/** Приводит произвольный объект (из localStorage/сервера) к валидному профилю. */
export function normalizeProfile(raw: unknown): PlayerProfile {
  const base = defaultProfile();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  const rs = (r.stats && typeof r.stats === 'object' ? r.stats : {}) as Record<string, unknown>;
  const stats: PlayerStats = {
    speed: toInt(rs.speed, STAT_MIN, STAT_MAX, STAT_MIN),
    shot: toInt(rs.shot, STAT_MIN, STAT_MAX, STAT_MIN),
    pass: toInt(rs.pass, STAT_MIN, STAT_MAX, STAT_MIN),
    stamina: toInt(rs.stamina, STAT_MIN, STAT_MAX, STAT_MIN),
  };
  const day = typeof r.trainingDay === 'string' ? r.trainingDay.slice(0, 10) : '';
  const done = Array.isArray(r.trainingDoneToday)
    ? r.trainingDoneToday.filter((x): x is string => typeof x === 'string').slice(0, 20)
    : [];
  return {
    totalXp: toInt(r.totalXp, 0, totalXpForLevel(MAX_LEVEL), 0),
    stats,
    matches: toInt(r.matches, 0, 1_000_000, 0),
    wins: toInt(r.wins, 0, 1_000_000, 0),
    goals: toInt(r.goals, 0, 10_000_000, 0),
    trainingDay: day,
    trainingXpToday: toInt(r.trainingXpToday, 0, TRAINING_XP_DAILY_CAP, 0),
    trainingDoneToday: done,
    createdAt: typeof r.createdAt === 'string' && r.createdAt ? r.createdAt : base.createdAt,
  };
}

/** Сколько XP нужно, чтобы перейти с уровня `level` на следующий. */
export function xpForLevelUp(level: number): number {
  const l = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  return 80 + (l - 1) * 25;
}

/** Суммарный XP, необходимый для достижения уровня `level` (для 1 — 0). */
export function totalXpForLevel(level: number): number {
  const l = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  let total = 0;
  for (let k = 1; k < l; k++) total += xpForLevelUp(k);
  return total;
}

export interface LevelInfo {
  level: number;
  into: number;
  need: number;
  isMax: boolean;
}

export function levelInfo(totalXp: number): LevelInfo {
  let xp = Math.max(0, Math.floor(totalXp));
  let level = 1;
  while (level < MAX_LEVEL) {
    const need = xpForLevelUp(level);
    if (xp < need) return { level, into: xp, need, isMax: false };
    xp -= need;
    level++;
  }
  return { level: MAX_LEVEL, into: 0, need: 0, isMax: true };
}

export function statSpent(stats: PlayerStats): number {
  return (
    (stats.speed - STAT_MIN) +
    (stats.shot - STAT_MIN) +
    (stats.pass - STAT_MIN) +
    (stats.stamina - STAT_MIN)
  );
}

/** Сколько очков характеристик ещё не потрачено. */
export function availablePoints(totalXp: number, stats: PlayerStats): number {
  const lvl = levelInfo(totalXp).level;
  return Math.max(0, (lvl - 1) * POINTS_PER_LEVEL - statSpent(stats));
}

/** Бонусы к игре от параметров. Старт (все по 1) даёт ровно 1.0, максимум ~+10–12%. */
export function statEffectsFrom(stats: PlayerStats): StatEffects {
  const s = normalizeProfile({ stats }).stats;
  return {
    speedMult: 1 + (s.speed - 1) * 0.012,
    shotPowerMult: 1 + (s.shot - 1) * 0.012,
    shotSpreadMult: 1 - (s.shot - 1) * 0.008,
    passSpeedMult: 1 + (s.pass - 1) * 0.012,
    passErrorMult: 1 - (s.pass - 1) * 0.008,
    staminaDrainMult: 1 - (s.stamina - 1) * 0.015,
    staminaRecoveryMult: 1 + (s.stamina - 1) * 0.02,
  };
}

export interface XpReason {
  code: 'not_completed' | 'low_activity' | 'already_today' | 'daily_cap';
  text: string;
}

export const XP_REASONS: Record<XpReason['code'], string> = {
  not_completed: 'Опыт не начислен: матч не доигран.',
  low_activity: 'Опыт не начислен: мало действий с мячом в матче.',
  already_today: 'Опыт за этот раздел сегодня уже получен — приходи завтра!',
  daily_cap: 'Дневной лимит опыта за тренировки исчерпан (60 XP).',
};

export interface MatchXpInput {
  completed: boolean;
  scoreFor: number;
  scoreAgainst: number;
  difficulty: XpDifficulty;
  humanActions: number;
}

export function matchXp(input: MatchXpInput): { xp: number; reason: XpReason['code'] | null } {
  if (!input.completed) return { xp: 0, reason: 'not_completed' };
  if (input.humanActions < MATCH_XP.minActions) return { xp: 0, reason: 'low_activity' };
  const scoreFor = Math.max(0, Math.floor(input.scoreFor));
  const scoreAgainst = Math.max(0, Math.floor(input.scoreAgainst));
  const base =
    (scoreFor > scoreAgainst
      ? MATCH_XP.win
      : scoreFor === scoreAgainst
        ? MATCH_XP.draw
        : MATCH_XP.loss) + scoreFor * MATCH_XP.perGoal;
  const mult = DIFFICULTY_XP_MULT[input.difficulty] ?? 1;
  const xp = Math.max(0, Math.min(MATCH_XP.cap, Math.round(base * mult)));
  return { xp, reason: null };
}

export interface XpAward {
  profile: PlayerProfile;
  xp: number;
  leveledUp: boolean;
  levelsGained: number;
  pointsGained: number;
  levelBefore: number;
  levelAfter: number;
  reason: XpReason['code'] | null;
}

function applyXp(profile: PlayerProfile, xp: number): XpAward {
  const levelBefore = levelInfo(profile.totalXp).level;
  const totalXp = Math.min(totalXpForLevel(MAX_LEVEL), profile.totalXp + Math.max(0, xp));
  const levelAfter = levelInfo(totalXp).level;
  const levelsGained = levelAfter - levelBefore;
  return {
    profile: { ...profile, totalXp },
    xp,
    leveledUp: levelsGained > 0,
    levelsGained,
    pointsGained: levelsGained * POINTS_PER_LEVEL,
    levelBefore,
    levelAfter,
    reason: null,
  };
}

/** Начисляет опыт за матч и обновляет статистику завершённых матчей. */
export function addMatchXp(profile: PlayerProfile, input: MatchXpInput): XpAward {
  const res = matchXp(input);
  if (res.xp <= 0) {
    return {
      profile,
      xp: 0,
      leveledUp: false,
      levelsGained: 0,
      pointsGained: 0,
      levelBefore: levelInfo(profile.totalXp).level,
      levelAfter: levelInfo(profile.totalXp).level,
      reason: res.reason,
    };
  }
  const p: PlayerProfile = {
    ...profile,
    stats: { ...profile.stats },
    matches: profile.matches + 1,
    wins: profile.wins + (input.scoreFor > input.scoreAgainst ? 1 : 0),
    goals: profile.goals + Math.max(0, Math.floor(input.scoreFor)),
  };
  return applyXp(p, res.xp);
}

/** Начисляет опыт за пройденный раздел тренировки (1 раз в день за раздел, дневной лимит). */
export function addTrainingXp(
  profile: PlayerProfile,
  section: string,
  objectives: number,
  day: string = todayKey(),
): XpAward {
  const levelBefore = levelInfo(profile.totalXp).level;
  const sameDay = profile.trainingDay === day;
  const done = sameDay ? [...profile.trainingDoneToday] : [];
  const used = sameDay ? profile.trainingXpToday : 0;
  const zero = (reason: XpReason['code']): XpAward => ({
    profile: sameDay ? profile : { ...profile, trainingDay: day, trainingXpToday: 0, trainingDoneToday: [] },
    xp: 0,
    leveledUp: false,
    levelsGained: 0,
    pointsGained: 0,
    levelBefore,
    levelAfter: levelBefore,
    reason,
  });
  if (done.includes(section)) return zero('already_today');
  const remaining = TRAINING_XP_DAILY_CAP - used;
  if (remaining <= 0) return zero('daily_cap');
  const xp = Math.min(remaining, trainingSectionXp(objectives));
  const next: PlayerProfile = {
    ...profile,
    trainingDay: day,
    trainingXpToday: used + xp,
    trainingDoneToday: [...done, section],
    stats: { ...profile.stats },
  };
  const res = applyXp(next, xp);
  res.profile = {
    ...res.profile,
    trainingDay: day,
    trainingXpToday: used + xp,
    trainingDoneToday: [...done, section],
  };
  return res;
}

/** Тратит одно очко характеристик. */
export function spendPoint(
  profile: PlayerProfile,
  stat: StatId,
): { ok: boolean; profile: PlayerProfile; reason: 'no_points' | 'max' | null } {
  if (availablePoints(profile.totalXp, profile.stats) <= 0) {
    return { ok: false, profile, reason: 'no_points' };
  }
  if (profile.stats[stat] >= STAT_MAX) return { ok: false, profile, reason: 'max' };
  const next: PlayerProfile = {
    ...profile,
    stats: { ...profile.stats, [stat]: profile.stats[stat] + 1 },
  };
  return { ok: true, profile: next, reason: null };
}

/** Сбрасывает все характеристики к 1, возвращая потраченные очки (уровень и опыт сохраняются). */
export function resetStats(profile: PlayerProfile): PlayerProfile {
  return { ...profile, stats: defaultStats() };
}

/** Человекочитаемое описание бонуса характеристики (для экрана «Мой игрок»). */
export function statBonusText(stat: StatId, value: number): string {
  const pts = Math.max(0, value - 1);
  switch (stat) {
    case 'speed':
      return `+${(pts * 1.2).toFixed(1)}% скорость`;
    case 'shot':
      return `+${(pts * 1.2).toFixed(1)}% сила удара, −${(pts * 0.8).toFixed(1)}% разброс`;
    case 'pass':
      return `+${(pts * 1.2).toFixed(1)}% скорость паса, −${(pts * 0.8).toFixed(1)}% ошибка`;
    case 'stamina':
      return `−${(pts * 1.5).toFixed(1)}% расход сил, +${(pts * 2).toFixed(1)}% восстановление`;
  }
}
