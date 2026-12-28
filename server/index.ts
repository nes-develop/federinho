/**
 * Federinho — минимальный бэкенд v0.3: приём событий/матчей и админка (логин/пароль).
 * Стек: Node.js + TypeScript + PostgreSQL (pg), без тяжёлых фреймворков.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, existsSync, statfsSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { Pool } from 'pg';

const CWD = process.cwd();
const ROOT = CWD;

// Минимальная загрузка .env (без зависимостей)
function loadEnv(): void {
  for (const file of ['.env', '.env.local', join(CWD, '..', 'shared', '.env')]) {
    const p = file.includes('/') ? file : join(ROOT, file);
    if (!existsSync(p)) continue;
    for (const line of readFileSync(p, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (!m) continue;
      const key = m[1];
      let val = m[2].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = val;
    }
  }
}
loadEnv();

const PORT = Number(process.env.PORT ?? 5190);
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://localhost:5432/federinho';
const ADMIN_LOGIN = process.env.ADMIN_LOGIN ?? 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? '';
const APP_VERSION = '0.5.0';
const MAX_LEVEL = 20;
const MAX_TOTAL_XP = (() => {
  let total = 0;
  for (let k = 1; k < MAX_LEVEL; k++) total += 80 + (k - 1) * 25;
  return total;
})();

function levelFromXp(totalXp: number): number {
  let xp = Math.max(0, Math.floor(totalXp));
  let level = 1;
  while (level < MAX_LEVEL) {
    const need = 80 + (level - 1) * 25;
    if (xp < need) return level;
    xp -= need;
    level++;
  }
  return MAX_LEVEL;
}

const pool = new Pool({ connectionString: DATABASE_URL, max: 5 });

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const a = Buffer.from(hash, 'hex');
  const b = scryptSync(password, salt, 64);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function ensureSchema(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS players (
      device_id text PRIMARY KEY,
      nickname text NOT NULL DEFAULT 'Игрок',
      created_at timestamptz NOT NULL DEFAULT now(),
      last_seen timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS matches (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      player_id text REFERENCES players(device_id) ON DELETE SET NULL,
      nickname text NOT NULL DEFAULT '',
      opponent_type text NOT NULL DEFAULT 'ai',
      score_for int NOT NULL DEFAULT 0,
      score_against int NOT NULL DEFAULT 0,
      result text NOT NULL DEFAULT 'draw',
      duration real NOT NULL DEFAULT 0,
      stadium_id text NOT NULL DEFAULT 'veb-arena',
      formation text NOT NULL DEFAULT '2-2-2',
      difficulty text NOT NULL DEFAULT 'medium',
      completed boolean NOT NULL DEFAULT true,
      stats jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      is_test boolean NOT NULL DEFAULT false
    );
    CREATE TABLE IF NOT EXISTS events (
      id bigserial PRIMARY KEY,
      player_id text,
      type text NOT NULL,
      payload jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      is_test boolean NOT NULL DEFAULT false
    );
    CREATE TABLE IF NOT EXISTS admins (
      id bigserial PRIMARY KEY,
      login text UNIQUE NOT NULL,
      password_hash text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS admin_sessions (
      token text PRIMARY KEY,
      admin_id bigint REFERENCES admins(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_matches_created ON matches(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_events_player ON events(player_id);
    ALTER TABLE players ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;
    ALTER TABLE matches ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;
    ALTER TABLE events ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;
    ALTER TABLE players ADD COLUMN IF NOT EXISTS level int NOT NULL DEFAULT 1;
    ALTER TABLE players ADD COLUMN IF NOT EXISTS xp int NOT NULL DEFAULT 0;
    ALTER TABLE players ADD COLUMN IF NOT EXISTS player_stats jsonb NOT NULL DEFAULT '{}'::jsonb;
  `);
  if (ADMIN_PASSWORD) {
    const existing = await pool.query('SELECT id FROM admins WHERE login = $1', [ADMIN_LOGIN]);
    if (existing.rowCount === 0) {
      await pool.query('INSERT INTO admins (login, password_hash) VALUES ($1, $2)', [
        ADMIN_LOGIN,
        hashPassword(ADMIN_PASSWORD),
      ]);
      console.log(`Создан администратор "${ADMIN_LOGIN}" из .env`);
    }
  }
}

function sendJson(res: ServerResponse, status: number, data: unknown, headers: Record<string, string> = {}): void {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(body);
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 300_000) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      raw += chunk.toString('utf8');
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {});
      } catch {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

function cleanNickname(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, 24);
}

function cleanDeviceId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  if (id.length < 8 || id.length > 80 || !/^[a-zA-Z0-9._:-]+$/.test(id)) return null;
  return id;
}

function isTestDevice(deviceId: string): boolean {
  return /^(loadtest|bench|test)-/i.test(deviceId);
}

async function ensurePlayer(deviceId: string, nickname: string): Promise<boolean> {
  const test = isTestDevice(deviceId);
  await pool.query(
    `INSERT INTO players (device_id, nickname, last_seen, is_test)
     VALUES ($1, $2, now(), $3)
     ON CONFLICT (device_id) DO UPDATE SET
       nickname = CASE WHEN $2 <> '' THEN $2 ELSE players.nickname END,
       last_seen = now()`,
    [deviceId, nickname || 'Игрок', test],
  );
  return test;
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = req.headers.cookie ?? '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

async function getAdminSession(req: IncomingMessage): Promise<{ login: string; token: string } | null> {
  const token = parseCookies(req).federinho_admin;
  if (!token) return null;
  const r = await pool.query(
    `SELECT a.login FROM admin_sessions s JOIN admins a ON a.id = s.admin_id
     WHERE s.token = $1 AND s.expires_at > now()`,
    [token],
  );
  if (r.rowCount === 0) return null;
  return { login: r.rows[0].login as string, token };
}

const ADMIN_HTML_PATH = existsSync(join(CWD, 'admin.html'))
  ? join(CWD, 'admin.html')
  : join(CWD, 'server', 'admin.html');

async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const method = req.method ?? 'GET';
  const path = url.pathname;

  if (method === 'GET' && path === '/api/health') {
    sendJson(res, 200, { ok: true, version: APP_VERSION });
    return;
  }

  if (method === 'POST' && path === '/api/events') {
    const body = await readBody(req);
    const deviceId = cleanDeviceId(body.deviceId);
    if (!deviceId) {
      sendJson(res, 400, { error: 'bad deviceId' });
      return;
    }
    const nickname = cleanNickname(body.nickname);
    const isTest = await ensurePlayer(deviceId, nickname);
    const events = Array.isArray(body.events) ? body.events.slice(0, 100) : [];
    for (const ev of events) {
      if (!ev || typeof ev !== 'object') continue;
      const e = ev as { type?: unknown; payload?: unknown };
      if (typeof e.type !== 'string' || e.type.length > 64) continue;
      const payload = e.payload && typeof e.payload === 'object' ? e.payload : {};
      await pool.query(
        'INSERT INTO events (player_id, type, payload, is_test) VALUES ($1, $2, $3, $4)',
        [deviceId, e.type, JSON.stringify(payload), isTest],
      );
    }
    sendJson(res, 200, { ok: true, accepted: events.length });
    return;
  }

  if (method === 'POST' && path === '/api/matches') {
    const body = await readBody(req);
    const deviceId = cleanDeviceId(body.deviceId);
    if (!deviceId) {
      sendJson(res, 400, { error: 'bad deviceId' });
      return;
    }
    const match = (body.match ?? {}) as Record<string, unknown>;
    const nickname = cleanNickname(body.nickname) || cleanNickname(match.nickname) || 'Игрок';
    const isTest = await ensurePlayer(deviceId, nickname);
    const scoreFor = Math.max(0, Math.min(99, Number(match.scoreFor) || 0));
    const scoreAgainst = Math.max(0, Math.min(99, Number(match.scoreAgainst) || 0));
    const result = scoreFor > scoreAgainst ? 'win' : scoreFor < scoreAgainst ? 'loss' : 'draw';
    const stats = match.stats && typeof match.stats === 'object' ? match.stats : {};
    await pool.query(
      `INSERT INTO matches
        (player_id, nickname, opponent_type, score_for, score_against, result, duration,
         stadium_id, formation, difficulty, completed, stats, is_test)
       VALUES ($1,$2,'ai',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        deviceId,
        nickname,
        scoreFor,
        scoreAgainst,
        result,
        Math.max(0, Math.min(7200, Number(match.duration) || 0)),
        String(match.stadiumId ?? 'veb-arena').slice(0, 48),
        String(match.formation ?? '2-2-2').slice(0, 32),
        String(match.difficulty ?? 'medium').slice(0, 16),
        match.completed !== false,
        JSON.stringify(stats),
        isTest,
      ],
    );
    sendJson(res, 200, { ok: true });
    return;
  }

  if (method === 'POST' && path === '/api/profile') {
    const body = await readBody(req);
    const deviceId = cleanDeviceId(body.deviceId);
    if (!deviceId) {
      sendJson(res, 400, { error: 'bad deviceId' });
      return;
    }
    const nickname = cleanNickname(body.nickname);
    await ensurePlayer(deviceId, nickname);
    const raw = (body.profile && typeof body.profile === 'object' ? body.profile : {}) as Record<string, unknown>;
    const rs = (raw.stats && typeof raw.stats === 'object' ? raw.stats : {}) as Record<string, unknown>;
    const clampInt = (v: unknown, min: number, max: number, def: number): number => {
      const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : NaN;
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
    };
    const totalXp = clampInt(raw.totalXp, 0, MAX_TOTAL_XP, 0);
    const level = levelFromXp(totalXp);
    const cleanStats = {
      speed: clampInt(rs.speed, 1, 10, 1),
      shot: clampInt(rs.shot, 1, 10, 1),
      pass: clampInt(rs.pass, 1, 10, 1),
      stamina: clampInt(rs.stamina, 1, 10, 1),
    };
    const clean = {
      totalXp,
      stats: cleanStats,
      matches: clampInt(raw.matches, 0, 1_000_000, 0),
      wins: clampInt(raw.wins, 0, 1_000_000, 0),
      goals: clampInt(raw.goals, 0, 10_000_000, 0),
    };
    await pool.query(
      `UPDATE players SET level = $2, xp = $3, player_stats = $4, last_seen = now() WHERE device_id = $1`,
      [deviceId, level, totalXp, JSON.stringify(clean)],
    );
    sendJson(res, 200, { ok: true, level, xp: totalXp });
    return;
  }

  if (method === 'POST' && path === '/api/admin/login') {
    const body = await readBody(req);
    const login = String(body.login ?? '').trim();
    const password = String(body.password ?? '');
    const r = await pool.query('SELECT id, login, password_hash FROM admins WHERE login = $1', [login]);
    if (r.rowCount === 0 || !verifyPassword(password, r.rows[0].password_hash as string)) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      sendJson(res, 401, { error: 'Неверный логин или пароль' });
      return;
    }
    const token = randomBytes(32).toString('hex');
    const ttlHours = 12;
    await pool.query(
      `INSERT INTO admin_sessions (token, admin_id, expires_at) VALUES ($1, $2, now() + ($3 || ' hours')::interval)`,
      [token, r.rows[0].id, String(ttlHours)],
    );
    const secure = process.env.COOKIE_SECURE === '1' || req.headers['x-forwarded-proto'] === 'https';
    const cookie = [
      `federinho_admin=${token}`,
      'HttpOnly',
      'SameSite=Strict',
      'Path=/',
      `Max-Age=${ttlHours * 3600}`,
      secure ? 'Secure' : '',
    ]
      .filter(Boolean)
      .join('; ');
    sendJson(res, 200, { ok: true, login: r.rows[0].login }, { 'Set-Cookie': cookie });
    return;
  }

  if (method === 'POST' && path === '/api/admin/logout') {
    const token = parseCookies(req).federinho_admin;
    if (token) await pool.query('DELETE FROM admin_sessions WHERE token = $1', [token]);
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'federinho_admin=; Path=/; HttpOnly; Max-Age=0' });
    return;
  }

  if (method === 'GET' && path === '/api/admin/me') {
    const session = await getAdminSession(req);
    if (!session) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }
    sendJson(res, 200, { login: session.login });
    return;
  }

  if (method === 'GET' && path === '/api/admin/summary') {
    const session = await getAdminSession(req);
    if (!session) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }
    const totals = await pool.query(`
      SELECT
        (SELECT count(*) FROM players WHERE NOT is_test)::int AS players,
        (SELECT count(*) FROM players WHERE NOT is_test AND created_at >= date_trunc('day', now()))::int AS players_today,
        (SELECT count(*) FROM players WHERE NOT is_test AND last_seen >= now() - interval '24 hours')::int AS active_24h,
        (SELECT count(*) FROM matches WHERE NOT is_test)::int AS matches,
        (SELECT count(*) FROM matches WHERE NOT is_test AND created_at >= date_trunc('day', now()))::int AS matches_today,
        (SELECT count(*) FROM events WHERE NOT is_test)::int AS events,
        (SELECT count(*) FROM players WHERE is_test)::int AS test_players,
        pg_size_pretty(pg_database_size(current_database())) AS db_size
    `);
    const matches = await pool.query(`
      SELECT nickname, score_for, score_against, result, duration, stadium_id, formation,
             difficulty, completed, created_at
      FROM matches WHERE NOT is_test ORDER BY created_at DESC LIMIT 30
    `);
    const players = await pool.query(`
      SELECT p.device_id, p.nickname, p.created_at, p.last_seen, p.level, p.xp, p.player_stats,
             count(m.id)::int AS matches,
             coalesce(sum(CASE WHEN m.result = 'win' THEN 1 ELSE 0 END), 0)::int AS wins
      FROM players p LEFT JOIN matches m ON m.player_id = p.device_id AND NOT m.is_test
      WHERE NOT p.is_test
      GROUP BY p.device_id ORDER BY p.last_seen DESC LIMIT 100
    `);
    const events = await pool.query(`
      SELECT e.type, e.player_id, p.nickname, e.payload, e.created_at
      FROM events e LEFT JOIN players p ON p.device_id = e.player_id
      WHERE NOT e.is_test
      ORDER BY e.id DESC LIMIT 80
    `);
    sendJson(res, 200, {
      totals: totals.rows[0],
      matches: matches.rows,
      players: players.rows,
      events: events.rows,
      system: getSystemInfo(),
    });
    return;
  }

  sendJson(res, 404, { error: 'not found' });
}

function getSystemInfo(): Record<string, unknown> {
  let memTotal = os.totalmem();
  let memAvailable = os.freemem();
  try {
    const mi = readFileSync('/proc/meminfo', 'utf8');
    const mt = mi.match(/^MemTotal:\s+(\d+)/m);
    const ma = mi.match(/^MemAvailable:\s+(\d+)/m);
    if (mt) memTotal = Number(mt[1]) * 1024;
    if (ma) memAvailable = Number(ma[1]) * 1024;
  } catch {
    // не Linux — используем os
  }
  let diskTotal = 0;
  let diskAvail = 0;
  try {
    const st = statfsSync('/');
    diskTotal = Number(st.blocks) * Number(st.bsize);
    diskAvail = Number(st.bavail) * Number(st.bsize);
  } catch {
    // ignore
  }
  const [load1, load5, load15] = os.loadavg();
  return {
    cpu_count: os.cpus().length,
    load1: Math.round(load1 * 100) / 100,
    load5: Math.round(load5 * 100) / 100,
    load15: Math.round(load15 * 100) / 100,
    mem_total: memTotal,
    mem_available: memAvailable,
    mem_used: memTotal - memAvailable,
    disk_total: diskTotal,
    disk_avail: diskAvail,
    uptime_sec: Math.round(os.uptime()),
    node_rss: process.memoryUsage().rss,
    node_uptime_sec: Math.round(process.uptime()),
  };
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const method = req.method ?? 'GET';

  if (method === 'GET' && (url.pathname === '/admin' || url.pathname === '/admin/')) {
    try {
      const html = readFileSync(ADMIN_HTML_PATH, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('admin.html not found');
    }
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url).catch((err) => {
      console.error('API error:', err);
      if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
      else res.end();
    });
    return;
  }

  sendJson(res, 404, { error: 'not found' });
});

ensureSchema()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`Federinho backend: http://localhost:${PORT} (админка: /admin)`);
    });
  })
  .catch((err) => {
    console.error('Не удалось подключиться к PostgreSQL:', err.message);
    console.error('Проверь DATABASE_URL в .env и что PostgreSQL запущен.');
    process.exit(1);
  });
