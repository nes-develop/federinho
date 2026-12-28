/**
 * Локальный лог v0.1: никнейм, id устройства, события и матчи.
 * Позже эти же данные будут уходить на бэкенд (Postgres).
 * Никаких персональных данных: только никнейм, id устройства и события.
 */

import type { Difficulty } from './sim';
import { queueEvent, queueMatch } from './api';

export interface MatchRecord {
  id: string;
  playerId: string;
  nickname: string;
  opponentType: 'ai';
  scoreFor: number;
  scoreAgainst: number;
  result: 'win' | 'draw' | 'loss';
  duration: number;
  stadiumId: string;
  formation: string;
  difficulty?: Difficulty;
  createdAt: string;
  completed: boolean;
  stats: {
    shotsFor: number;
    shotsAgainst: number;
    savesFor: number;
    savesAgainst: number;
    passesFor: number;
    passesAgainst: number;
    possessionFor: number;
    possessionAgainst: number;
  };
}

export interface LoggedEvent {
  id: string;
  playerId: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

interface LocalStore {
  version: 1;
  deviceId: string;
  nickname: string | null;
  difficulty: Difficulty;
  stadiumId: string;
  scheme: string;
  matches: MatchRecord[];
  events: LoggedEvent[];
}

const STORAGE_KEY = 'federinho.v1';
const MAX_EVENTS = 400;
const MAX_MATCHES = 100;

function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function freshStore(): LocalStore {
  return {
    version: 1,
    deviceId: uid(),
    nickname: null,
    difficulty: 'medium',
    stadiumId: 'veb-arena',
    scheme: '2-2-2',
    matches: [],
    events: [],
  };
}

function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'medium' || value === 'hard';
}

let memoryStore: LocalStore | null = null;

function canUseLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function readStore(): LocalStore {
  if (!canUseLocalStorage()) {
    if (!memoryStore) memoryStore = freshStore();
    return memoryStore;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const fresh = freshStore();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
      return fresh;
    }
    const parsed = JSON.parse(raw) as Partial<LocalStore>;
    const base = freshStore();
    const store: LocalStore = {
      version: 1,
      deviceId: typeof parsed.deviceId === 'string' && parsed.deviceId ? parsed.deviceId : base.deviceId,
      nickname: typeof parsed.nickname === 'string' ? parsed.nickname : null,
      difficulty: isDifficulty(parsed.difficulty) ? parsed.difficulty : 'medium',
      stadiumId:
        typeof parsed.stadiumId === 'string' && parsed.stadiumId ? parsed.stadiumId : 'veb-arena',
      scheme: typeof parsed.scheme === 'string' && parsed.scheme ? parsed.scheme : '2-2-2',
      matches: Array.isArray(parsed.matches) ? parsed.matches : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
    };
    memoryStore = store;
    return store;
  } catch {
    if (!memoryStore) memoryStore = freshStore();
    return memoryStore;
  }
}

function writeStore(store: LocalStore): void {
  memoryStore = store;
  if (!canUseLocalStorage()) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Если localStorage переполнен или недоступен — данные остаются в памяти до перезагрузки.
  }
}

export function loadLog(): LocalStore {
  const store = readStore();
  // глубокая копия, чтобы внешний код не менял стор напрямую
  return JSON.parse(JSON.stringify(store)) as LocalStore;
}

export function getDeviceId(): string {
  return readStore().deviceId;
}

export function getNickname(): string | null {
  return readStore().nickname;
}

export function getDifficulty(): Difficulty {
  return readStore().difficulty;
}

export function getStadiumId(): string {
  return readStore().stadiumId;
}

export function setStadiumId(id: string): void {
  const store = readStore();
  store.stadiumId = id;
  writeStore(store);
}

export function getScheme(): string {
  return readStore().scheme;
}

export function setScheme(id: string): void {
  const store = readStore();
  store.scheme = id;
  writeStore(store);
}

export function setDifficulty(difficulty: Difficulty): void {
  const store = readStore();
  store.difficulty = difficulty;
  writeStore(store);
}

/**
 * Сохраняет никнейм. Возвращает true, если игрок создан впервые
 * (в этом случае пишется событие player_created).
 */
export function setNickname(nickname: string): { created: boolean; deviceId: string } {
  const store = readStore();
  const prev = store.nickname;
  const created = prev === null;
  store.nickname = nickname;
  if (created) {
    store.events.push({
      id: uid(),
      playerId: store.deviceId,
      type: 'player_created',
      payload: { nickname },
      createdAt: new Date().toISOString(),
    });
    trimEvents(store);
    writeStore(store);
    queueEvent('player_created', { nickname });
  } else {
    if (prev !== nickname) {
      store.events.push({
        id: uid(),
        playerId: store.deviceId,
        type: 'nickname_changed',
        payload: { from: prev, to: nickname },
        createdAt: new Date().toISOString(),
      });
      trimEvents(store);
      writeStore(store);
      queueEvent('nickname_changed', { from: prev, to: nickname });
    } else {
      writeStore(store);
    }
  }
  return { created, deviceId: store.deviceId };
}

export function logEvent(type: string, payload: Record<string, unknown> = {}): void {
  const store = readStore();
  store.events.push({
    id: uid(),
    playerId: store.deviceId,
    type,
    payload,
    createdAt: new Date().toISOString(),
  });
  trimEvents(store);
  writeStore(store);
  queueEvent(type, payload);
}

function trimEvents(store: LocalStore): void {
  if (store.events.length > MAX_EVENTS) {
    store.events.splice(0, store.events.length - MAX_EVENTS);
  }
}

export function addMatch(record: Omit<MatchRecord, 'id' | 'playerId' | 'createdAt'>): MatchRecord {
  const store = readStore();
  const full: MatchRecord = {
    ...record,
    id: uid(),
    playerId: store.deviceId,
    createdAt: new Date().toISOString(),
  };
  store.matches.push(full);
  if (store.matches.length > MAX_MATCHES) {
    store.matches.splice(0, store.matches.length - MAX_MATCHES);
  }
  writeStore(store);
  queueMatch(full as unknown as Record<string, unknown>);
  return full;
}

export function logMatchStart(payload: {
  nickname: string;
  stadiumId: string;
  formation: string;
  mode: 'ai';
  difficulty: Difficulty;
}): void {
  logEvent('match_start', payload);
}

export function logMatchEnd(record: MatchRecord): void {
  logEvent('match_end', {
    matchId: record.id,
    nickname: record.nickname,
    opponent_type: record.opponentType,
    score_for: record.scoreFor,
    score_against: record.scoreAgainst,
    result: record.result,
    duration: record.duration,
    stadium_id: record.stadiumId,
    formation: record.formation,
    difficulty: record.difficulty ?? 'medium',
    completed: record.completed,
    stats: record.stats,
  });
}

export function downloadLog(): void {
  const store = loadLog();
  const blob = new Blob([JSON.stringify(store, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `federinho-log-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function getLogSummary(): { matches: number; events: number } {
  const store = readStore();
  return { matches: store.matches.length, events: store.events.length };
}
