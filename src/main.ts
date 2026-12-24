import { RULESET_VERSION, RUN_IN_SPEED, START_Z, TRACK_ID } from "./config.ts";
import { createGameLoop } from "./core/loop.ts";
import { combineSkiInput, Input } from "./input.ts";
import { loadLegacySave, loadSave, recordRun, type LegacySaveV1, type SaveData } from "./persistence.ts";
import { detectQuality, readDprParam } from "./quality.ts";
import { createSkiState, resetSkiState, stepSki, type SkiState } from "./sim/ski.ts";
import { resolveSkySelection } from "./style.ts";
import { TouchControls } from "./touch.ts";
import { Hud } from "./ui/hud.ts";
import {
  Renderer,
  type SnowBenchSample,
  type SnowCaptureOptions,
  type SnowCaptureResult,
  type SnowTestTelemetry,
} from "./view/renderer.ts";
import { clampSeed, generateWorld } from "./world/mountain.ts";

type Phase = "playing" | "paused" | "finished";

export interface SnowTestProbe {
  (): SnowTestTelemetry;
  bench: (frames?: number) => Promise<SnowBenchSample>;
}

export interface SnowReplayCaptureOptions {
  duration?: number;
  width?: number;
  height?: number;
  step?: number;
}

declare global {
  interface Window {
    __snowTest?: SnowTestProbe;
    __snowCapture?: (options?: SnowCaptureOptions) => SnowCaptureResult;
    __snowCaptureReplay?: (options?: SnowReplayCaptureOptions) => SnowCaptureResult;
  }
}

const DEFAULT_SEED = 20261219;

function readQuery(name: string): string | null {
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

function readSeed(): number {
  const raw = readQuery("seed");
  if (raw !== null && raw.trim() !== "") {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) return clampSeed(parsed);
  }
  return DEFAULT_SEED;
}

const app = document.getElementById("app");
const hudRoot = document.getElementById("hud-root");
if (!app || !hudRoot) throw new Error("缺少 #app 或 #hud-root");

const seed = readSeed();
const testMode = readQuery("test") === "1";
const captureMode = readQuery("capture") === "1";
const quality = detectQuality(window.location.search);
const skySelection = resolveSkySelection({ weather: readQuery("weather"), time: readQuery("time") });
const dprOverride = readDprParam(window.location.search);
const world = generateWorld(seed);
const renderer = new Renderer(app, world, {
  quality: quality.tier,
  time: skySelection.time,
  sky: skySelection.weather,
  dpr: dprOverride,
  forcePostfx: readQuery("forcePostfx") === "1",
});
const hud = new Hud(hudRoot);
const touch = new TouchControls(hudRoot, { force: readQuery("touch") === "1" });
const input = new Input(window);
const state = createSkiState();
state.vz = RUN_IN_SPEED;

// __snowTest 仅 ?test=1 挂载；__snowCapture 仅 ?capture=1 挂载（两者互不隐式连带）。
if (testMode) {
  const probe = (() => renderer.telemetry(state)) as SnowTestProbe;
  probe.bench = (frames?: number) => renderer.benchSample(state, frames);
  window.__snowTest = probe;
}
if (captureMode) {
  window.__snowCapture = (options?: SnowCaptureOptions) => renderer.captureFrame(state, options);
  window.__snowCaptureReplay = (options?: SnowReplayCaptureOptions) => renderer.captureReplay(state, options);
}

const saveScope = { seed, track: TRACK_ID, tuningVersion: RULESET_VERSION };
let save: SaveData = loadSave(saveScope);
const legacy: LegacySaveV1 | null = loadLegacySave();

let phase: Phase = "playing";
let jumpPending = false;
let prevResets = 0;
let prevRampJumps = 0;
let lastFrameTime: number | null = null;
let renderInterpolated = false;
const prevRenderFields = {
  x: state.x,
  y: state.y,
  z: state.z,
  heading: state.heading,
  edge: state.edge,
  weight: state.weight,
};
const renderState: SkiState = { ...state };

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function startRun(): void {
  resetSkiState(state);
  state.vz = RUN_IN_SPEED;
  jumpPending = false;
  touch.reset();
  prevResets = 0;
  prevRampJumps = 0;
  renderInterpolated = false;
  phase = "playing";
  loop.setPaused(false);
  hud.hideOverlay();
  hud.showStart({ seed, save, legacy });
  renderer.resetEffects();
  renderer.snapCamera(state);
}

function savePhoto(): void {
  try {
    const result = renderer.captureFrame(state, {
      width: Math.max(16, Math.floor(window.innerWidth * 2)),
      height: Math.max(16, Math.floor(window.innerHeight * 2)),
    });
    const link = document.createElement("a");
    link.href = result.png;
    link.download = `snow-photo-${Date.now()}.png`;
    link.click();
  } catch (error) {
    console.warn("photo capture failed", error);
  }
}

function pauseGame(): void {
  if (phase !== "playing") return;
  phase = "paused";
  touch.reset();
  loop.setPaused(true);
  hud.setPaused();
}

function resumeGame(): void {
  if (phase !== "paused") return;
  phase = "playing";
  loop.setPaused(false);
  hud.hideOverlay();
}

function handleFinish(): void {
  if (phase !== "playing" || !state.finished) return;
  phase = "finished";
  touch.reset();
  loop.setPaused(true);
  const result = {
    time: state.time,
    score: state.jumpScore,
    distance: Math.max(0, state.z - START_Z),
  };
  const recorded = recordRun(save, result);
  save = recorded.save;
  hud.showFinish(state, recorded.newBestTime, recorded.newBestScore);
}

const loop = createGameLoop((dt: number) => {
  const activeInput = combineSkiInput(input.getSkiInput(jumpPending), touch.readInput());
  jumpPending = false;
  stepSki(state, activeInput, dt, { world });
  if (state.resets > prevResets) {
    prevResets = state.resets;
    hud.flash("越界：已重置到雪道内");
    renderInterpolated = false;
    renderer.snapCamera(state);
  }
  if (state.rampJumps > prevRampJumps) {
    prevRampJumps = state.rampJumps;
    hud.flash("跳台起跳！");
  }
});

function autoPause(): void {
  if (phase === "playing") pauseGame();
}

if (!testMode) {
  window.addEventListener("blur", autoPause);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) autoPause();
  });
}

function frame(now: number): void {
  const dt = lastFrameTime === null ? 0.016 : Math.min(0.05, Math.max(0, (now - lastFrameTime) / 1000));
  lastFrameTime = now;

  if (phase === "playing") {
    const pausePressed = input.consumePressed("KeyP") || input.consumePressed("Escape");
    if (pausePressed) {
      pauseGame();
    } else if (input.consumePressed("KeyR")) {
      startRun();
    } else {
      if (input.consumePressed("Space") || touch.consumeJump()) jumpPending = true;
      if (input.consumePressed("KeyF")) savePhoto();
      prevRenderFields.x = state.x;
      prevRenderFields.y = state.y;
      prevRenderFields.z = state.z;
      prevRenderFields.heading = state.heading;
      prevRenderFields.edge = state.edge;
      prevRenderFields.weight = state.weight;
      const { steps, alpha } = loop.frame(now);
      if (state.finished) handleFinish();
      if (!renderInterpolated) {
        Object.assign(renderState, state);
        renderInterpolated = true;
      } else if (steps > 0) {
        Object.assign(renderState, state);
        renderState.x = lerp(prevRenderFields.x, state.x, alpha);
        renderState.y = lerp(prevRenderFields.y, state.y, alpha);
        renderState.z = lerp(prevRenderFields.z, state.z, alpha);
        renderState.heading = lerp(prevRenderFields.heading, state.heading, alpha);
        renderState.edge = lerp(prevRenderFields.edge, state.edge, alpha);
        renderState.weight = lerp(prevRenderFields.weight, state.weight, alpha);
      }
    }
  } else if (phase === "paused") {
    const pausePressed = input.consumePressed("KeyP") || input.consumePressed("Escape");
    if (pausePressed) {
      resumeGame();
    } else if (input.consumePressed("KeyR")) {
      startRun();
    }
  } else {
    if (input.consumePressed("KeyR")) startRun();
    if (phase === "finished") {
      input.consumePressed("KeyP");
      input.consumePressed("Escape");
      input.consumePressed("Space");
    }
  }

  input.endFrame();
  hud.update(state, { seed, save, legacy, ramps: world.ramps });
  renderer.render(renderState, dt, now / 1000);
  requestAnimationFrame(frame);
}

hud.update(state, { seed, save, legacy, ramps: world.ramps });
hud.showStart({ seed, save, legacy });
renderer.render(renderState, 0.016, 0);
requestAnimationFrame(frame);
