import test from "node:test";
import assert from "node:assert/strict";
import { RULESET_VERSION, TRACK_ID } from "../src/config.ts";
import {
  LEGACY_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  defaultSave,
  loadLegacySave,
  loadSave,
  loadSettings,
  recordRun,
  saveKey,
  writeSave,
  writeSettings,
} from "../src/persistence.ts";

class MemoryStorage {
  private readonly map = new Map<string, string>();

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

function memory(): { storage: Storage; raw: MemoryStorage } {
  const raw = new MemoryStorage();
  return { storage: raw as unknown as Storage, raw };
}

test("存档键包含 seed/track/tuningVersion，且使用 v2 结构", () => {
  const scope = { seed: 12345, track: "hemu-main", tuningVersion: 2 };
  assert.equal(saveKey(scope), "snow-learning:save:v2:seed=12345:track=hemu-main:tune=2");
  assert.equal(saveKey({ seed: 12345 }), `snow-learning:save:v2:seed=12345:track=${TRACK_ID}:tune=${RULESET_VERSION}`);

  const save = defaultSave(scope);
  assert.equal(save.version, 2);
  assert.equal(save.seed, 12345);
  assert.equal(save.track, "hemu-main");
  assert.equal(save.tuningVersion, 2);
  assert.equal(save.bestTime, null);
});

test("同一 seed/track/tune 读回成绩；不同 seed/track/tune 互不串用", () => {
  const { storage } = memory();
  const scope = { seed: 7 };
  const first = recordRun(defaultSave(scope), { time: 42.5, score: 100, distance: 800 }, storage);
  assert.equal(first.newBestTime, true);
  assert.equal(first.newBestScore, true);

  const loaded = loadSave(scope, storage);
  assert.deepEqual(loaded, {
    version: 2,
    seed: 7,
    track: TRACK_ID,
    tuningVersion: RULESET_VERSION,
    bestTime: 42.5,
    bestScore: 100,
    bestDistance: 800,
  });

  assert.equal(loadSave({ seed: 8 }, storage).bestTime, null);
  assert.equal(loadSave({ seed: 7, track: "other" }, storage).bestTime, null);
  assert.equal(loadSave({ seed: 7, tuningVersion: RULESET_VERSION + 1 }, storage).bestTime, null);
  assert.equal(loadSave({ seed: 7, tuningVersion: RULESET_VERSION - 1 }, storage).bestTime, null);

  const faster = recordRun(loaded, { time: 40.25, score: 50, distance: 820 }, storage);
  assert.equal(faster.newBestTime, true);
  assert.equal(faster.newBestScore, false);
  const updated = loadSave(scope, storage);
  assert.equal(updated.bestTime, 40.25);
  assert.equal(updated.bestScore, 100);
  assert.equal(updated.bestDistance, 820);

  const slower = recordRun(updated, { time: 50, score: 20, distance: 100 }, storage);
  assert.equal(slower.newBestTime, false);
  assert.equal(slower.newBestScore, false);
  assert.equal(slower.save.bestTime, 40.25);
});

test("v1 旧键只读：不迁移、不被当成本前最佳，也不写回", () => {
  const { storage, raw } = memory();
  const legacyText = JSON.stringify({ version: 1, bestTime: 30, bestScore: 500, bestDistance: 800, muted: true });
  raw.setItem(LEGACY_STORAGE_KEY, legacyText);

  const legacy = loadLegacySave(storage);
  assert.deepEqual(legacy, { version: 1, bestTime: 30, bestScore: 500, bestDistance: 800, muted: true });

  const scope = { seed: 20261219 };
  const current = loadSave(scope, storage);
  assert.equal(current.bestTime, null, "v1 成绩不得显示为当前可比最佳");
  assert.equal(current.bestScore, 0);
  assert.equal("muted" in current, false, "muted 不随 seed 存档复制");

  const recorded = recordRun(current, { time: 55, score: 120, distance: 830 }, storage);
  assert.equal(recorded.save.bestTime, 55);
  assert.equal(recorded.newBestScore, true);
  assert.equal(raw.getItem(LEGACY_STORAGE_KEY), legacyText, "v1 旧键保持不变");
  assert.equal(loadLegacySave(storage)?.bestScore, 500);
  assert.equal(loadSave(scope, storage).bestTime, 55);

  const storedV2 = raw.getItem(saveKey(scope));
  assert.ok(storedV2);
  assert.equal(storedV2?.includes("muted"), false);
});

test("muted 为全局设置：独立键存储，不随 seed/tune 变化", () => {
  const { storage, raw } = memory();
  raw.setItem(
    LEGACY_STORAGE_KEY,
    JSON.stringify({ version: 1, bestTime: 30, bestScore: 500, bestDistance: 800, muted: true }),
  );
  assert.equal(loadSettings(storage).muted, true, "可只读继承 v1 的 muted 初始值");

  assert.equal(writeSettings({ version: 1, muted: false }, storage), true);
  assert.equal(loadSettings(storage).muted, false);
  assert.ok(raw.getItem(SETTINGS_STORAGE_KEY));
  assert.equal(raw.getItem(LEGACY_STORAGE_KEY)?.includes('"muted":true'), true);

  writeSettings({ version: 1, muted: true }, storage);
  recordRun(defaultSave({ seed: 1 }), { time: 60, score: 10, distance: 830 }, storage);
  recordRun(defaultSave({ seed: 2 }), { time: 61, score: 11, distance: 830 }, storage);
  assert.equal(loadSettings(storage).muted, true);
  assert.equal("muted" in loadSave({ seed: 1 }, storage), false);
  assert.equal("muted" in loadSave({ seed: 2 }, storage), false);
});

test("损坏 JSON、错误版本与不可用存储安全降级", () => {
  const { storage, raw } = memory();
  const scope = { seed: 9 };
  raw.setItem(saveKey(scope), "{not json");
  assert.equal(loadSave(scope, storage).bestTime, null);

  raw.setItem(
    saveKey(scope),
    JSON.stringify({ version: 1, seed: 9, track: TRACK_ID, tuningVersion: RULESET_VERSION, bestTime: 10, bestScore: 1 }),
  );
  assert.equal(loadSave(scope, storage).bestTime, null, "v2 键里出现旧版本号应丢弃");

  raw.setItem(
    saveKey(scope),
    JSON.stringify({ version: 2, seed: 10, track: TRACK_ID, tuningVersion: RULESET_VERSION, bestTime: 10, bestScore: 1 }),
  );
  assert.equal(loadSave(scope, storage).bestTime, null, "键内 seed 与请求 scope 不一致应丢弃");

  raw.setItem(SETTINGS_STORAGE_KEY, "oops");
  assert.equal(loadSettings(storage).muted, false);

  const defaulted = loadSave(scope, null);
  assert.equal(defaulted.bestTime, null);
  assert.equal(writeSave(defaulted, null), false);
  assert.equal(writeSettings({ version: 1, muted: true }, null), false);
  assert.equal(loadSettings(null).muted, false);
});
