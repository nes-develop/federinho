/**
 * Очередь отправки событий/матчей на бэкенд (v0.3).
 * Если сервер недоступен — копим в localStorage и отправляем позже.
 */

interface OutboxEvent {
  kind: 'event';
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

interface OutboxMatch {
  kind: 'match';
  match: Record<string, unknown>;
  createdAt: string;
}

interface OutboxProfile {
  kind: 'profile';
  profile: Record<string, unknown>;
  createdAt: string;
}

type OutboxItem = OutboxEvent | OutboxMatch | OutboxProfile;

const OUTBOX_KEY = 'federinho.outbox.v1';
const MAX_OUTBOX = 300;
let flushing = false;

function canUse(): boolean {
  try {
    return typeof window !== 'undefined' && typeof localStorage !== 'undefined' && typeof fetch !== 'undefined';
  } catch {
    return false;
  }
}

function readOutbox(): OutboxItem[] {
  if (!canUse()) return [];
  try {
    const raw = localStorage.getItem(OUTBOX_KEY);
    const arr = raw ? (JSON.parse(raw) as OutboxItem[]) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeOutbox(items: OutboxItem[]): void {
  if (!canUse()) return;
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(items.slice(0, MAX_OUTBOX)));
  } catch {
    // ignore quota errors
  }
}

function readMeta(): { deviceId: string | null; nickname: string | null } {
  try {
    const raw = JSON.parse(localStorage.getItem('federinho.v1') ?? '{}') as {
      deviceId?: string;
      nickname?: string | null;
    };
    return { deviceId: raw.deviceId ?? null, nickname: raw.nickname ?? null };
  } catch {
    return { deviceId: null, nickname: null };
  }
}

export function queueEvent(type: string, payload: Record<string, unknown>): void {
  const outbox = readOutbox();
  outbox.push({ kind: 'event', type, payload, createdAt: new Date().toISOString() });
  writeOutbox(outbox);
}

export function queueMatch(match: Record<string, unknown>): void {
  const outbox = readOutbox();
  outbox.push({ kind: 'match', match, createdAt: new Date().toISOString() });
  writeOutbox(outbox);
}

/** Ставит в очередь последний снимок профиля (старые снимки профиля заменяются). */
export function queueProfile(profile: Record<string, unknown>): void {
  const outbox: OutboxItem[] = readOutbox().filter((i) => i.kind !== 'profile');
  outbox.push({ kind: 'profile', profile, createdAt: new Date().toISOString() });
  writeOutbox(outbox);
}

export async function flushOutbox(): Promise<void> {
  if (!canUse() || flushing) return;
  const meta = readMeta();
  if (!meta.deviceId) return;
  let outbox = readOutbox();
  if (outbox.length === 0) return;
  flushing = true;
  try {
    const events = outbox.filter((i): i is OutboxEvent => i.kind === 'event').slice(0, 80);
    if (events.length > 0) {
      const res = await fetch('/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: meta.deviceId,
          nickname: meta.nickname ?? 'Игрок',
          events: events.map((e) => ({ type: e.type, payload: e.payload, createdAt: e.createdAt })),
        }),
      });
      if (res.ok) {
        outbox = outbox.filter((i) => !(i.kind === 'event' && events.includes(i)));
        writeOutbox(outbox);
      } else {
        return;
      }
    }
    const matches = outbox.filter((i): i is OutboxMatch => i.kind === 'match').slice(0, 20);
    for (const m of matches) {
      const res = await fetch('/api/matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: meta.deviceId,
          nickname: meta.nickname ?? 'Игрок',
          match: m.match,
        }),
      });
      if (!res.ok) break;
      outbox = outbox.filter((i) => i !== m);
      writeOutbox(outbox);
    }
    const profiles = outbox.filter((i): i is OutboxProfile => i.kind === 'profile');
    const latest = profiles[profiles.length - 1];
    if (latest) {
      const res = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: meta.deviceId,
          nickname: meta.nickname ?? 'Игрок',
          profile: latest.profile,
        }),
      });
      if (res.ok) {
        outbox = outbox.filter((i) => i.kind !== 'profile');
        writeOutbox(outbox);
      }
    }
  } catch {
    // сервер недоступен — попробуем при следующем флаше
  } finally {
    flushing = false;
  }
}
