import { RULESET_VERSION, TRACK_ID } from "./config.ts";

export interface SaveData {
  version: 2;
  seed: number;
  track: string;
  tuningVersion: number;
  bestTime: number | null;
  bestScore: number;
  bestDistance: number;
}

export interface LegacySaveV1 {
  version: 1;
  bestTime: number | null;
  bestScore: number;
  bestDistance: number;
  muted: boolean;
}

export interface SettingsData {
  version: 1;
  muted: boolean;
}

export interface SaveScope {
  seed: number;
  track?: string;
  tuningVersion?: number;
}

export const LEGACY_STORAGE_KEY = "snow-learning-save-v1";
export const SETTINGS_STORAGE_KEY = "snow-learning-settings-v1";

function resolveScope(scope: SaveScope): { seed: number; track: string; tuningVersion: number } {
  return {
    seed: scope.seed,
    track: scope.track ?? TRACK_ID,
    tuningVersion: scope.tuningVersion ?? RULESET_VERSION,
  };
}

export function saveKey(scope: SaveScope): string {
  const { seed, track, tuningVersion } = resolveScope(scope);
  return `snow-learning:save:v2:seed=${seed}:track=${track}:tune=${tuningVersion}`;
}

export function defaultSave(scope: SaveScope): SaveData {
  const { seed, track, tuningVersion } = resolveScope(scope);
  return {
    version: 2,
    seed,
    track,
    tuningVersion,
    bestTime: null,
    bestScore: 0,
    bestDistance: 0,
  };
}

function getStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function readJson(store: Storage | null, key: string): unknown {
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function loadSave(scope: SaveScope, storage?: Storage | null): SaveData {
  const target = resolveScope(scope);
  const fallback = defaultSave(target);
  const parsed = readJson(getStorage(storage), saveKey(target));
  if (!parsed || typeof parsed !== "object") return fallback;
  const candidate = parsed as Partial<SaveData>;
  if (
    candidate.version !== 2 ||
    candidate.seed !== target.seed ||
    candidate.track !== target.track ||
    candidate.tuningVersion !== target.tuningVersion
  ) {
    return fallback;
  }
  const bestTime = finiteNumber(candidate.bestTime, NaN);
  return {
    version: 2,
    seed: target.seed,
    track: target.track,
    tuningVersion: target.tuningVersion,
    bestTime: Number.isFinite(bestTime) && bestTime > 0 ? bestTime : null,
    bestScore: Math.max(0, finiteNumber(candidate.bestScore, 0)),
    bestDistance: Math.max(0, finiteNumber(candidate.bestDistance, 0)),
  };
}

export function writeSave(data: SaveData, storage?: Storage | null): boolean {
  const store = getStorage(storage);
  if (!store) return false;
  try {
    store.setItem(saveKey(data), JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

/** v1 旧键只读：用于 UI 提示“历史版本成绩、不可比”，不迁移、不写回。 */
export function loadLegacySave(storage?: Storage | null): LegacySaveV1 | null {
  const parsed = readJson(getStorage(storage), LEGACY_STORAGE_KEY);
  if (!parsed || typeof parsed !== "object") return null;
  const candidate = parsed as Partial<LegacySaveV1>;
  if (candidate.version !== 1) return null;
  const bestTime = finiteNumber(candidate.bestTime, NaN);
  return {
    version: 1,
    bestTime: Number.isFinite(bestTime) ? bestTime : null,
    bestScore: Math.max(0, finiteNumber(candidate.bestScore, 0)),
    bestDistance: Math.max(0, finiteNumber(candidate.bestDistance, 0)),
    muted: candidate.muted === true,
  };
}

/** muted 是全局设置，独立于 seed/track/tuningVersion 存档。 */
export function loadSettings(storage?: Storage | null): SettingsData {
  const parsed = readJson(getStorage(storage), SETTINGS_STORAGE_KEY);
  if (parsed && typeof parsed === "object") {
    const candidate = parsed as Partial<SettingsData>;
    if (candidate.version === 1) {
      return { version: 1, muted: candidate.muted === true };
    }
  }
  const legacy = loadLegacySave(storage);
  return { version: 1, muted: legacy?.muted === true };
}

export function writeSettings(data: SettingsData, storage?: Storage | null): boolean {
  const store = getStorage(storage);
  if (!store) return false;
  try {
    store.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ version: 1, muted: data.muted === true }));
    return true;
  } catch {
    return false;
  }
}

export interface RunResult {
  time: number;
  score: number;
  distance: number;
}

export function recordRun(
  save: SaveData,
  result: RunResult,
  storage?: Storage | null,
): { save: SaveData; newBestTime: boolean; newBestScore: boolean } {
  const newBestTime = save.bestTime === null || result.time < save.bestTime;
  const newBestScore = result.score > save.bestScore;
  const next: SaveData = {
    ...save,
    bestTime: newBestTime ? result.time : save.bestTime,
    bestScore: Math.max(save.bestScore, result.score),
    bestDistance: Math.max(save.bestDistance, result.distance),
  };
  writeSave(next, storage);
  return { save: next, newBestTime, newBestScore };
}
