import { describe, expect, it } from 'vitest';
import {
  BALL_RADIUS,
  FIELD_H,
  FIELD_W,
  FIXED_DT,
  GOAL_CELEBRATION,
  GOAL_HALF,
  HALF_DURATION,
  HALFTIME_BREAK,
  KICKOFF_TIME,
  PITCH_CX,
  PITCH_CY,
  TEAM_SIZE,
  abandonMatch,
  createMatch,
  createTraining,
  startTrainingCorner,
  startTrainingDefense,
  startTrainingFreekick,
  startTrainingPenalty,
  emptyInput,
  kickoffTakerIndex,
  step,
  type Difficulty,
  FORMATIONS,
  type SchemeId,
  type InputFrame,
  type Restart,
  type SimState,
} from './sim';
import type { PlayerStats } from './player';

function advance(s: SimState, ticks: number, input: InputFrame = emptyInput()): void {
  for (let i = 0; i < ticks; i++) step(s, input);
}

function seconds(s: SimState, sec: number, input: InputFrame = emptyInput()): void {
  advance(s, Math.round(sec / FIXED_DT), input);
}

/** Пропустить стартовый отсчёт кикоффа и выйти на живую игру. */
function skipKickoff(s: SimState): void {
  let guard = 0;
  while ((s.phase === 'kickoff' || s.restart !== null) && guard < 2000) {
    if (s.restart && s.restart.team === 0) {
      // отдаём пас, чтобы мяч стал живым
      step(s, { ...emptyInput(), pass: true });
    } else {
      step(s, emptyInput());
    }
    guard++;
  }
}

function startLive(seed = 7, difficulty: Difficulty = 'medium'): SimState {
  const s = createMatch({ seed, difficulty });
  seconds(s, KICKOFF_TIME + 0.05);
  // снимаем рестарт кикоффа и делаем мяч свободным в центре
  s.restart = null;
  s.ball.x = PITCH_CX;
  s.ball.y = PITCH_CY;
  s.ball.vx = 0;
  s.ball.vy = 0;
  s.ball.owner = null;
  s.ball.lastTouchTeam = null;
  return s;
}

describe('sim v0.1: матч и состав', () => {
  it('создаёт 6+1 у каждой команды и стадионное состояние', () => {
    const s = createMatch();
    expect(s.players).toHaveLength(TEAM_SIZE * 2);
    for (const team of [0, 1] as const) {
      const players = s.players.filter((p) => p.team === team);
      expect(players).toHaveLength(7);
      expect(players.filter((p) => p.role === 'GK')).toHaveLength(1);
      expect(players.filter((p) => p.role === 'FWD')).toHaveLength(2);
    }
    expect(s.phase).toBe('kickoff');
    expect(s.ball.x).toBeCloseTo(PITCH_CX);
    expect(s.ball.y).toBeCloseTo(PITCH_CY);
    expect(s.score).toEqual([0, 0]);
  });

  it('отсчёт кикоффа 3 секунды и переход к розыгрышу', () => {
    const s = createMatch();
    advance(s, Math.round(KICKOFF_TIME / FIXED_DT) - 2);
    expect(s.phase).toBe('kickoff');
    advance(s, 3);
    expect(s.phase).toBe('playing');
    expect(s.restart?.type).toBe('kickoff');
    expect(s.restart?.team).toBe(0);
    expect(s.restart?.taker).toBe(kickoffTakerIndex(0));
  });

  it('одинаковый seed и ввод дают одинаковое состояние (детерминизм)', () => {
    const a = createMatch({ seed: 42 });
    const b = createMatch({ seed: 42 });
    const bot = (i: number): InputFrame => ({
      ...emptyInput(),
      moveX: 1,
      moveY: Math.sin(i / 20),
      shoot: i % 120 > 80,
      pass: i === 200 || i === 900,
      slide: i === 1200,
    });
    for (let i = 0; i < 1500; i++) {
      step(a, bot(i));
      step(b, bot(i));
    }
    expect(a.score).toEqual(b.score);
    expect(a.phase).toBe(b.phase);
    expect(a.ball.x).toBeCloseTo(b.ball.x, 8);
    expect(a.ball.y).toBeCloseTo(b.ball.y, 8);
    for (let i = 0; i < a.players.length; i++) {
      expect(a.players[i].x).toBeCloseTo(b.players[i].x, 8);
      expect(a.players[i].y).toBeCloseTo(b.players[i].y, 8);
    }
  });
});

describe('sim v0.1: пас, удар с зарядом, подкат', () => {
  it('человек отдаёт пас с кикоффа и управление переходит на партнёра', () => {
    const s = createMatch({ seed: 1 });
    seconds(s, KICKOFF_TIME + 0.05);
    expect(s.restart?.type).toBe('kickoff');
    const kicker = s.active;
    step(s, { ...emptyInput(), pass: true });
    expect(s.restart).toBeNull();
    expect(s.ball.owner).toBeNull();
    expect(Math.hypot(s.ball.vx, s.ball.vy)).toBeGreaterThan(6);
    expect(s.stats.passCount[0]).toBe(1);
    expect(s.passTarget).not.toBeNull();
    expect(s.active).not.toBe(kicker);
    expect(s.active).toBe(s.passTarget);
    expect(s.events.some((e) => e.type === 'pass' && e.team === 0)).toBe(true);
  });

  it('удар заряжается при удержании и летит сильнее с большим зарядом', () => {
    const s1 = startLive(3);
    // ставим активного игрока у мяча
    const p = s1.players[s1.active];
    p.x = PITCH_CX - 1;
    p.y = PITCH_CY;
    p.dirX = 1;
    p.dirY = 0;

    // короткий заряд: 6 тиков; подальше от соперников, чтобы не отобрали мяч
    p.x = 7;
    p.y = PITCH_CY;
    s1.ball.x = 8;
    s1.ball.y = PITCH_CY;
    advance(s1, 6, { ...emptyInput(), shoot: true });
    expect(s1.charging).toBe(true);
    expect(s1.charge).toBeGreaterThan(0.05);
    const midCharge = s1.charge;
    step(s1, emptyInput()); // отпустили
    expect(s1.charging).toBe(false);
    const speedWeak = Math.hypot(s1.ball.vx, s1.ball.vy);
    expect(s1.stats.shots[0]).toBe(1);
    expect(s1.events.some((e) => e.type === 'shot')).toBe(true);

    const s2 = startLive(3);
    const p2 = s2.players[s2.active];
    p2.x = 7;
    p2.y = PITCH_CY;
    p2.dirX = 1;
    p2.dirY = 0;
    s2.ball.x = 8;
    s2.ball.y = PITCH_CY;
    advance(s2, Math.round(0.85 / FIXED_DT), { ...emptyInput(), shoot: true });
    expect(s2.charge).toBeGreaterThan(0.95);
    step(s2, emptyInput());
    const speedStrong = Math.hypot(s2.ball.vx, s2.ball.vy);
    expect(speedStrong).toBeGreaterThan(speedWeak + 3);
    expect(midCharge).toBeLessThan(0.4);
  });

  it('подкат тратит выносливость, даёт инерцию и восстановление', () => {
    const s = startLive(5);
    const p = s.players[s.active];
    p.x = 20;
    p.y = 20;
    p.dirX = 1;
    p.dirY = 0;
    const before = { x: p.x, y: p.y, stamina: p.stamina };
    step(s, { ...emptyInput(), slide: true });
    expect(p.slideTimer).toBeGreaterThan(0);
    expect(p.stamina).toBeLessThan(before.stamina);
    seconds(s, 0.25);
    expect(p.x).toBeGreaterThan(before.x + 1);
    seconds(s, 0.3);
    expect(p.slideTimer).toBe(0);
    expect(p.recoverTimer).toBeGreaterThan(0);
    // во время восстановления игрок не может мгновенно бежать
    step(s, { ...emptyInput(), moveX: -1, moveY: 0, sprint: true });
    expect(p.slideCooldown).toBeGreaterThan(0);
  });

  it('рывок тратит выносливость и снижает скорость при усталости', () => {
    const s = startLive(9);
    const p = s.players[s.active];
    for (const q of s.players) {
      if (q.id === p.id) continue;
      q.x = 52 + (q.id % 4) * 1.5;
      q.y = 3 + (q.id % 6) * 6.5;
      q.vx = 0;
      q.vy = 0;
    }
    p.x = 10;
    p.y = 20;
    s.switchCooldown = 999;
    const inp: InputFrame = { ...emptyInput(), moveX: 1, moveY: 0, sprint: true };
    seconds(s, 1.2, inp);
    expect(p.stamina).toBeLessThan(90);
    expect(p.x).toBeGreaterThan(13);
    p.stamina = 0;
    p.x = 10;
    p.y = 20;
    p.vx = 0;
    p.vy = 0;
    s.active = p.id;
    s.switchCooldown = 999;
    seconds(s, 1.5, { ...emptyInput(), moveX: 1, moveY: 0 });
    const tiredSpeed = Math.hypot(p.vx, p.vy);
    p.stamina = 100;
    p.x = 10;
    p.y = 20;
    p.vx = 0;
    p.vy = 0;
    s.active = p.id;
    s.switchCooldown = 999;
    seconds(s, 1.5, { ...emptyInput(), moveX: 1, moveY: 0 });
    const freshSpeed = Math.hypot(p.vx, p.vy);
    expect(tiredSpeed).toBeLessThan(freshSpeed);
  });
});

describe('sim v0.1: правила и физика мяча', () => {
  it('мяч за боковой линией — аут ногой сопернику, с ограничением дистанции', () => {
    const s = startLive(11);
    s.ball.x = 30;
    s.ball.y = 0.4;
    s.ball.vx = 0;
    s.ball.vy = -8;
    s.ball.lastTouchTeam = 0;
    const nearOpp = s.players[7 + 1];
    nearOpp.x = 30;
    nearOpp.y = 2.0;
    const otherOpp = s.players[7 + 2];
    otherOpp.x = 33;
    otherOpp.y = 1.2;
    let guard = 0;
    while (!s.restart && guard++ < 120) step(s);
    expect(s.restart?.type).toBe('kickin');
    expect(s.restart?.team).toBe(1);
    expect(s.restart?.y).toBeLessThan(0.5);
    seconds(s, 0.5);
    const d = Math.hypot(otherOpp.x - s.ball.x, otherOpp.y - s.ball.y);
    expect(d).toBeGreaterThanOrEqual(2.35);
    expect(Math.hypot(s.ball.vx, s.ball.vy)).toBe(0);
  });

  it('гол засчитывается, мяч возвращается к центру, гол забившей команде не засчитывается', () => {
    const s = startLive(13);
    s.ball.x = FIELD_W - 0.1;
    s.ball.y = PITCH_CY + 2.7;
    s.ball.vx = 10;
    s.ball.vy = 0;
    s.ball.lastTouchTeam = 0;
    s.ball.lastTouchPlayer = s.active;
    let guard = 0;
    while (s.phase !== 'goal' && guard++ < 120) step(s);
    expect(s.phase).toBe('goal');
    expect(s.score).toEqual([1, 0]);
    expect(s.lastGoal?.team).toBe(0);
    expect(s.events.some((e) => e.type === 'goal')).toBe(true);
    seconds(s, GOAL_CELEBRATION + 0.1);
    expect(s.phase).toBe('kickoff');
    expect(s.kickoffTeam).toBe(1);
    expect(s.ball.x).toBeCloseTo(PITCH_CX);
    expect(s.ball.y).toBeCloseTo(PITCH_CY);
    // гол в свои ворота
    const s2 = startLive(14);
    s2.ball.x = 0.1;
    s2.ball.y = PITCH_CY + 2.7;
    s2.ball.vx = -10;
    s2.ball.vy = 0;
    s2.ball.lastTouchTeam = 0;
    s2.ball.lastTouchPlayer = s2.active;
    guard = 0;
    while (s2.phase !== 'goal' && guard++ < 120) step(s2);
    expect(s2.phase).toBe('goal');
    expect(s2.score).toEqual([0, 1]);
    expect(s2.lastGoal?.ownGoal).toBe(true);
  });

  it('удар в штангу отскакивает (restitution)', () => {
    const s = startLive(17);
    s.ball.x = FIELD_W - 0.8;
    s.ball.y = PITCH_CY - GOAL_HALF;
    s.ball.vx = 9;
    s.ball.vy = 0;
    s.ball.lastTouchTeam = 0;
    let guard = 0;
    while (!s.events.some((e) => e.type === 'post') && guard++ < 60) step(s);
    expect(s.events.some((e) => e.type === 'post')).toBe(true);
    expect(s.ball.vx).toBeLessThan(0);
    expect(s.phase).toBe('playing');
  });

  it('вратарь ловит/парирует медленный удар по центру и не является стеной для дальних углов', () => {
    // медленные мячи прямо в створ: вратарь должен ловить/парировать
    let savedSeeds = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const t = startLive(seed);
      t.ball.x = 12;
      t.ball.y = PITCH_CY;
      t.ball.vx = -9;
      t.ball.vy = 0;
      t.ball.lastTouchTeam = 1;
      advance(t, 90);
      if (t.stats.saves[0] >= 1) savedSeeds++;
    }
    expect(savedSeeds).toBeGreaterThanOrEqual(9);

    // быстрые удары в угол из-под штрафной: часть должна забиваться, часть — отражаться
    let goals = 0;
    for (let seed = 1; seed <= 24; seed++) {
      const t = startLive(seed);
      t.players[7].x = FIELD_W - 1.0;
      t.players[7].y = PITCH_CY;
      t.ball.x = FIELD_W - 9;
      t.ball.y = PITCH_CY - 2.7;
      t.ball.vx = 22;
      t.ball.vy = 0;
      t.ball.lastTouchTeam = 0;
      let g = 0;
      while (t.phase !== 'goal' && g++ < 70) step(t);
      if (t.phase === 'goal') goals++;
    }
    expect(goals).toBeGreaterThan(0);
    expect(goals).toBeLessThan(24);
  });

  it('мяч за лицевой линией мимо ворот — удар от ворот вратарю защищающейся команды', () => {
    const s = startLive(23);
    s.ball.x = FIELD_W - 0.5;
    s.ball.y = 5;
    s.ball.vx = 12;
    s.ball.vy = 0;
    s.ball.lastTouchTeam = 0;
    let guard = 0;
    while (!s.restart && guard++ < 60) step(s);
    expect(s.restart?.type).toBe('goalkick');
    expect(s.restart?.team).toBe(1);
    expect(s.restart?.taker).toBe(7);
  });
});

describe('sim v0.1: таймы и завершение', () => {
  it('2 тайма по halfDuration, перерыв и финальный свисток', () => {
    const s = createMatch({ seed: 31, halfDuration: 1 });
    seconds(s, KICKOFF_TIME + 0.05);
    expect(s.phase).toBe('playing');
    // стартуем игру пасом
    step(s, { ...emptyInput(), pass: true });
    let guard = 0;
    while (s.phase !== 'halftime' && guard++ < 1500) step(s);
    expect(s.phase).toBe('halftime');
    expect(s.events.some((e) => e.type === 'half_end' && e.half === 1)).toBe(true);
    seconds(s, HALFTIME_BREAK + 0.1);
    expect(s.half).toBe(2);
    expect(s.phase).toBe('kickoff');
    expect(s.kickoffTeam).toBe(1);
    seconds(s, KICKOFF_TIME + 0.05);
    expect(s.phase).toBe('playing');
    // кикофф 2-го тайма разыгрывает ИИ
    guard = 0;
    while (s.phase === 'kickoff' && guard++ < 300) step(s);
    expect(s.phase).toBe('playing');
    expect(s.events.some((e) => e.type === 'kickoff' && e.team === 1)).toBe(true);
    guard = 0;
    while (s.phase !== 'ended' && guard++ < 2000) step(s);
    expect(s.phase).toBe('ended');
    expect(s.events.some((e) => e.type === 'match_end')).toBe(true);
  });

  it('если игрок не разыгрывает кикофф, через пару секунд мяч разыгрывает партнёр (защита от зависания)', () => {
    const s = createMatch({ seed: 5 });
    seconds(s, KICKOFF_TIME + 0.05);
    expect(s.restart?.type).toBe('kickoff');
    expect(s.restart?.team).toBe(0);
    const timeAtStart = s.halfTimeLeft;
    seconds(s, 1.0);
    expect(s.restart?.type).toBe('kickoff');
    expect(s.halfTimeLeft).toBe(timeAtStart);
    seconds(s, 2.2);
    expect(s.restart).toBeNull();
    expect(s.stats.passCount[0]).toBe(1);
    expect(Math.hypot(s.ball.vx, s.ball.vy)).toBeGreaterThan(5);
  });

  it('вратарь ИИ защищён от отбора, пока держит мяч, и сам вводит его в игру', () => {
    const s = startLive(41);
    const gk = s.players[TEAM_SIZE]; // вратарь соперника (ИИ)
    s.ball.x = gk.x - 0.7;
    s.ball.y = gk.y;
    s.ball.vx = 0;
    s.ball.vy = 0;
    s.ball.owner = gk.id;
    s.ball.ownerTime = 0;
    gk.gkHoldTimer = 1.2;
    // два соперника вплотную к вратарю
    const opp1 = s.players[5];
    opp1.x = gk.x - 0.95;
    opp1.y = gk.y;
    opp1.vx = 0;
    opp1.vy = 0;
    const opp2 = s.players[4];
    opp2.x = gk.x - 0.2;
    opp2.y = gk.y + 0.9;
    opp2.vx = 0;
    opp2.vy = 0;
    advance(s, 30);
    expect(s.ball.owner).toBe(gk.id);
    expect(gk.gkHoldTimer).toBeGreaterThan(0);
    // через ~1 секунду вратарь ИИ вводит мяч в игру
    advance(s, 70);
    expect(s.ball.owner).not.toBe(gk.id);
  });

  it('наш вратарь ловит мяч и ждёт ввода игроком: сам не выбивает', () => {
    let caught = false;
    for (let seed = 1; seed <= 30 && !caught; seed++) {
      const s = startLive(seed);
      const gk = s.players[0];
      gk.x = 1.0;
      gk.y = PITCH_CY;
      s.ball.x = 12;
      s.ball.y = PITCH_CY;
      s.ball.vx = -9;
      s.ball.vy = 0;
      s.ball.owner = null;
      s.ball.lastTouchTeam = 1;
      let guard = 0;
      while (guard++ < 240 && s.phase === 'playing' && s.ball.owner !== gk.id) step(s);
      if (s.ball.owner !== gk.id) continue;
      caught = true;
      expect(gk.gkHoldTimer).toBe(0);
      expect(s.active).toBe(gk.id);
      // вратарь сам не вводит мяч, даже если игрок ничего не нажимает
      advance(s, 180);
      expect(s.ball.owner).toBe(gk.id);
      expect(s.active).toBe(gk.id);
      // игрок нажимает пас — вратарь отдаёт передачу
      const passesBefore = s.stats.passCount[0];
      step(s, { ...emptyInput(), pass: true });
      expect(s.ball.owner).toBeNull();
      expect(s.stats.passCount[0]).toBe(passesBefore + 1);
      expect(s.active).not.toBe(gk.id);
    }
    expect(caught).toBe(true);
  });

  it('наш вратарь выбивает мяч по удержанию удара', () => {
    const s = startLive(44);
    const gk = s.players[0];
    s.ball.x = gk.x + 0.7;
    s.ball.y = gk.y;
    s.ball.vx = 0;
    s.ball.vy = 0;
    s.ball.owner = gk.id;
    s.ball.ownerTime = 0;
    s.ball.lastTouchTeam = 0;
    gk.gkHoldTimer = 0;
    gk.dirX = 1;
    gk.dirY = 0;
    s.active = gk.id;
    s.switchCooldown = 0.3;
    s.charging = false;
    s.charge = 0;
    advance(s, 30, { ...emptyInput(), shoot: true });
    expect(s.charging).toBe(true);
    step(s, emptyInput());
    expect(s.ball.owner).toBeNull();
    expect(s.stats.shots[0]).toBe(1);
    expect(Math.hypot(s.ball.vx, s.ball.vy)).toBeGreaterThan(10);
    expect(s.active).not.toBe(gk.id);
  });

  it('партнёры в атаке расходятся по ширине и глубине, не толпятся у мяча', () => {
    const s = startLive(51);
    // изолируем атаку: соперников убираем к их воротам
    for (let i = 7; i < s.players.length; i++) {
      const opp = s.players[i];
      opp.x = 54 + (i % 3) * 1.2;
      opp.y = 6 + (i - 7) * 4.5;
      opp.vx = 0;
      opp.vy = 0;
    }
    const active = s.players[s.active];
    active.x = PITCH_CX;
    active.y = PITCH_CY;
    s.ball.owner = active.id;
    s.ball.ownerTime = 1;
    s.ball.x = active.x + 0.8;
    s.ball.y = active.y;
    advance(s, 150);
    const mates = s.players.filter((p) => p.team === 0 && p.role !== 'GK' && p.id !== s.active);
    expect(mates).toHaveLength(5);
    let minPair = Infinity;
    for (let i = 0; i < mates.length; i++) {
      for (let j = i + 1; j < mates.length; j++) {
        minPair = Math.min(minPair, Math.hypot(mates[i].x - mates[j].x, mates[i].y - mates[j].y));
      }
      expect(Math.hypot(mates[i].x - s.ball.x, mates[i].y - s.ball.y)).toBeGreaterThan(3.5);
    }
    const ys = mates.map((m) => m.y);
    const spreadY = Math.max(...ys) - Math.min(...ys);
    expect(minPair).toBeGreaterThan(4);
    expect(spreadY).toBeGreaterThan(12);
    const ahead = mates.filter((m) => m.x > s.ball.x + 4).length;
    expect(ahead).toBeGreaterThanOrEqual(1);
  });

  it('уровни сложности: по умолчанию средний, скорость ИИ растёт от лёгкого к сложному', () => {
    expect(createMatch().difficulty).toBe('medium');
    expect(createMatch({ difficulty: 'easy' }).difficulty).toBe('easy');
    const speeds = (['easy', 'medium', 'hard'] as Difficulty[]).map((diff) => {
      const s = startLive(73, diff);
      const p = s.players[TEAM_SIZE + 6];
      for (const o of s.players) {
        if (o.id === p.id) continue;
        o.x = o.team === 1 ? 52 : 6;
        o.y = 5 + (o.id % 6) * 4;
        o.vx = 0;
        o.vy = 0;
      }
      p.x = 30;
      p.y = 20;
      p.vx = 0;
      p.vy = 0;
      p.stamina = 100;
      s.ball.x = 30.5;
      s.ball.y = 20;
      s.ball.vx = 0;
      s.ball.vy = 0;
      s.ball.owner = p.id;
      s.ball.ownerTime = 0;
      // не даём ИИ принять решение о пасе/ударе — меряем только скорость бега с мячом
      for (let t = 0; t < 30; t++) {
        p.aiTimer = 999;
        step(s);
      }
      return Math.hypot(p.vx, p.vy);
    });
    expect(speeds[0]).toBeLessThan(speeds[1]);
    expect(speeds[1]).toBeLessThan(speeds[2]);
  });

  it('досрочное завершение матча из паузы', () => {
    const s = createMatch();
    seconds(s, KICKOFF_TIME + 0.05);
    abandonMatch(s);
    expect(s.phase).toBe('ended');
    expect(s.events.some((e) => e.type === 'match_end')).toBe(true);
  });

  it('полный матч с ботом-игроком завершается без NaN и ошибок', () => {
    const s = createMatch({ seed: 99 });
    let tick = 0;
    while (s.phase !== 'ended' && tick < 20000) {
      const active = s.players[s.active];
      const input: InputFrame = { ...emptyInput() };
      const restartForHuman =
        s.restart !== null && s.restart.team === 0 && s.restart.taker === s.active;
      if (restartForHuman && s.restart) {
        const dx = s.ball.x - active.x;
        const dy = s.ball.y - active.y;
        const d = Math.hypot(dx, dy);
        if (d > 1.1) {
          input.moveX = dx / d;
          input.moveY = dy / d;
          input.sprint = d > 2.5;
        } else {
          input.pass = true;
        }
      } else {
        input.moveX = 1;
        input.moveY = Math.max(-1, Math.min(1, (PITCH_CY - active.y) * 0.2));
        input.sprint = tick % 180 < 80;
        input.pass = tick % 53 === 0;
        input.through = tick % 211 === 0;
        input.shoot = active.x > FIELD_W - 20 && tick % 140 < 45;
        input.slide = tick % 317 === 0;
        input.switch = tick % 401 === 0;
        input.tactic = tick === 700;
      }
      step(s, input);
      tick++;
    }
    expect(s.phase).toBe('ended');
    expect(tick).toBeLessThan(20000);
    for (const p of s.players) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(p.x).toBeGreaterThan(0);
      expect(p.y).toBeGreaterThan(0);
    }
    expect(Number.isFinite(s.ball.x)).toBe(true);
    expect(s.elapsed).toBeGreaterThan(2 * HALF_DURATION - 2);
    expect(s.ball.y).toBeLessThan(FIELD_H + 3);
    expect(s.ball.x).toBeLessThan(FIELD_W + 3);
    expect(BALL_RADIUS).toBeLessThan(GOAL_HALF);
  });

  it('skipKickoff helper выводит на живую игру', () => {
    const s = createMatch({ seed: 3 });
    skipKickoff(s);
    expect(s.restart).toBeNull();
    expect(s.phase).toBe('playing');
  });
});

describe('sim v0.2: фолы, стандарты, прицел и тренировка', () => {
  it('мяч за лицевой от защищающихся — угловой с угла поля', () => {
    const s = startLive(101);
    s.ball.x = FIELD_W - 0.5;
    s.ball.y = 5;
    s.ball.vx = 12;
    s.ball.vy = 0;
    s.ball.owner = null;
    s.ball.lastTouchTeam = 1;
    let guard = 0;
    while (s.phase !== 'setpiece' && guard++ < 60) step(s);
    expect(s.phase).toBe('setpiece');
    expect(s.restart?.type).toBe('corner');
    expect(s.restart?.team).toBe(0);
    expect(s.restart?.y).toBeLessThan(1);
    expect(s.events.some((e) => e.type === 'setpiece' && e.piece === 'corner')).toBe(true);
    seconds(s, 1.15);
    expect(s.phase).toBe('playing');
    expect(s.restart?.type).toBe('corner');
    expect(s.active).toBe(s.restart?.taker);
  });

  it('промах подкатом — свисток, штрафной нашей команде со стенкой из 3 игроков', () => {
    const s = startLive(102);
    s.restart = null;
    const active = s.players[s.active];
    active.x = 30;
    active.y = 20;
    active.vx = 0;
    active.vy = 0;
    s.ball.x = 10;
    s.ball.y = 10;
    s.ball.vx = 0;
    s.ball.vy = 0;
    s.ball.owner = null;
    for (const p of s.players) {
      if (p.id === s.active || p.id === 0) continue;
      p.x = 50;
      p.y = 5 + (p.id % 5) * 6;
      p.vx = 0;
      p.vy = 0;
    }
    const slider = s.players[13];
    slider.x = 31.0;
    slider.y = 20;
    slider.vx = -9;
    slider.vy = 0;
    slider.slideTimer = 0.4;
    slider.slideDirX = -1;
    slider.slideDirY = 0;
    slider.slideWon = false;
    slider.slideHit = false;
    step(s);
    const r = s.restart as Restart | null;
    expect(s.phase).toBe('setpiece');
    expect(r?.type).toBe('freekick');
    expect(r?.team).toBe(0);
    expect(s.events.some((e) => e.type === 'foul' && e.kind === 'slide' && e.team === 1)).toBe(
      true,
    );
    const wall = s.players.filter((p) => {
      if (p.team !== 1 || p.role === 'GK') return false;
      const d = Math.hypot(p.x - s.ball.x, p.y - s.ball.y);
      return d > 2.5 && d < 6.0 && Math.abs(p.y - PITCH_CY) < 2.5;
    });
    expect(wall.length).toBe(3);
    seconds(s, 1.4);
    const r2 = s.restart as Restart | null;
    expect(s.phase).toBe('playing');
    expect(r2?.type).toBe('freekick');
    expect(s.active).toBe(r2?.taker);
    // Игрок бьёт со штрафного с зарядом
    advance(s, 30, { ...emptyInput(), shoot: true });
    expect(s.charging).toBe(true);
    step(s, emptyInput());
    expect(s.stats.shots[0]).toBeGreaterThanOrEqual(1);
    expect(s.restart).toBeNull();
  });

  it('игра рукой упрощённо: иногда фиксируется фол и штрафной', () => {
    let found = false;
    for (let seed = 1; seed <= 60 && !found; seed++) {
      const s = startLive(seed);
      for (const p of s.players) {
        if (p.id === s.active || p.role === 'GK') continue;
        p.x = 52;
        p.y = 5 + (p.id % 6) * 5;
        p.vx = 0;
        p.vy = 0;
      }
      const def = s.players[8]; // полевой соперника
      def.x = FIELD_W - 13.5;
      def.y = PITCH_CY;
      s.ball.x = FIELD_W - 14;
      s.ball.y = PITCH_CY;
      s.ball.vx = 18;
      s.ball.vy = 0;
      s.ball.owner = null;
      s.ball.kickType = 'shot';
      s.ball.handChecked = false;
      s.ball.lastTouchTeam = 0;
      s.ball.lastTouchPlayer = s.active;
      step(s);
      if (s.phase === 'setpiece' && s.restart?.type === 'freekick' && s.restart.team === 0) {
        expect(s.events.some((e) => e.type === 'foul' && e.kind === 'handball')).toBe(true);
        found = true;
      }
    }
    expect(found).toBe(true);
  });

  it('прицел: удар без подправки целится в угол подальше от вратаря', () => {
    const s = startLive(103);
    const gk = s.players[TEAM_SIZE];
    gk.x = FIELD_W - 1.0;
    gk.y = PITCH_CY;
    for (const p of s.players) {
      if (p.team === 1 && p.role !== 'GK') {
        p.x = FIELD_W + 16;
        p.y = 8;
      }
    }
    const active = s.players[s.active];
    active.x = FIELD_W - 12;
    active.y = PITCH_CY;
    active.dirX = 1;
    active.dirY = 0;
    active.vx = 0;
    active.vy = 0;
    s.ball.x = active.x + 0.82;
    s.ball.y = active.y;
    s.ball.vx = 0;
    s.ball.vy = 0;
    s.ball.owner = active.id;
    s.ball.ownerTime = 1;
    advance(s, 20, { ...emptyInput(), shoot: true });
    expect(s.charging).toBe(true);
    expect(Math.abs(s.aimY)).toBeGreaterThan(0.1);
    expect(s.aimX).toBeGreaterThan(0.5);
    step(s, emptyInput());
    expect(s.ball.vx).toBeGreaterThan(5);
    expect(Math.abs(s.ball.vy)).toBeGreaterThan(1);
  });

  it('тренировка: мяч у игрока, часы стоят, соперники за полем; гол возвращает мяч', () => {
    const s = createTraining({ seed: 201 });
    expect(s.training).toBe(true);
    expect(s.phase).toBe('playing');
    expect(s.ball.owner).toBe(s.active);
    expect(s.players[s.active].role).not.toBe('GK');
    const t0 = s.halfTimeLeft;
    advance(s, 60);
    expect(s.halfTimeLeft).toBe(t0);
    // забиваем гол — после празднования мяч снова у нашего игрока
    s.ball.owner = null;
    s.ball.x = FIELD_W - 0.1;
    s.ball.y = PITCH_CY + 2.7;
    s.ball.vx = 12;
    s.ball.vy = 0;
    s.ball.kickType = 'shot';
    s.ball.lastTouchTeam = 0;
    let guard = 0;
    while (s.phase !== 'goal' && guard++ < 40) step(s);
    expect(s.score[0]).toBe(1);
    seconds(s, 1.3);
    expect(s.phase).toBe('playing');
    expect(s.ball.owner).toBe(s.active);
    expect(s.score[0]).toBe(1);
  });

  it('одно касание: пас и удар сходу по летящему мячу', () => {
    // пас сходу
    const s = startLive(301);
    s.restart = null;
    for (const p of s.players) {
      if (p.id === s.active) continue;
      p.x = p.team === 1 ? 54 : 8 + (p.id % 4) * 2;
      p.y = 5 + (p.id % 5) * 6;
      p.vx = 0;
      p.vy = 0;
    }
    const p = s.players[s.active];
    p.x = 30;
    p.y = 20;
    p.dirX = 1;
    p.dirY = 0;
    s.ball.x = 26.5;
    s.ball.y = 20;
    s.ball.vx = 9;
    s.ball.vy = 0;
    s.ball.owner = null;
    s.passTimer = 0;
    s.passTarget = null;
    let passed = false;
    for (let i = 0; i < 40; i++) {
      step(s, { ...emptyInput(), pass: i === 0, moveX: 1 });
      if (s.stats.passCount[0] > 0) {
        passed = true;
        expect(s.events.some((e) => e.type === 'pass' && e.player === p.id)).toBe(true);
        break;
      }
    }
    expect(passed).toBe(true);
    expect(s.active).not.toBe(p.id);

    // удар сходу
    const t = startLive(302);
    t.restart = null;
    for (const q of t.players) {
      if (q.id === t.active) continue;
      q.x = q.team === 1 ? 56 : 8;
      q.y = 4 + (q.id % 5) * 7;
      q.vx = 0;
      q.vy = 0;
    }
    const a = t.players[t.active];
    a.x = FIELD_W - 11;
    a.y = PITCH_CY;
    a.dirX = 1;
    a.dirY = 0;
    t.players[TEAM_SIZE].x = FIELD_W - 1;
    t.players[TEAM_SIZE].y = PITCH_CY;
    t.ball.x = a.x - 3.2;
    t.ball.y = PITCH_CY;
    t.ball.vx = 9;
    t.ball.vy = 0;
    t.ball.owner = null;
    let shot = false;
    for (let i = 0; i < 50; i++) {
      step(t, { ...emptyInput(), shoot: !shot && i === 0 });
      if (t.stats.shots[0] > 0) {
        shot = true;
        break;
      }
    }
    expect(shot).toBe(true);
  });

  it('тренировка: мяч в ауте возвращается игроку, без ИИ-пасов в никуда', () => {
    const s = createTraining({ seed: 203 });
    const activeId = s.active;
    s.ball.owner = null;
    s.ball.x = 30;
    s.ball.y = 0.2;
    s.ball.vx = 0;
    s.ball.vy = -8;
    s.ball.lastTouchTeam = 0;
    let guard = 0;
    while (!s.events.some((e) => e.type === 'training_reset') && guard++ < 30) step(s);
    expect(s.events.some((e) => e.type === 'training_reset')).toBe(true);
    expect(s.phase).toBe('playing');
    expect(s.ball.owner).toBe(activeId);
    expect(s.ball.y).toBeCloseTo(PITCH_CY, 1);
    expect(s.restart).toBeNull();
  });

  it('забегание по O: партнёр делает рывок, пас на ход ищет его; пасовавший уходит в ширину', () => {
    const s = startLive(401);
    s.restart = null;
    for (const p of s.players) {
      if (p.id === s.active) continue;
      p.x = p.team === 1 ? 55 : 12;
      p.y = 5 + (p.id % 6) * 5;
      p.vx = 0;
      p.vy = 0;
    }
    const active = s.players[s.active];
    active.x = 30;
    active.y = 20;
    active.dirX = 1;
    active.dirY = 0;
    s.players[5].x = 36;
    s.players[5].y = 12;
    s.players[4].x = 38;
    s.players[4].y = 28;
    s.ball.x = 30.8;
    s.ball.y = 20;
    s.ball.vx = 0;
    s.ball.vy = 0;
    s.ball.owner = active.id;
    s.ball.ownerTime = 1;
    step(s, { ...emptyInput(), run: true });
    const runner = s.players.find((p) => p.team === 0 && p.runTimer > 0);
    expect(runner).toBeTruthy();
    expect(s.events.some((e) => e.type === 'run')).toBe(true);
    expect(s.runCooldown).toBeGreaterThan(0);
    step(s, { ...emptyInput(), through: true, moveX: 1 });
    expect(s.passTarget).toBe(runner?.id);
    expect(active.passSupportTimer).toBeGreaterThan(0);
  });

  it('оборона: L отбирает мяч у соперника, а в тренировке обороны есть манекен с мячом', () => {
    let won = false;
    for (let seed = 1; seed <= 30 && !won; seed++) {
      const s = startLive(seed);
      for (const q of s.players) {
        if (q.id === s.active) continue;
        q.x = 50;
        q.y = 5 + (q.id % 5) * 6;
        q.vx = 0;
        q.vy = 0;
      }
      const opp = s.players[TEAM_SIZE + 5];
      opp.x = 30.5;
      opp.y = PITCH_CY;
      opp.dirX = -1;
      opp.dirY = 0;
      const active = s.players[s.active];
      active.x = 29;
      active.y = PITCH_CY;
      s.ball.x = opp.x - 0.8;
      s.ball.y = PITCH_CY;
      s.ball.vx = 0;
      s.ball.vy = 0;
      s.ball.owner = opp.id;
      s.ball.ownerTime = 1;
      s.shootWasDown = false;
      step(s, { ...emptyInput(), shoot: true });
      if (s.events.some((e) => e.type === 'tackle' && e.team === 0 && e.won)) {
        won = true;
        expect(s.ball.owner).not.toBe(opp.id);
      }
    }
    expect(won).toBe(true);

    const t = createTraining({ seed: 501 });
    startTrainingDefense(t);
    const dummy = t.players[TEAM_SIZE + 5];
    expect(t.ball.owner).toBe(dummy.id);
    expect(t.players[t.active].team).toBe(0);
    expect(t.trainingDefenseCountdown).toBeGreaterThan(2);
    const dummyStartX = dummy.x;
    advance(t, 60);
    expect(dummy.x).toBeCloseTo(dummyStartX, 2);
    seconds(t, 2.6);
    expect(t.trainingDefenseCountdown).toBe(0);
    let tackled = false;
    for (let i = 0; i < 900 && !tackled; i++) {
      const act = t.players[t.active];
      const dx = t.ball.x - act.x;
      const dy = t.ball.y - act.y;
      const dist = Math.hypot(dx, dy) || 1;
      step(t, {
        ...emptyInput(),
        moveX: dist > 1.15 ? dx / dist : 0,
        moveY: dist > 1.15 ? dy / dist : 0,
        sprint: dist > 2.2,
        shoot: i % 2 === 0,
      });
      if (t.events.some((e) => e.type === 'tackle' && e.team === 0 && e.won)) tackled = true;
    }
    expect(tackled).toBe(true);
    expect(t.players[TEAM_SIZE + 5].x).toBeLessThan(PITCH_CX + 2.5);
  });

  it('тренировка: угловой и пенальти ставятся отдельно', () => {
    const a = createTraining({ seed: 502 });
    startTrainingCorner(a, 0);
    expect(a.phase).toBe('setpiece');
    expect(a.restart?.type).toBe('corner');
    expect(a.ball.x).toBeGreaterThan(FIELD_W - 1);
    const b = createTraining({ seed: 503 });
    startTrainingPenalty(b);
    expect(b.phase).toBe('setpiece');
    expect(b.restart?.type).toBe('freekick');
    expect(Math.abs(b.ball.x - (FIELD_W - 8))).toBeLessThan(0.01);
  });

  it('тренировка: варианты точек штрафного различаются', () => {
    const a = createTraining({ seed: 204 });
    const b = createTraining({ seed: 204 });
    startTrainingFreekick(a, 0);
    startTrainingFreekick(b, 1);
    expect(Math.hypot(a.ball.x - b.ball.x, a.ball.y - b.ball.y)).toBeGreaterThan(2);
  });

  it('тренировка: штрафной со стенкой ставится по команде', () => {
    const s = createTraining({ seed: 202 });
    startTrainingFreekick(s);
    expect(s.phase).toBe('setpiece');
    expect(s.restart?.type).toBe('freekick');
    expect(s.restart?.team).toBe(0);
    const wall = s.players.filter((p) => p.team === 1 && p.role !== 'GK' && p.x < FIELD_W);
    expect(wall.length).toBe(3);
    seconds(s, 1.5);
    expect(s.phase).toBe('playing');
    expect(s.active).toBe(s.restart?.taker);
  });

  it('J контекстная: при владении — навес в штрафную, при обороне — подкат', () => {
    const s = startLive(601);
    s.restart = null;
    for (const q of s.players) {
      if (q.id === s.active) continue;
      q.x = q.team === 1 ? 54 : 12;
      q.y = 5 + (q.id % 5) * 6;
      q.vx = 0;
      q.vy = 0;
    }
    const p = s.players[s.active];
    p.x = 30;
    p.y = 20;
    p.dirX = 1;
    p.dirY = 0;
    const mate = s.players[5];
    mate.x = 46;
    mate.y = 15;
    s.ball.x = 30.8;
    s.ball.y = 20;
    s.ball.vx = 0;
    s.ball.vy = 0;
    s.ball.owner = p.id;
    s.ball.ownerTime = 1;
    step(s, { ...emptyInput(), slide: true });
    expect(p.slideTimer).toBe(0);
    expect(s.events.some((e) => e.type === 'pass' && e.cross === true)).toBe(true);
    expect(s.ball.overWallTimer).toBeGreaterThan(0.2);
    expect(s.ball.owner).toBeNull();
    expect(s.active).toBe(p.id); // управление остаётся на пасующем, адресат бежит сам
    expect(Math.abs(s.ball.vy)).toBeGreaterThan(2); // навес в сторону штанги
    // Партнёры делают рывки в штрафную под навес
    const boxRunners = s.players.filter((q) => q.team === 0 && q.crossRunTimer > 0);
    expect(boxRunners.length).toBeGreaterThanOrEqual(2);
    const r0 = boxRunners[0];
    const d0 = Math.hypot(r0.crossRunX - r0.x, r0.crossRunY - r0.y);
    for (let i = 0; i < 40; i++) step(s);
    const d1 = Math.hypot(r0.crossRunX - r0.x, r0.crossRunY - r0.y);
    expect(d1).toBeLessThan(d0);

    const d = startLive(602);
    d.restart = null;
    const opp = d.players[TEAM_SIZE + 5];
    opp.x = 30;
    opp.y = 20;
    const act = d.players[d.active];
    act.x = 27.5;
    act.y = 20;
    act.dirX = 1;
    act.dirY = 0;
    d.ball.x = 30.8;
    d.ball.y = 20;
    d.ball.vx = 0;
    d.ball.vy = 0;
    d.ball.owner = opp.id;
    d.ball.ownerTime = 1;
    step(d, { ...emptyInput(), slide: true });
    expect(act.slideTimer).toBeGreaterThan(0);
    expect(d.events.some((e) => e.type === 'pass' && e.cross === true)).toBe(false);
  });

  it('схемы 2-2-2 / 1-3-2 / 3-1-2 / 2-1-3: состав, роли и кикофф', () => {
    const expected: Record<SchemeId, { DEF: number; MID: number; FWD: number }> = {
      '2-2-2': { DEF: 2, MID: 2, FWD: 2 },
      '1-3-2': { DEF: 1, MID: 3, FWD: 2 },
      '3-1-2': { DEF: 3, MID: 1, FWD: 2 },
      '2-1-3': { DEF: 2, MID: 1, FWD: 3 },
    };
    for (const id of Object.keys(expected) as SchemeId[]) {
      const s = createMatch({ seed: 700, scheme: id });
      expect(s.scheme).toBe(id);
      expect(FORMATIONS[id]).toHaveLength(7);
      expect(FORMATIONS[id][6].role).toBe('FWD');
      for (const team of [0, 1] as const) {
        const ps = s.players.filter((p) => p.team === team);
        expect(ps).toHaveLength(7);
        expect(ps.filter((p) => p.role === 'GK')).toHaveLength(1);
        expect(ps.filter((p) => p.role === 'DEF')).toHaveLength(expected[id].DEF);
        expect(ps.filter((p) => p.role === 'MID')).toHaveLength(expected[id].MID);
        expect(ps.filter((p) => p.role === 'FWD')).toHaveLength(expected[id].FWD);
      }
      seconds(s, KICKOFF_TIME + 0.05);
      expect(s.phase).toBe('playing');
      expect(s.restart?.type).toBe('kickoff');
      expect(s.restart?.taker).toBe(kickoffTakerIndex(0));
    }
  });

  it('характеристики «Моего игрока» ускоряют активного игрока и экономят выносливость', () => {
    const boost: PlayerStats = { speed: 10, shot: 10, pass: 10, stamina: 10 };
    const a = createTraining({ seed: 11 });
    const b = createTraining({ seed: 11, playerStats: boost });
    const inp = { ...emptyInput(), moveX: 1, sprint: true };
    for (let i = 0; i < 90; i++) {
      step(a, inp);
      step(b, inp);
    }
    const pa = a.players[a.active];
    const pb = b.players[b.active];
    expect(pb.x - pa.x).toBeGreaterThan(0.1);
    expect(pb.stamina).toBeGreaterThan(pa.stamina);
  });

  it('удар активного игрока усиливается характеристикой удара', () => {
    const shoot = (stats?: PlayerStats): number => {
      const s = createTraining({ seed: 21, playerStats: stats });
      for (let i = 0; i < 30; i++) step(s, { ...emptyInput(), shoot: true });
      step(s, emptyInput());
      return Math.hypot(s.ball.vx, s.ball.vy);
    };
    const base = shoot();
    const boosted = shoot({ speed: 1, shot: 10, pass: 1, stamina: 1 });
    expect(base).toBeGreaterThan(5);
    expect(boosted).toBeGreaterThan(base * 1.05);
  });

  it('действия игрока с мячом считаются для опыта (анти-афк)', () => {
    const s = createTraining({ seed: 12 });
    expect(s.stats.humanActions).toBe(0);
    step(s, { ...emptyInput(), pass: true });
    expect(s.stats.humanActions).toBeGreaterThan(0);
  });
});
