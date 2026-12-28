import { describe, expect, it } from 'vitest';
import {
  MATCH_XP,
  MAX_LEVEL,
  STAT_MAX,
  STAT_MIN,
  TRAINING_XP_DAILY_CAP,
  addMatchXp,
  addTrainingXp,
  availablePoints,
  defaultProfile,
  levelInfo,
  matchXp,
  normalizeProfile,
  spendPoint,
  statEffectsFrom,
  todayKey,
  totalXpForLevel,
  trainingSectionXp,
  xpForLevelUp,
} from './player';

describe('v0.4 «Мой игрок»: уровни и опыт', () => {
  it('пороги уровней и максимум 20 уровня', () => {
    expect(xpForLevelUp(1)).toBe(80);
    expect(xpForLevelUp(2)).toBe(105);
    expect(levelInfo(0)).toEqual({ level: 1, into: 0, need: 80, isMax: false });
    expect(levelInfo(79).level).toBe(1);
    expect(levelInfo(80).level).toBe(2);
    expect(levelInfo(80)).toEqual({ level: 2, into: 0, need: 105, isMax: false });
    const maxXp = totalXpForLevel(MAX_LEVEL);
    expect(levelInfo(maxXp - 1).level).toBe(MAX_LEVEL - 1);
    expect(levelInfo(maxXp).level).toBe(MAX_LEVEL);
    expect(levelInfo(maxXp).isMax).toBe(true);
    expect(totalXpForLevel(MAX_LEVEL)).toBeGreaterThan(5000);
  });

  it('опыт за матч: только доигранный, с активностью, по сложности и с потолком', () => {
    const base = { completed: true, scoreFor: 2, scoreAgainst: 0, difficulty: 'medium' as const, humanActions: 5 };
    expect(matchXp({ ...base, completed: false })).toEqual({ xp: 0, reason: 'not_completed' });
    expect(matchXp({ ...base, humanActions: MATCH_XP.minActions - 1 })).toEqual({ xp: 0, reason: 'low_activity' });
    // победа 60 + 2 гола * 12 = 84
    expect(matchXp(base)).toEqual({ xp: 84, reason: null });
    // лёгкий штрафуется, сложный усиливается
    expect(matchXp({ ...base, difficulty: 'easy' }).xp).toBe(Math.round(84 * 0.75));
    expect(matchXp({ ...base, difficulty: 'hard' }).xp).toBe(Math.round(84 * 1.4));
    // ничья и поражение
    expect(matchXp({ ...base, scoreFor: 1, scoreAgainst: 1 }).xp).toBe(35 + 12);
    expect(matchXp({ ...base, scoreFor: 0, scoreAgainst: 3 }).xp).toBe(10);
    // потолок 200 за матч
    expect(matchXp({ ...base, scoreFor: 15, difficulty: 'hard' }).xp).toBe(MATCH_XP.cap);
  });

  it('addMatchXp обновляет статистику только за доигранные матчи и начисляет очки за уровни', () => {
    const p0 = defaultProfile();
    const none = addMatchXp(p0, { ...{
      completed: false, scoreFor: 3, scoreAgainst: 0, difficulty: 'medium', humanActions: 10,
    } });
    expect(none.xp).toBe(0);
    expect(none.profile.matches).toBe(0);
    const a1 = addMatchXp(p0, { completed: true, scoreFor: 2, scoreAgainst: 0, difficulty: 'medium', humanActions: 10 });
    expect(a1.xp).toBe(84);
    expect(a1.leveledUp).toBe(true);
    expect(a1.levelBefore).toBe(1);
    expect(a1.levelAfter).toBe(2);
    expect(a1.pointsGained).toBe(2);
    expect(a1.profile.matches).toBe(1);
    expect(a1.profile.wins).toBe(1);
    expect(a1.profile.goals).toBe(2);
    expect(availablePoints(a1.profile.totalXp, a1.profile.stats)).toBe(2);
  });

  it('тренировки: 1 раз в день за раздел и дневной лимит 60 XP', () => {
    const day = '2026-12-29';
    let p = defaultProfile();
    expect(trainingSectionXp(5)).toBe(35);
    const a = addTrainingXp(p, 'attack', 5, day);
    expect(a.xp).toBe(35);
    p = a.profile;
    // повтор в тот же день — 0
    const again = addTrainingXp(p, 'attack', 5, day);
    expect(again.xp).toBe(0);
    expect(again.reason).toBe('already_today');
    // другой раздел — можно, но с учётом лимита 60
    const b = addTrainingXp(p, 'defense', 4, day);
    expect(b.xp).toBe(25); // 60 - 35
    expect(b.reason).toBeNull();
    p = b.profile;
    const c = addTrainingXp(p, 'penalty', 1, day);
    expect(c.xp).toBe(0);
    expect(c.reason).toBe('daily_cap');
    expect(p.trainingXpToday).toBe(TRAINING_XP_DAILY_CAP);
    // на следующий день всё сбрасывается
    const d = addTrainingXp(p, 'attack', 5, '2026-12-30');
    expect(d.xp).toBe(35);
    expect(d.profile.trainingXpToday).toBe(35);
    expect(todayKey(new Date(2026, 11, 29))).toBe('2026-12-29');
  });

  it('распределение очков: нельзя без очков и выше максимума', () => {
    const p = { ...defaultProfile(), totalXp: xpForLevelUp(1) }; // уровень 2 → 2 очка
    expect(availablePoints(p.totalXp, p.stats)).toBe(2);
    const s1 = spendPoint(p, 'speed');
    expect(s1.ok).toBe(true);
    expect(s1.profile.stats.speed).toBe(2);
    const s2 = spendPoint(s1.profile, 'shot');
    expect(s2.ok).toBe(true);
    expect(availablePoints(s2.profile.totalXp, s2.profile.stats)).toBe(0);
    const s3 = spendPoint(s2.profile, 'pass');
    expect(s3.ok).toBe(false);
    expect(s3.reason).toBe('no_points');
    // максимум характеристики
    const maxed = { ...defaultProfile(), totalXp: totalXpForLevel(MAX_LEVEL), stats: { ...defaultProfile().stats, speed: STAT_MAX } };
    const s4 = spendPoint(maxed, 'speed');
    expect(s4.ok).toBe(false);
    expect(s4.reason).toBe('max');
    // можно поднять до 10, но не выше
    expect(spendPoint({ ...maxed, stats: { ...maxed.stats, speed: STAT_MAX - 1 } }, 'speed').profile.stats.speed).toBe(STAT_MAX);
  });

  it('бонусы характеристик: старт 1.0, максимум около +10–12%', () => {
    const base = statEffectsFrom({ speed: 1, shot: 1, pass: 1, stamina: 1 });
    expect(base.speedMult).toBe(1);
    expect(base.shotPowerMult).toBe(1);
    expect(base.shotSpreadMult).toBe(1);
    expect(base.passSpeedMult).toBe(1);
    expect(base.passErrorMult).toBe(1);
    expect(base.staminaDrainMult).toBe(1);
    expect(base.staminaRecoveryMult).toBe(1);
    const max = statEffectsFrom({ speed: STAT_MAX, shot: STAT_MAX, pass: STAT_MAX, stamina: STAT_MAX });
    expect(max.speedMult).toBeGreaterThan(1.1);
    expect(max.speedMult).toBeLessThan(1.12);
    expect(max.shotPowerMult).toBeLessThan(1.12);
    expect(max.shotSpreadMult).toBeLessThan(1);
    expect(max.passSpeedMult).toBeLessThan(1.12);
    expect(max.passErrorMult).toBeLessThan(1);
    expect(max.staminaDrainMult).toBeLessThan(1);
    expect(max.staminaRecoveryMult).toBeGreaterThan(1.15);
  });

  it('normalizeProfile чистит мусор и ограничивает значения', () => {
    const p = normalizeProfile({
      totalXp: 999999999,
      stats: { speed: 99, shot: -5, pass: 'x', stamina: 4.9 },
      matches: -3,
      wins: 2.8,
      goals: 'много',
      trainingDay: '2026-12-29T10:00:00',
      trainingXpToday: 999,
      trainingDoneToday: ['attack', 42, 'penalty'],
    });
    expect(p.totalXp).toBe(totalXpForLevel(MAX_LEVEL));
    expect(p.stats).toEqual({ speed: STAT_MAX, shot: STAT_MIN, pass: STAT_MIN, stamina: 4 });
    expect(p.matches).toBe(0);
    expect(p.wins).toBe(2);
    expect(p.goals).toBe(0);
    expect(p.trainingDay).toBe('2026-12-29');
    expect(p.trainingXpToday).toBe(TRAINING_XP_DAILY_CAP);
    expect(p.trainingDoneToday).toEqual(['attack', 'penalty']);
    expect(normalizeProfile(null)).toMatchObject({ totalXp: 0, stats: { speed: 1, shot: 1, pass: 1, stamina: 1 } });
  });
});

describe('v0.4: сброс навыков', () => {
  it('возвращает все характеристики к 1 и все потраченные очки, сохраняя уровень', async () => {
    const { resetStats } = await import('./player');
    const base = defaultProfile();
    const totalXp = 260; // уровень 3 → 4 очка
    const built = {
      ...base,
      totalXp,
      matches: 3,
      wins: 2,
      goals: 5,
      stats: { speed: 3, shot: 2, pass: 1, stamina: 1 },
    };
    expect(availablePoints(built.totalXp, built.stats)).toBe(1);
    const reset = resetStats(built);
    expect(reset.stats).toEqual({ speed: 1, shot: 1, pass: 1, stamina: 1 });
    expect(reset.totalXp).toBe(totalXp);
    expect(reset.matches).toBe(3);
    expect(reset.wins).toBe(2);
    expect(reset.goals).toBe(5);
    expect(availablePoints(reset.totalXp, reset.stats)).toBe(4);
  });
});
