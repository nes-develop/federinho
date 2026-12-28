/**
 * Смена/создание пароля администратора.
 * Использование: npm run admin:pass -- <login> <new-password>
 * Пароль в БД хранится только как scrypt-хэш с солью.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomBytes, scryptSync } from 'node:crypto';
import { Pool } from 'pg';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
for (const file of ['.env', '.env.local']) {
  const p = join(ROOT, file);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m) continue;
    const val = m[2].trim().replace(/^['"]|['"]$/g, '');
    if (process.env[m[1]] === undefined) process.env[m[1]] = val;
  }
}

const login = process.argv[2];
const password = process.argv[3];
if (!login || !password || password.length < 8) {
  console.error('Использование: npm run admin:pass -- <login> <пароль от 8 символов>');
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL ?? 'postgresql://localhost:5432/federinho', max: 1 });
const salt = randomBytes(16).toString('hex');
const hash = `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;

try {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admins (
      id bigserial PRIMARY KEY,
      login text UNIQUE NOT NULL,
      password_hash text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const existing = await pool.query('SELECT id FROM admins WHERE login = $1', [login]);
  if (existing.rowCount === 0) {
    await pool.query('INSERT INTO admins (login, password_hash) VALUES ($1, $2)', [login, hash]);
    console.log(`Администратор "${login}" создан.`);
  } else {
    await pool.query('UPDATE admins SET password_hash = $2 WHERE login = $1', [login, hash]);
    await pool.query('DELETE FROM admin_sessions WHERE admin_id = $1', [existing.rows[0].id]);
    console.log(`Пароль администратора "${login}" обновлён, старые сессии сброшены.`);
  }
} finally {
  await pool.end();
}
