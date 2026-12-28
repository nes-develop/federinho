#!/usr/bin/env node
/**
 * Минимальный нагрузочный тест Federinho.
 * Использование: node scripts/loadtest.mjs [http://194.87.232.57]
 * Все тестовые данные идут с deviceId loadtest-… (is_test=true, в админке не видны).
 * После прогона удали тестовые записи:
 *   ssh ... "cd /tmp && sudo -u postgres psql -d federinho -c \"delete from events where is_test; delete from matches where is_test; delete from players where is_test;\""
 */
const BASE = process.argv[2] ?? 'http://194.87.232.57';
const STAGES = [
  { vu: 10, seconds: 5 },
  { vu: 30, seconds: 5 },
  { vu: 60, seconds: 5 },
  { vu: 100, seconds: 5 },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function oneRequest(vu) {
  const r = Math.random();
  const id = `loadtest-vu${vu % 200}-${process.pid}`;
  if (r < 0.45) {
    return { kind: 'health', res: await fetch(`${BASE}/api/health`) };
  }
  if (r < 0.7) {
    return { kind: 'static', res: await fetch(`${BASE}/`) };
  }
  if (r < 0.95) {
    const res = await fetch(`${BASE}/api/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: id,
        nickname: 'НТ',
        events: [
          { type: 'session_start', payload: { version: '0.3.0' } },
          { type: 'load_test_tick', payload: { vu } },
        ],
      }),
    });
    return { kind: 'events', res };
  }
  const res = await fetch(`${BASE}/api/matches`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      deviceId: id,
      nickname: 'НТ',
      match: {
        scoreFor: 1,
        scoreAgainst: 0,
        duration: 12,
        stadiumId: 'veb-arena',
        formation: '2-2-2',
        difficulty: 'medium',
        completed: true,
      },
    }),
  });
  return { kind: 'matches', res };
}

async function runStage({ vu, seconds }) {
  const lat = [];
  const kinds = {};
  const errors = {};
  let running = true;
  const endAt = Date.now() + seconds * 1000;
  const worker = async (n) => {
    while (running) {
      const t0 = performance.now();
      try {
        const { kind, res } = await oneRequest(n);
        await res.arrayBuffer();
        const dt = performance.now() - t0;
        lat.push(dt);
        kinds[kind] = (kinds[kind] || 0) + 1;
        if (!res.ok) errors[`${kind}:${res.status}`] = (errors[`${kind}:${res.status}`] || 0) + 1;
      } catch (e) {
        errors[`exc:${e.name}`] = (errors[`exc:${e.name}`] || 0) + 1;
      }
      await sleep(120 + Math.random() * 180);
    }
  };
  const workers = Array.from({ length: vu }, (_, i) => worker(i));
  await sleep(Math.max(100, endAt - Date.now()));
  running = false;
  await Promise.all(workers);
  lat.sort((a, b) => a - b);
  const pct = (p) => (lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * p))] : 0);
  const errCount = Object.values(errors).reduce((a, b) => a + b, 0);
  return {
    vu,
    req: lat.length,
    rps: +(lat.length / seconds).toFixed(1),
    p50: Math.round(pct(0.5)),
    p95: Math.round(pct(0.95)),
    p99: Math.round(pct(0.99)),
    max: Math.round(lat[lat.length - 1] || 0),
    errors: errCount,
    errKinds: errors,
    kinds,
  };
}

console.log('Load test:', BASE);
for (const st of STAGES) {
  const r = await runStage(st);
  console.log(JSON.stringify(r));
  await sleep(1500);
}
