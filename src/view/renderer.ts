import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  ADAPTIVE_DPR_WINDOW_FRAMES,
  adaptiveDprWindow,
  isSoftwareRenderer,
  qualityProfile,
  type QualityProfile,
  type QualityTier,
} from "../quality.ts";
import { corridorHalfWidth, heightAt, normalAt } from "../sim/heightfield.ts";
import type { SkiState } from "../sim/ski.ts";
import {
  ENV_MAP_INTENSITY,
  LOW_LIGHT_TOKENS,
  SKY_PRESETS,
  STYLE,
  TONE_TOKENS,
  type WeatherPreset,
  type WeatherTokens,
} from "../style.ts";
import {
  ROCK_HALF_HEIGHT_FACTOR,
  ROCK_RADIUS_X_FACTOR,
  ROCK_RADIUS_Z_FACTOR,
  TREE_CANOPY_BASE,
  TREE_CANOPY_HEIGHT,
  TREE_CANOPY_RADIUS,
  TREE_TRUNK_BOTTOM_RADIUS,
  TREE_TRUNK_HEIGHT,
  TREE_TRUNK_TOP_RADIUS,
  rockGeometry,
  treeGeometry,
} from "../world/geometry.ts";
import { mulberry32, type World } from "../world/mountain.ts";

const TERRAIN_MIN_X = -170;
const TERRAIN_MAX_X = 170;
const TERRAIN_MIN_Z = -40;
const TERRAIN_MAX_Z = 1400;
const TERRAIN_STEP = 2;

const SUN_OFFSET = new THREE.Vector3(-70, 140, -50);
const SUN_DIRECTION = SUN_OFFSET.clone().normalize();
const UP = new THREE.Vector3(0, 1, 0);
const SNOW_RNG_SEED = 0xc0ffee;
const SPRAY_RNG_SEED = 0x5eed5;
const SNOW_OPACITY = 0.72;

const TERRAIN_SKIRT_WIDTH = 90;
const TERRAIN_SKIRT_COLUMNS = 6;
const RIDGE_SEGMENTS = 64;
const RIDGE_HALF_WIDTH = 900;
const RIDGE_BOTTOM_Y = -160;

const TRAIL_CAPACITY = 256;
const TRAIL_SPACING = 0.9;
const TRAIL_LENGTH = 0.95;
const TRAIL_LIFETIME = 10;
const TRAIL_FADE_TIME = 2;
const TRAIL_OFFSET = 0.3;

const SPRAY_CAPACITY = 192;
const SPRAY_GRAVITY = 6;

const WEATHER_TRANSITION_SECONDS = 1.5;

const TERRAIN_TEXTURE_SEED = 0x7e44a1;

interface Snowflake {
  x: number;
  y: number;
  z: number;
  speed: number;
  phase: number;
}

interface SprayParticle {
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

interface RidgeSpec {
  z: number;
  minHeight: number;
  maxHeight: number;
  color: string;
  seed: number;
  renderOrder: number;
}

const RIDGE_SPECS: readonly RidgeSpec[] = [
  { z: 520, minHeight: 60, maxHeight: 90, color: STYLE.ridgeNear, seed: 0x1a2b3c, renderOrder: -950 },
  { z: 600, minHeight: 80, maxHeight: 125, color: STYLE.ridgeMid, seed: 0x2b3c4d, renderOrder: -940 },
  { z: 700, minHeight: 100, maxHeight: 160, color: STYLE.ridgeFar, seed: 0x3c4d5e, renderOrder: -930 },
];

interface DisjointTimerQueryExt {
  TIME_ELAPSED_EXT: number;
  QUERY_RESULT_AVAILABLE: number;
  QUERY_RESULT: number;
  GPU_DISJOINT_EXT: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function readContextRendererInfo(gl: WebGLRenderingContext | WebGL2RenderingContext): string | null {
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const raw = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return typeof raw === "string" ? raw : null;
  } catch {
    return null;
  }
}

function createFlakeTexture(): THREE.CanvasTexture | null {
  try {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const gradient = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.45, "rgba(255,255,255,0.85)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 32, 32);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  } catch {
    return null;
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

/** 屏幕右转（edge>0）时绕 z 轴正向旋转，身体顶部朝 -x（屏幕右）。 */
export function leanTarget(edge: number): number {
  return edge * 0.28;
}

export interface PoseInput {
  edge: number;
  weight: number;
  grounded: boolean;
  airTime?: number;
}

export interface PoseTargets {
  lean: number;
  pitch: number;
  scaleY: number;
  skiRoll: number;
  torsoPitch: number;
  upperLean: number;
  headPitch: number;
  armL: number;
  armR: number;
  forearmL: number;
  forearmR: number;
  legL: number;
  legR: number;
}

/** 纯函数：根据滑行状态给出骑手各关节目标角（P0-2 + P2-1）。 */
export function poseTargets(state: PoseInput, time: number): PoseTargets {
  const edge = clamp(Number.isFinite(state.edge) ? state.edge : 0, -1, 1);
  const weight = clamp(Number.isFinite(state.weight) ? state.weight : 0, -1, 1);
  const grounded = state.grounded === true;
  const forwardWeight = Math.max(0, weight);
  const lean = leanTarget(edge) * 1.5;
  const pitch = grounded ? 0.06 + 0.10 * forwardWeight : -0.15;
  const scaleY = grounded ? 1 - forwardWeight * 0.10 - Math.abs(edge) * 0.04 : 1.03;
  const skiRoll = edge * 0.42;
  const torsoPitch = grounded ? 0.15 + 0.25 * forwardWeight : -0.25;
  const upperLean = -edge * 0.15;
  const headPitch = grounded ? -torsoPitch * 0.4 : 0.1;
  const bob = Math.sin(time * 5.5) * 0.06 * Math.abs(edge);
  const armL = (grounded ? 0.35 : 0.85) - edge * 0.25 + bob;
  const armR = (grounded ? 0.35 : 0.85) + edge * 0.25 - bob;
  const forearmL = -0.75 + edge * 0.15;
  const forearmR = -0.75 - edge * 0.15;
  const legL = grounded ? 0.3 * forwardWeight + 0.08 * Math.abs(edge) : 0.5;
  const legR = grounded ? 0.3 * forwardWeight - 0.08 * Math.abs(edge) : 0.5;
  return { lean, pitch, scaleY, skiRoll, torsoPitch, upperLean, headPitch, armL, armR, forearmL, forearmR, legL, legR };
}

/**
 * 纯函数：edge 过零 ±0.05 滞回阈值且接地、距上次植杖 ≥0.4 s 时触发一次植杖。
 * 使用滞回阈值（prev > +0.05 且当前 ≤ +0.05，或 prev < -0.05 且当前 ≥ -0.05），
 * 即使单帧 edge 变化跨过零附近的整个窗口也能稳定触发。
 */
export function polePlantDue(
  prevEdge: number,
  edge: number,
  grounded: boolean,
  now: number,
  lastPlant: number,
): boolean {
  if (!grounded) return false;
  if (now - lastPlant < 0.4) return false;
  return (prevEdge > 0.05 && edge <= 0.05) || (prevEdge < -0.05 && edge >= -0.05);
}

/** 纯函数：雪痕宽度（m），全压刃约 0.24 m（P1-1）。 */
export function trailWidthForEdge(edge: number): number {
  return 0.1 + 0.14 * Math.abs(clamp(edge, -1, 1));
}

/** 纯函数：喷雪发射率（粒/秒），上限 150（P1-2）。 */
export function sprayEmissionRate(speed: number, edge: number, weight: number): number {
  const safeSpeed = Math.max(0, Number.isFinite(speed) ? speed : 0);
  const e = Math.abs(clamp(Number.isFinite(edge) ? edge : 0, -1, 1));
  const w = Math.max(0, clamp(Number.isFinite(weight) ? weight : 0, -1, 1));
  return Math.min(150, safeSpeed * (0.9 * e + 0.25 * w));
}

/** 纯函数：落地雪爆粒数，上一帧滞空 >0.2 s 满额 28，否则减半 14（P1-2）。 */
export function landingSprayCount(prevAirTime: number): number {
  return prevAirTime > 0.2 ? 28 : 14;
}

/** 纯函数：相机滚转目标（rad），接地 ±0.045、腾空 ±0.02（P0-3）。 */
export function cameraRollTarget(edge: number, grounded: boolean): number {
  const e = clamp(Number.isFinite(edge) ? edge : 0, -1, 1);
  if (e === 0) return 0;
  return grounded ? -e * 0.045 : -e * 0.02;
}

/** 纯函数：落地相机下沉量（m），上限 0.22（P0-3）。 */
export function cameraDipForAirTime(prevAirTime: number): number {
  const air = Math.max(0, Number.isFinite(prevAirTime) ? prevAirTime : 0);
  return Math.min(0.22, 0.08 + air * 0.12);
}

/** 纯函数：落地压缩比例 0.86 → 1.0，持续 0.25 s（P2-1）；timer 为剩余恢复时间。 */
export function landingScaleForTimer(timer: number): number {
  if (!(timer > 0)) return 1;
  const remaining = Math.min(timer, 0.25);
  return lerp(0.86, 1, 1 - remaining / 0.25);
}

export interface TerrainColorFactors {
  steep: number;
  ripple: number;
  facing: number;
  mix: number;
}

/** 纯函数：雪面多频起伏 + 迎光/背光方向明暗（P0-1）。 */
export function terrainColorFactors(x: number, z: number, nx: number, ny: number, nz: number): TerrainColorFactors {
  const steep = clamp((1 - ny) * 2.6, 0, 1);
  const ripple =
    0.5 +
    0.5 *
      (0.55 * Math.sin(x * 0.08 + z * 0.05) +
        0.3 * Math.sin(x * 0.21 - z * 0.13) +
        0.15 * Math.sin(z * 0.37 + x * 0.19));
  const facing = clamp(nx * SUN_DIRECTION.x + ny * SUN_DIRECTION.y + nz * SUN_DIRECTION.z, 0, 1);
  const mix = clamp(0.3 + 0.55 * ripple + 0.15 * facing - 0.15 * steep, 0, 1);
  return { steep, ripple, facing, mix };
}

function tileValueNoise(size: number, period: number, rng: () => number): Float32Array {
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();
  const out = new Float32Array(size * size);
  const scale = period / size;
  for (let y = 0; y < size; y++) {
    const gy = y * scale;
    const y0 = Math.floor(gy) % period;
    const y1 = (y0 + 1) % period;
    const fy = gy - Math.floor(gy);
    const sy = fy * fy * (3 - 2 * fy);
    for (let x = 0; x < size; x++) {
      const gx = x * scale;
      const x0 = Math.floor(gx) % period;
      const x1 = (x0 + 1) % period;
      const fx = gx - Math.floor(gx);
      const sx = fx * fx * (3 - 2 * fx);
      const a = grid[y0 * period + x0] * (1 - sx) + grid[y0 * period + x1] * sx;
      const b = grid[y1 * period + x0] * (1 - sx) + grid[y1 * period + x1] * sx;
      out[y * size + x] = a * (1 - sy) + b * sy;
    }
  }
  return out;
}

/** 纯函数：固定种子 4 层 fbm + 细颗粒高度场，范围约 [0,1]。 */
export function createTerrainHeightField(size: number, seed: number): Float32Array {
  const rng = mulberry32(seed);
  const field = new Float32Array(size * size);
  const octaves: readonly [number, number][] = [
    [8, 0.5],
    [16, 0.26],
    [32, 0.15],
    [64, 0.09],
  ];
  let total = 0;
  for (const [period, amp] of octaves) {
    const noise = tileValueNoise(size, period, rng);
    for (let i = 0; i < field.length; i++) field[i] += noise[i] * amp;
    total += amp;
  }
  for (let i = 0; i < field.length; i++) field[i] = field[i] / total + (rng() - 0.5) * 0.08;
  return field;
}

/** 纯函数：高度场中心差分 -> 切线空间法线 RGBA 字节。 */
export function terrainNormalBytes(height: Float32Array, size: number, strength: number): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number): number => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      data[i] = Math.round((-dx / len * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((dy / len * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((1 / len * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  return data;
}

/** 纯函数：256² 粗糙度噪声，G 通道映射到 0.78–0.96。 */
export function terrainRoughnessBytes(size: number, seed: number): Uint8Array {
  const rng = mulberry32(seed);
  const noise = tileValueNoise(size, 16, rng);
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const value = Math.round((0.78 + clamp(noise[i], 0, 1) * 0.18) * 255);
    data[i * 4] = value;
    data[i * 4 + 1] = value;
    data[i * 4 + 2] = value;
    data[i * 4 + 3] = 255;
  }
  return data;
}

export function resolveWeatherTokens(preset: WeatherPreset, quality: QualityTier): WeatherTokens {
  const base = SKY_PRESETS[preset];
  if (preset === "day" && quality === "low") {
    return {
      ...base,
      hemiSky: LOW_LIGHT_TOKENS.hemiSky,
      hemiGround: LOW_LIGHT_TOKENS.hemiGround,
      hemiIntensity: LOW_LIGHT_TOKENS.hemiIntensity,
      sunColor: LOW_LIGHT_TOKENS.sunColor,
      sunIntensity: LOW_LIGHT_TOKENS.sunIntensity,
      fillColor: LOW_LIGHT_TOKENS.fillColor,
      fillIntensity: LOW_LIGHT_TOKENS.fillIntensity,
    };
  }
  return { ...base };
}

function cloneWeather(tokens: WeatherTokens): WeatherTokens {
  return { ...tokens };
}

function lerpWeather(from: WeatherTokens, to: WeatherTokens, t: number, out: WeatherTokens): void {
  out.skyZenith = `#${new THREE.Color(from.skyZenith).lerp(new THREE.Color(to.skyZenith), t).getHexString()}`;
  out.skyHorizon = `#${new THREE.Color(from.skyHorizon).lerp(new THREE.Color(to.skyHorizon), t).getHexString()}`;
  out.skyNadir = `#${new THREE.Color(from.skyNadir).lerp(new THREE.Color(to.skyNadir), t).getHexString()}`;
  out.hemiSky = `#${new THREE.Color(from.hemiSky).lerp(new THREE.Color(to.hemiSky), t).getHexString()}`;
  out.hemiGround = `#${new THREE.Color(from.hemiGround).lerp(new THREE.Color(to.hemiGround), t).getHexString()}`;
  out.sunColor = `#${new THREE.Color(from.sunColor).lerp(new THREE.Color(to.sunColor), t).getHexString()}`;
  out.fillColor = `#${new THREE.Color(from.fillColor).lerp(new THREE.Color(to.fillColor), t).getHexString()}`;
  out.fogColor = `#${new THREE.Color(from.fogColor).lerp(new THREE.Color(to.fogColor), t).getHexString()}`;
  out.hemiIntensity = lerp(from.hemiIntensity, to.hemiIntensity, t);
  out.sunIntensity = lerp(from.sunIntensity, to.sunIntensity, t);
  out.fillIntensity = lerp(from.fillIntensity, to.fillIntensity, t);
  out.fogNear = lerp(from.fogNear, to.fogNear, t);
  out.fogFar = lerp(from.fogFar, to.fogFar, t);
  out.snowOpacity = lerp(from.snowOpacity, to.snowOpacity, t);
  out.snowSizeScale = lerp(from.snowSizeScale, to.snowSizeScale, t);
}

export interface SnowRendererStats {
  calls: number;
  triangles: number;
  points: number;
  lines: number;
  geometries: number;
  textures: number;
}

export interface SnowTestTelemetry {
  x: number;
  heading: number;
  modelYaw: number;
  leanZ: number;
  y: number;
  z: number;
  speed: number;
  grounded: boolean;
  frames: number;
  quality: QualityTier;
  rendererInfo: string | null;
  gpuTimer: boolean;
  render: SnowRendererStats;
}

export interface SnowBenchPercentiles {
  p50: number;
  p95: number;
  min: number;
  max: number;
}

export interface SnowBenchSample {
  frames: number;
  timerQuery: boolean;
  gpuTimerMs: number | null;
  finishMs: SnowBenchPercentiles;
}

/**
 * __snowCapture 参数契约（仅 ?capture=1 挂载）：缺省值见 captureFrame。
 * edge/weight/grounded/speed 可显式指定，用于覆盖骑手姿态与腾空状态。
 */
export interface SnowCaptureOptions {
  z?: number;
  x?: number;
  heading?: number;
  edge?: number;
  weight?: number;
  grounded?: boolean;
  speed?: number;
  width?: number;
  height?: number;
}

export interface SnowCapturePose {
  x: number;
  y: number;
  z: number;
  heading: number;
  edge: number;
  weight: number;
  grounded: boolean;
  speed: number;
}

export interface SnowCaptureResult {
  /** 实际导出像素宽高（固定 DPR=1，等于绘制缓冲尺寸）。 */
  width: number;
  height: number;
  /** data:image/png;base64,...（已完成垂直翻转）。 */
  png: string;
  quality: QualityTier;
  pose: SnowCapturePose;
}

export interface RendererOptions {
  quality?: QualityTier;
  dpr?: number | null;
  weather?: WeatherPreset;
}

export class Renderer {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly webgl: THREE.WebGLRenderer;

  private readonly quality: QualityTier;
  private readonly profile: QualityProfile;
  private readonly rendererInfo: string | null;
  private readonly timerQueryExt: DisjointTimerQueryExt | null;
  private readonly dprOverride: number | null;

  private readonly playerRoot: THREE.Group;
  private readonly playerBody: THREE.Group;
  private readonly snow: THREE.Points;
  private snowMaterial!: THREE.PointsMaterial;
  private readonly snowData: Snowflake[] = [];
  private readonly snowPositions: Float32Array;
  private readonly snowRng: () => number;
  private readonly snowCount: number;

  private readonly hemi: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;
  private readonly fill: THREE.DirectionalLight;
  private readonly sunTarget = new THREE.Vector3();
  private readonly skyDome: THREE.Mesh;
  private skyPosition!: THREE.BufferAttribute;
  private skyColors!: Float32Array;
  private readonly ridgeMeshes: THREE.Mesh[] = [];
  private readonly horizonGlow: THREE.Mesh;
  private readonly blobShadow: THREE.Mesh;
  private readonly tmpNormal = new THREE.Vector3();
  private composer: EffectComposer | null = null;
  private gradePass: ShaderPass | null = null;
  private envTarget: THREE.WebGLRenderTarget | null = null;

  private readonly trailMesh: THREE.InstancedMesh;
  private readonly trailBirth = new Float32Array(TRAIL_CAPACITY).fill(Number.NEGATIVE_INFINITY);
  private readonly trailDummy = new THREE.Object3D();
  private readonly trailColor = new THREE.Color();
  private readonly trailTrackColor = new THREE.Color(STYLE.snowTrack);
  private readonly trailSnowColor = new THREE.Color(STYLE.terrainSnowLight);
  private trailCursor = 0;
  private trailDistance = 0;
  private trailLastX = 0;
  private trailLastZ = 0;
  private trailHasLast = false;

  private readonly spray: THREE.Points;
  private sprayPositions!: Float32Array;
  private readonly sprayData: SprayParticle[] = [];
  private readonly sprayRng: () => number;
  private sprayCursor = 0;
  private sprayAccum = 0;
  private sprayLastLandings = 0;
  private sprayPrevAirTime = 0;

  private skiLeft!: THREE.Group;
  private skiRight!: THREE.Group;
  private torsoGroup!: THREE.Group;
  private headGroup!: THREE.Group;
  private armLeft!: THREE.Group;
  private armRight!: THREE.Group;
  private forearmLeft!: THREE.Group;
  private forearmRight!: THREE.Group;
  private legLeft!: THREE.Group;
  private legRight!: THREE.Group;

  private weatherFrom: WeatherTokens;
  private weatherTo: WeatherTokens;
  private readonly weatherCurrent: WeatherTokens;
  private weatherT = 1;

  private readonly frameIntervals = new Float32Array(ADAPTIVE_DPR_WINDOW_FRAMES);
  private frameIntervalIndex = 0;
  private frameIntervalCount = 0;
  private adaptiveScale = 1;
  private adaptiveUpFrames = 0;

  private readonly camPos = new THREE.Vector3(0, 12, -12);
  private readonly lookTarget = new THREE.Vector3(0, 0, 20);
  private readonly tmpDesired = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();
  private cameraReady = false;
  private snapPose = false;
  private capturing = false;
  private currentFov = 62;
  private lastHeading = 0;
  private frames = 0;
  private benchTime = 1;
  private lastElapsed = 0;
  private camRoll = 0;
  private camDip = 0;
  private lastLandings = 0;
  private prevAirTime = 0;
  private lastPoseLandings = 0;
  private landingTimer = 0;
  private poseTime = 0;
  private prevEdge = 0;
  private lastPlantTime = -10;
  private plantTimer = 0;

  private effectivePixelRatio(): number {
    if (this.dprOverride !== null) return this.dprOverride;
    const base = Math.min(window.devicePixelRatio || 1, this.profile.dprCap);
    return base * this.adaptiveScale;
  }

  private applyPixelRatio(): void {
    const ratio = this.effectivePixelRatio();
    this.webgl.setPixelRatio(ratio);
    if (this.composer) this.composer.setPixelRatio(ratio);
  }

  private readonly onResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.applyPixelRatio();
    this.webgl.setSize(width, height);
    if (this.composer) {
      this.composer.setPixelRatio(this.effectivePixelRatio());
      this.composer.setSize(width, height);
    }
  };

  constructor(container: HTMLElement, world: World, options: RendererOptions = {}) {
    this.quality = options.quality ?? "med";
    this.profile = qualityProfile(this.quality);
    this.snowCount = this.profile.snowCount;
    this.dprOverride = typeof options.dpr === "number" && Number.isFinite(options.dpr) ? options.dpr : null;

    this.webgl = new THREE.WebGLRenderer({ antialias: !this.profile.postprocess, powerPreference: "high-performance" });
    this.webgl.setPixelRatio(this.effectivePixelRatio());
    this.webgl.setSize(window.innerWidth, window.innerHeight);
    this.webgl.outputColorSpace = THREE.SRGBColorSpace;
    this.webgl.toneMapping = THREE.NeutralToneMapping;
    this.webgl.toneMappingExposure = TONE_TOKENS.exposure;
    this.webgl.shadowMap.enabled = this.profile.shadows;
    this.webgl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.webgl.info.autoReset = false;
    container.appendChild(this.webgl.domElement);

    const context = this.webgl.getContext();
    this.rendererInfo = readContextRendererInfo(context);
    try {
      this.timerQueryExt = context.getExtension("EXT_disjoint_timer_query_webgl2") as DisjointTimerQueryExt | null;
    } catch {
      this.timerQueryExt = null;
    }

    const initialWeather = resolveWeatherTokens(options.weather ?? "day", this.quality);
    this.weatherFrom = cloneWeather(initialWeather);
    this.weatherTo = cloneWeather(initialWeather);
    this.weatherCurrent = cloneWeather(initialWeather);
    this.weatherT = 1;
    const lightTokens: WeatherTokens = this.weatherCurrent;

    this.scene = new THREE.Scene();
    const fogColor = new THREE.Color(lightTokens.fogColor);
    this.scene.background = fogColor.clone();
    this.scene.fog = new THREE.Fog(fogColor, lightTokens.fogNear, lightTokens.fogFar);

    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 900);

    this.hemi = new THREE.HemisphereLight(lightTokens.hemiSky, lightTokens.hemiGround, lightTokens.hemiIntensity);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(lightTokens.sunColor, lightTokens.sunIntensity);
    this.sun.position.copy(SUN_OFFSET);
    this.scene.add(this.sun);
    if (this.profile.shadows) {
      this.sun.castShadow = true;
      const size = this.profile.shadowMapSize;
      this.sun.shadow.mapSize.set(size, size);
      const half = this.profile.shadowRange / 2;
      const shadowCamera = this.sun.shadow.camera;
      shadowCamera.left = -half;
      shadowCamera.right = half;
      shadowCamera.top = half;
      shadowCamera.bottom = -half;
      shadowCamera.near = 20;
      shadowCamera.far = 340;
      shadowCamera.updateProjectionMatrix();
      this.sun.shadow.bias = -0.0005;
      this.sun.shadow.normalBias = 0.06;
      this.scene.add(this.sun.target);
    }

    this.fill = new THREE.DirectionalLight(lightTokens.fillColor, lightTokens.fillIntensity);
    this.fill.position.set(50, 40, 120);
    this.scene.add(this.fill);

    if (this.profile.pmrem) {
      try {
        const pmrem = new THREE.PMREMGenerator(this.webgl);
        const envScene = new RoomEnvironment();
        this.envTarget = pmrem.fromScene(envScene, 0.04);
        this.scene.environment = this.envTarget.texture;
        this.scene.environmentIntensity = ENV_MAP_INTENSITY;
        envScene.dispose();
        pmrem.dispose();
      } catch {
        this.envTarget = null;
      }
    }

    this.skyDome = this.buildSkyDome();
    this.scene.add(this.skyDome);
    for (const spec of RIDGE_SPECS) {
      const ridge = this.buildRidgeLayer(spec);
      this.ridgeMeshes.push(ridge);
      this.scene.add(ridge);
    }
    this.horizonGlow = this.buildHorizonGlow();
    this.scene.add(this.horizonGlow);

    this.scene.add(this.buildTerrain());
    this.scene.add(this.buildTerrainSkirts());
    this.addTrailMarkers();
    this.addTrees(world);
    this.addRocks(world);
    this.addRamps(world);

    this.trailMesh = this.buildTrailPool();
    this.scene.add(this.trailMesh);

    this.blobShadow = this.buildBlobShadow();
    this.scene.add(this.blobShadow);

    this.playerRoot = new THREE.Group();
    this.playerBody = new THREE.Group();
    this.playerRoot.add(this.playerBody);
    this.buildSkier(this.playerBody);
    this.scene.add(this.playerRoot);

    this.snowRng = mulberry32(SNOW_RNG_SEED);
    this.snowPositions = new Float32Array(this.snowCount * 3);
    for (let i = 0; i < this.snowCount; i++) {
      this.snowData.push({
        x: (this.snowRng() * 2 - 1) * 45,
        y: this.snowRng() * 26,
        z: (this.snowRng() * 2 - 1) * 45,
        speed: 1.2 + this.snowRng() * 1.6,
        phase: this.snowRng() * Math.PI * 2,
      });
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute("position", new THREE.BufferAttribute(this.snowPositions, 3));
    const flakeTexture = createFlakeTexture();
    this.snowMaterial = new THREE.PointsMaterial({
      color: new THREE.Color(STYLE.snowflake),
      map: flakeTexture ?? undefined,
      size: this.profile.snowSize,
      transparent: true,
      opacity: SNOW_OPACITY,
      depthWrite: false,
      sizeAttenuation: true,
      alphaTest: flakeTexture ? 0.02 : 0,
    });
    this.snow = new THREE.Points(snowGeo, this.snowMaterial);
    this.snow.frustumCulled = false;
    this.scene.add(this.snow);

    this.sprayRng = mulberry32(SPRAY_RNG_SEED);
    this.sprayPositions = new Float32Array(SPRAY_CAPACITY * 3);
    for (let i = 0; i < SPRAY_CAPACITY; i++) {
      this.sprayPositions[i * 3 + 1] = -9999;
      this.sprayData.push({ vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1 });
    }
    const sprayGeo = new THREE.BufferGeometry();
    sprayGeo.setAttribute("position", new THREE.BufferAttribute(this.sprayPositions, 3));
    const sprayMat = new THREE.PointsMaterial({
      color: new THREE.Color(STYLE.snowflake),
      map: flakeTexture ?? undefined,
      size: 0.18,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      sizeAttenuation: true,
      alphaTest: flakeTexture ? 0.02 : 0,
    });
    this.spray = new THREE.Points(sprayGeo, sprayMat);
    this.spray.frustumCulled = false;
    this.scene.add(this.spray);

    if (this.profile.postprocess) {
      const target = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
        type: THREE.HalfFloatType,
        samples: 4,
      });
      this.composer = new EffectComposer(this.webgl, target);
      this.composer.setPixelRatio(this.webgl.getPixelRatio());
      this.composer.setSize(window.innerWidth, window.innerHeight);
      this.composer.addPass(new RenderPass(this.scene, this.camera));

      // 软件渲染器（swiftshader/llvmpipe）上 GTAO 会重绘整场景、Bloom 多级模糊，
      // 无头冒烟会超时；仅对硬件 GPU 启用完整栈，软件路径保留调色/暗角/速度线。
      if (!isSoftwareRenderer(this.rendererInfo)) {
        const gtao = new GTAOPass(this.scene, this.camera, window.innerWidth, window.innerHeight);
        gtao.updateGtaoMaterial({ radius: 0.35, samples: 16, thickness: 1, distanceExponent: 1 });
        gtao.blendIntensity = 0.85;
        this.composer.addPass(gtao);

        const bloom = new UnrealBloomPass(
          new THREE.Vector2(window.innerWidth, window.innerHeight),
          0.3,
          0.4,
          0.9,
        );
        this.composer.addPass(bloom);
      }

      const gradeShader = {
        uniforms: {
          tDiffuse: { value: null },
          lift: { value: new THREE.Vector3(0.98, 1.0, 1.03) },
          gain: { value: new THREE.Vector3(1.03, 1.0, 0.97) },
          saturation: { value: 1.05 },
          contrast: { value: 1.03 },
          vignette: { value: 0.16 },
          speedLine: { value: 0 },
          aspect: { value: window.innerWidth / window.innerHeight },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D tDiffuse;
          uniform vec3 lift;
          uniform vec3 gain;
          uniform float saturation;
          uniform float contrast;
          uniform float vignette;
          uniform float speedLine;
          uniform float aspect;
          varying vec2 vUv;
          void main() {
            vec4 tex = texture2D(tDiffuse, vUv);
            vec3 color = tex.rgb * gain + lift - 1.0;
            float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
            color = mix(vec3(luma), color, saturation);
            color = (color - 0.5) * contrast + 0.5;
            vec2 centered = vUv - 0.5;
            centered.x *= aspect;
            float dist = length(centered);
            float vig = smoothstep(0.35, 0.95, dist);
            color *= 1.0 - vignette * vig;
            float angle = atan(centered.y, centered.x);
            float streak = 0.5 + 0.5 * sin(angle * 46.0);
            float radial = smoothstep(0.42, 0.92, dist);
            color += speedLine * streak * radial * vec3(0.85, 0.93, 1.0);
            gl_FragColor = vec4(max(color, vec3(0.0)), tex.a);
          }
        `,
      };
      this.gradePass = new ShaderPass(gradeShader);
      this.composer.addPass(this.gradePass);
      this.composer.addPass(new OutputPass());
    }

    this.applyWeather(this.weatherCurrent);
    window.addEventListener("resize", this.onResize);
  }

  /** 快照前同步相机/骑手/特效的瞬时状态，避免 __snowCapture 带入历史姿态。 */
  snapCamera(state?: SkiState): void {
    this.cameraReady = false;
    this.snapPose = true;
    this.camRoll = 0;
    this.camDip = 0;
    this.prevAirTime = 0;
    this.lastPoseLandings = state ? state.landings : this.lastPoseLandings;
    this.sprayLastLandings = state ? state.landings : this.sprayLastLandings;
    this.sprayPrevAirTime = 0;
    this.prevEdge = state ? state.edge : 0;
    this.plantTimer = 0;
    this.landingTimer = 0;
    if (state) {
      this.lastLandings = state.landings;
    }
  }

  /** 切换时段/天气预设；默认 1.5 s 插值，instant=true 用于初始 URL 参数。 */
  setWeather(preset: WeatherPreset, instant = false): void {
    const target = resolveWeatherTokens(preset, this.quality);
    if (instant) {
      this.weatherFrom = cloneWeather(target);
      this.weatherTo = cloneWeather(target);
      Object.assign(this.weatherCurrent, target);
      this.weatherT = 1;
      this.applyWeather(this.weatherCurrent);
      return;
    }
    this.weatherFrom = cloneWeather(this.weatherCurrent);
    this.weatherTo = cloneWeather(target);
    this.weatherT = 0;
  }

  private applyWeather(tokens: WeatherTokens): void {
    const fogColor = new THREE.Color(tokens.fogColor);
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.copy(fogColor);
      this.scene.fog.near = tokens.fogNear;
      this.scene.fog.far = tokens.fogFar;
    }
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(fogColor);
    } else {
      this.scene.background = fogColor.clone();
    }
    this.hemi.color.set(tokens.hemiSky);
    this.hemi.groundColor.set(tokens.hemiGround);
    this.hemi.intensity = tokens.hemiIntensity;
    this.sun.color.set(tokens.sunColor);
    this.sun.intensity = tokens.sunIntensity;
    this.fill.color.set(tokens.fillColor);
    this.fill.intensity = tokens.fillIntensity;
    this.updateSkyColors(tokens.skyZenith, tokens.skyHorizon, tokens.skyNadir);
    this.snowMaterial.opacity = tokens.snowOpacity;
    this.snowMaterial.size = this.profile.snowSize * tokens.snowSizeScale;
  }

  private updateWeather(dt: number): void {
    if (this.weatherT >= 1) return;
    this.weatherT = Math.min(1, this.weatherT + dt / WEATHER_TRANSITION_SECONDS);
    const eased = this.weatherT * this.weatherT * (3 - 2 * this.weatherT);
    lerpWeather(this.weatherFrom, this.weatherTo, eased, this.weatherCurrent);
    this.applyWeather(this.weatherCurrent);
  }

  private updateSkyColors(zenithToken: string, horizonToken: string, nadirToken: string): void {
    const position = this.skyPosition;
    const colors = this.skyColors;
    const horizon = new THREE.Color(horizonToken);
    const zenith = new THREE.Color(zenithToken);
    const nadir = new THREE.Color(nadirToken);
    const color = new THREE.Color();
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      if (y >= 0) {
        const t = Math.pow(clamp(y / 0.55, 0, 1), 0.8);
        color.copy(horizon).lerp(zenith, t);
      } else {
        color.copy(horizon).lerp(nadir, clamp(-y / 0.35, 0, 1));
      }
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
    const attr = this.skyDome.geometry.getAttribute("color") as THREE.BufferAttribute;
    attr.needsUpdate = true;
  }

  /** 捕获/快照时把阴影 target 与 needsUpdate 一并 snap 到当前姿态。 */
  private snapShadow(state: SkiState): void {
    if (!this.profile.shadows) return;
    this.sunTarget.set(state.x, state.y, state.z + 6);
    this.sun.target.position.copy(this.sunTarget);
    this.sun.position.copy(this.sunTarget).add(SUN_OFFSET);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
    this.sun.shadow.needsUpdate = true;
  }

  private buildSkyDome(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(1, 24, 16);
    const position = geo.getAttribute("position") as THREE.BufferAttribute;
    this.skyPosition = position;
    const colors = new Float32Array(position.count * 3);
    this.skyColors = colors;
    const horizon = new THREE.Color(this.weatherCurrent.skyHorizon);
    const zenith = new THREE.Color(this.weatherCurrent.skyZenith);
    const nadir = new THREE.Color(this.weatherCurrent.skyNadir);
    const color = new THREE.Color();
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      if (y >= 0) {
        const t = Math.pow(clamp(y / 0.55, 0, 1), 0.8);
        color.copy(horizon).lerp(zenith, t);
      } else {
        color.copy(horizon).lerp(nadir, clamp(-y / 0.35, 0, 1));
      }
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = "sky-dome";
    mesh.scale.setScalar(600);
    mesh.renderOrder = -1000;
    mesh.frustumCulled = false;
    return mesh;
  }

  /** 相机相对的远景山脊带（P1-3）：先画、不写深度，不参与雾。 */
  private buildRidgeLayer(spec: RidgeSpec): THREE.Mesh {
    const columns = RIDGE_SEGMENTS + 1;
    const positions = new Float32Array(columns * 2 * 3);
    const colors = new Float32Array(columns * 2 * 3);
    const indices = new Uint16Array((columns - 1) * 6);
    const rng = mulberry32(spec.seed);
    const bottom = new THREE.Color(this.weatherCurrent.fogColor);
    const top = new THREE.Color(spec.color);
    const phase1 = rng() * Math.PI * 2;
    const phase2 = rng() * Math.PI * 2;
    const phase3 = rng() * Math.PI * 2;
    const mid = (spec.minHeight + spec.maxHeight) / 2;
    const amp = (spec.maxHeight - spec.minHeight) / 2;
    for (let c = 0; c < columns; c++) {
      const x = -RIDGE_HALF_WIDTH + (2 * RIDGE_HALF_WIDTH * c) / RIDGE_SEGMENTS;
      const wave =
        0.55 * Math.sin(c * 0.17 + phase1) +
        0.3 * Math.sin(c * 0.41 + phase2) +
        0.15 * Math.sin(c * 0.93 + phase3);
      const jitter = (rng() - 0.5) * 0.35;
      const peak = clamp(mid + amp * (wave + jitter), spec.minHeight * 0.75, spec.maxHeight);
      const base = c * 6;
      positions[base] = x;
      positions[base + 1] = RIDGE_BOTTOM_Y;
      positions[base + 2] = spec.z;
      positions[base + 3] = x;
      positions[base + 4] = peak;
      positions[base + 5] = spec.z;
      colors[base] = bottom.r;
      colors[base + 1] = bottom.g;
      colors[base + 2] = bottom.b;
      colors[base + 3] = top.r;
      colors[base + 4] = top.g;
      colors[base + 5] = top.b;
    }
    let i = 0;
    for (let c = 0; c < columns - 1; c++) {
      const a = c * 2;
      const b = a + 1;
      const d = a + 2;
      const e = a + 3;
      indices[i++] = a;
      indices[i++] = b;
      indices[i++] = d;
      indices[i++] = b;
      indices[i++] = e;
      indices[i++] = d;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      fog: false,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `ridge-${spec.z}`;
    mesh.renderOrder = spec.renderOrder;
    mesh.frustumCulled = false;
    return mesh;
  }

  /** 地平线暖光带（P1-3 可选）：薄暖雾，不画与光照矛盾的太阳圆盘。 */
  private buildHorizonGlow(): THREE.Mesh {
    const cols = 8;
    const rows = 4;
    const width = RIDGE_HALF_WIDTH * 2;
    const bottomY = -40;
    const topY = 180;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const bottomColor = new THREE.Color(this.weatherCurrent.fogColor);
    const glowColor = new THREE.Color(STYLE.horizonGlow);
    const color = new THREE.Color();
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      const y = bottomY + (topY - bottomY) * v;
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const x = -RIDGE_HALF_WIDTH + width * u;
        positions.push(x, y, 760);
        const center = 1 - Math.abs(u * 2 - 1);
        const vertical = Math.pow(Math.sin(Math.PI * v), 0.8);
        const glow = vertical * Math.pow(center, 1.4);
        color.copy(bottomColor).lerp(glowColor, clamp(glow, 0, 1));
        colors.push(color.r, color.g, color.b);
      }
    }
    const stride = cols + 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * stride + c;
        const b = a + 1;
        const d = a + stride;
        const e = d + 1;
        indices.push(a, d, b, b, d, e);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      fog: false,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = "horizon-glow";
    mesh.renderOrder = -925;
    mesh.frustumCulled = false;
    return mesh;
  }

  private buildBlobShadow(): THREE.Mesh {
    const geo = new THREE.CircleGeometry(1, 20);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(STYLE.blobShadow),
      transparent: true,
      opacity: this.profile.blobShadowOpacity,
      depthWrite: false,
      fog: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = "blob-shadow";
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    return mesh;
  }

  private applyShadowFlags(object: THREE.Object3D): void {
    if (!this.profile.shadows) return;
    object.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = false;
      }
    });
  }

  private buildTerrain(): THREE.Mesh {
    const cols = Math.round((TERRAIN_MAX_X - TERRAIN_MIN_X) / TERRAIN_STEP) + 1;
    const rows = Math.round((TERRAIN_MAX_Z - TERRAIN_MIN_Z) / TERRAIN_STEP) + 1;
    const positions = new Float32Array(cols * rows * 3);
    const colors = new Float32Array(cols * rows * 3);
    const uvs = new Float32Array(cols * rows * 2);
    const indices = new Uint32Array((cols - 1) * (rows - 1) * 6);

    const snowLight = new THREE.Color(STYLE.terrainSnowLight);
    const snowShade = new THREE.Color(STYLE.terrainSnowShade);
    const rockTint = new THREE.Color(STYLE.terrainRockTint);
    const color = new THREE.Color();

    let p = 0;
    let uv = 0;
    for (let r = 0; r < rows; r++) {
      const z = TERRAIN_MIN_Z + r * TERRAIN_STEP;
      for (let c = 0; c < cols; c++) {
        const x = TERRAIN_MIN_X + c * TERRAIN_STEP;
        const y = heightAt(x, z);
        positions[p] = x;
        positions[p + 1] = y;
        positions[p + 2] = z;
        uvs[uv++] = (x - TERRAIN_MIN_X) / (TERRAIN_MAX_X - TERRAIN_MIN_X);
        uvs[uv++] = (z - TERRAIN_MIN_Z) / (TERRAIN_MAX_Z - TERRAIN_MIN_Z);

        const n = normalAt(x, z, 1);
        const factors = terrainColorFactors(x, z, n.nx, n.ny, n.nz);
        color.copy(snowShade).lerp(snowLight, factors.mix);
        color.lerp(rockTint, factors.steep * 0.55);
        colors[p] = color.r;
        colors[p + 1] = color.g;
        colors[p + 2] = color.b;
        p += 3;
      }
    }

    let i = 0;
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c;
        const b = a + 1;
        const d = a + cols;
        const e = d + 1;
        indices[i++] = a;
        indices[i++] = d;
        indices[i++] = b;
        indices[i++] = b;
        indices[i++] = d;
        indices[i++] = e;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.86,
      metalness: 0,
      normalMap: this.createTerrainNormalMap(),
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughnessMap: this.createTerrainRoughnessMap(),
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = "terrain";
    mesh.receiveShadow = this.profile.shadows;
    return mesh;
  }

  private createTerrainNormalMap(): THREE.DataTexture {
    const size = 512;
    const height = createTerrainHeightField(size, TERRAIN_TEXTURE_SEED);
    const bytes = terrainNormalBytes(height, size, 18);
    const texture = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(21, 90);
    texture.needsUpdate = true;
    return texture;
  }

  private createTerrainRoughnessMap(): THREE.DataTexture {
    const size = 256;
    const bytes = terrainRoughnessBytes(size, TERRAIN_TEXTURE_SEED ^ 0x51f15e);
    const texture = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(21, 90);
    texture.needsUpdate = true;
    return texture;
  }

  /** 地形侧向 90 m 裙边（P1-3）：内缘沿用顶点色公式，外缘过渡到雾色，只改渲染网格。 */
  private buildTerrainSkirts(): THREE.Group {
    const group = new THREE.Group();
    group.name = "terrain-skirts";
    const snowLight = new THREE.Color(STYLE.terrainSnowLight);
    const snowShade = new THREE.Color(STYLE.terrainSnowShade);
    const rockTint = new THREE.Color(STYLE.terrainRockTint);
    const fogColor = new THREE.Color(STYLE.skyHorizon);
    const color = new THREE.Color();
    const rows = Math.round((TERRAIN_MAX_Z - TERRAIN_MIN_Z) / TERRAIN_STEP) + 1;
    const cols = TERRAIN_SKIRT_COLUMNS + 1;
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.94,
      metalness: 0,
    });
    for (const side of [-1, 1]) {
      const positions = new Float32Array(cols * rows * 3);
      const colors = new Float32Array(cols * rows * 3);
      const uvs = new Float32Array(cols * rows * 2);
      const indices = new Uint32Array((cols - 1) * (rows - 1) * 6);
      let p = 0;
      let uv = 0;
      for (let r = 0; r < rows; r++) {
        const z = TERRAIN_MIN_Z + r * TERRAIN_STEP;
        for (let c = 0; c < cols; c++) {
          const t = c / (cols - 1);
          const x = side * (TERRAIN_MAX_X + TERRAIN_SKIRT_WIDTH * t);
          const y = heightAt(x, z);
          positions[p] = x;
          positions[p + 1] = y;
          positions[p + 2] = z;
          uvs[uv++] = (x - TERRAIN_MIN_X) / (TERRAIN_MAX_X - TERRAIN_MIN_X);
          uvs[uv++] = (z - TERRAIN_MIN_Z) / (TERRAIN_MAX_Z - TERRAIN_MIN_Z);
          const n = normalAt(x, z, 1);
          const factors = terrainColorFactors(x, z, n.nx, n.ny, n.nz);
          color.copy(snowShade).lerp(snowLight, factors.mix);
          color.lerp(rockTint, factors.steep * 0.55);
          color.lerp(fogColor, t);
          colors[p] = color.r;
          colors[p + 1] = color.g;
          colors[p + 2] = color.b;
          p += 3;
        }
      }
      let i = 0;
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const a = r * cols + c;
          const b = a + 1;
          const d = a + cols;
          const e = d + 1;
          if (side > 0) {
            indices[i++] = a;
            indices[i++] = d;
            indices[i++] = b;
            indices[i++] = b;
            indices[i++] = d;
            indices[i++] = e;
          } else {
            indices[i++] = a;
            indices[i++] = b;
            indices[i++] = d;
            indices[i++] = b;
            indices[i++] = e;
            indices[i++] = d;
          }
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(new THREE.BufferAttribute(indices, 1));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `terrain-skirt-${side > 0 ? "right" : "left"}`;
      mesh.receiveShadow = this.profile.shadows;
      group.add(mesh);
    }
    return group;
  }

  /** 双板刻滑轨迹实例池（P1-1）：256 段环形复用，10 s 寿命最后 2 s 渐变回雪色。 */
  private buildTrailPool(): THREE.InstancedMesh {
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, TRAIL_CAPACITY);
    mesh.name = "ski-trail";
    mesh.renderOrder = 1;
    mesh.frustumCulled = false;
    const hidden = new THREE.Object3D();
    hidden.position.set(0, -9999, 0);
    hidden.scale.set(0.0001, 0.0001, 0.0001);
    hidden.updateMatrix();
    for (let i = 0; i < TRAIL_CAPACITY; i++) {
      mesh.setMatrixAt(i, hidden.matrix);
      mesh.setColorAt(i, this.trailTrackColor);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return mesh;
  }

  private addTrailMarkers(): void {
    const poleGeo = new THREE.BoxGeometry(0.16, 2.2, 0.16);
    const flagGeo = new THREE.BoxGeometry(0.72, 0.42, 0.07);
    const poleMats = [
      new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.markerRed), roughness: 0.7, flatShading: true }),
      new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.markerBlue), roughness: 0.7, flatShading: true }),
    ];
    const flagMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.markerFlag), roughness: 0.65, flatShading: true });
    for (let z = 20; z <= 820; z += 40) {
      const hw = corridorHalfWidth(z);
      const segmentMat = poleMats[Math.floor(z / 80) % 2];
      for (const side of [-1, 1]) {
        const x = side * hw;
        const y = heightAt(x, z);
        const pole = new THREE.Mesh(poleGeo, segmentMat);
        pole.position.set(x, y + 1.1, z);
        pole.castShadow = this.profile.shadows;
        this.scene.add(pole);
        const flag = new THREE.Mesh(flagGeo, flagMat);
        flag.position.set(x - side * 0.38, y + 2.0, z);
        flag.rotation.y = side * 0.35;
        flag.castShadow = this.profile.shadows;
        this.scene.add(flag);
      }
    }
  }

  private addTrees(world: World): void {
    if (world.trees.length === 0) return;
    const coneGeo = new THREE.ConeGeometry(TREE_CANOPY_RADIUS, TREE_CANOPY_HEIGHT, 6);
    const topGeo = this.profile.sceneryDetail
      ? new THREE.ConeGeometry(TREE_CANOPY_RADIUS * 0.78, TREE_CANOPY_HEIGHT * 0.5, 6)
      : null;
    const trunkGeo = new THREE.CylinderGeometry(TREE_TRUNK_TOP_RADIUS, TREE_TRUNK_BOTTOM_RADIUS, TREE_TRUNK_HEIGHT, 5);
    const canopyMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.instanceBase), flatShading: true, roughness: 0.9 });
    const trunkMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.treeTrunk), flatShading: true, roughness: 0.95 });
    const cones = new THREE.InstancedMesh(coneGeo, canopyMat, world.trees.length);
    const tops = topGeo ? new THREE.InstancedMesh(topGeo, canopyMat, world.trees.length) : null;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, world.trees.length);

    const canopyDark = new THREE.Color(STYLE.treeCanopyDark);
    const canopyLight = new THREE.Color(STYLE.treeCanopyLight);
    const snowDust = new THREE.Color(STYLE.treeSnowDust);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const topColor = new THREE.Color();
    world.trees.forEach((tree, index) => {
      const s = tree.scale;
      const geo = treeGeometry(tree);
      dummy.position.set(tree.x, tree.y + TREE_CANOPY_BASE * s + (TREE_CANOPY_HEIGHT * s) / 2, tree.z);
      dummy.rotation.set(0, tree.tone * Math.PI * 2, 0);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      cones.setMatrixAt(index, dummy.matrix);
      color.copy(canopyDark).lerp(canopyLight, tree.tone);
      cones.setColorAt(index, color);

      if (tops) {
        const topBase = TREE_CANOPY_BASE + TREE_CANOPY_HEIGHT * 0.5;
        dummy.position.set(tree.x, tree.y + (topBase + TREE_CANOPY_HEIGHT * 0.25) * s, tree.z);
        dummy.rotation.set(0, tree.tone * Math.PI * 2 + 0.35, 0);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        tops.setMatrixAt(index, dummy.matrix);
        topColor.copy(color).lerp(snowDust, 0.5 + tree.tone * 0.22);
        tops.setColorAt(index, topColor);
      }

      dummy.position.set(tree.x, (geo.trunk.yMin + geo.trunk.yMax) / 2, tree.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      trunks.setMatrixAt(index, dummy.matrix);
    });
    cones.instanceMatrix.needsUpdate = true;
    if (cones.instanceColor) cones.instanceColor.needsUpdate = true;
    cones.castShadow = this.profile.shadows;
    cones.receiveShadow = this.profile.shadows;
    this.scene.add(cones);
    if (tops) {
      tops.instanceMatrix.needsUpdate = true;
      if (tops.instanceColor) tops.instanceColor.needsUpdate = true;
      tops.castShadow = this.profile.shadows;
      tops.receiveShadow = this.profile.shadows;
      this.scene.add(tops);
    }
    trunks.instanceMatrix.needsUpdate = true;
    trunks.castShadow = this.profile.shadows;
    trunks.receiveShadow = this.profile.shadows;
    this.scene.add(trunks);
  }

  private addRocks(world: World): void {
    if (world.rocks.length === 0) return;
    const geo = new THREE.IcosahedronGeometry(1, 0);
    const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.instanceBase), flatShading: true, roughness: 0.95 });
    const rocks = new THREE.InstancedMesh(geo, mat, world.rocks.length);
    const capGeo = this.profile.sceneryDetail ? new THREE.IcosahedronGeometry(1, 0) : null;
    const capMat = capGeo
      ? new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.rockSnowCap), flatShading: true, roughness: 0.9 })
      : null;
    const caps = capGeo && capMat ? new THREE.InstancedMesh(capGeo, capMat, world.rocks.length) : null;
    const rockDark = new THREE.Color(STYLE.rockDark);
    const rockLight = new THREE.Color(STYLE.rockLight);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    world.rocks.forEach((rock, index) => {
      const rockGeo = rockGeometry(rock);
      dummy.position.set(rock.x, rockGeo.centerY, rock.z);
      dummy.rotation.set(rock.tone * 2, rock.rot, rock.tone);
      dummy.scale.set(
        rock.radius * ROCK_RADIUS_X_FACTOR,
        rock.radius * ROCK_HALF_HEIGHT_FACTOR * rock.scale,
        rock.radius * ROCK_RADIUS_Z_FACTOR,
      );
      dummy.updateMatrix();
      rocks.setMatrixAt(index, dummy.matrix);
      color.copy(rockDark).lerp(rockLight, rock.tone);
      rocks.setColorAt(index, color);

      if (caps) {
        dummy.position.set(rock.x, rockGeo.centerY + rockGeo.halfHeight * 0.62, rock.z);
        dummy.rotation.set(0, rock.rot + rock.tone, 0);
        dummy.scale.set(
          rock.radius * ROCK_RADIUS_X_FACTOR * 0.78,
          rockGeo.halfHeight * 0.34,
          rock.radius * ROCK_RADIUS_Z_FACTOR * 0.78,
        );
        dummy.updateMatrix();
        caps.setMatrixAt(index, dummy.matrix);
      }
    });
    rocks.instanceMatrix.needsUpdate = true;
    if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
    rocks.castShadow = this.profile.shadows;
    rocks.receiveShadow = this.profile.shadows;
    this.scene.add(rocks);
    if (caps) {
      caps.instanceMatrix.needsUpdate = true;
      caps.castShadow = false;
      caps.receiveShadow = this.profile.shadows;
      this.scene.add(caps);
    }
  }

  private addRamps(world: World): void {
    const deckGeo = new THREE.BoxGeometry(5.4, 0.35, 9);
    const deckMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(STYLE.rampDeck),
      emissive: new THREE.Color("#ff8a2a"),
      emissiveIntensity: 0.25,
      flatShading: true,
      roughness: 0.65,
    });
    const stripeMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.rampStripe), flatShading: true, roughness: 0.65 });
    const railMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.rampRail), flatShading: true, roughness: 0.8 });
    const railGeo = new THREE.BoxGeometry(0.24, 0.26, 8.6);
    const stripeGeo = new THREE.BoxGeometry(5.5, 0.12, 1.0);
    const entryPoleGeo = new THREE.BoxGeometry(0.1, 2.2, 0.1);
    const entryFlagGeo = new THREE.BoxGeometry(0.4, 0.28, 0.05);
    const entryMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.markerFlag), flatShading: true, roughness: 0.6 });
    for (const ramp of world.ramps) {
      const group = new THREE.Group();
      // 统一的倾斜父节点：甲板、饰条与护栏共享同一 yaw/pitch，避免饰条悬空。
      const tilt = new THREE.Group();
      tilt.rotation.order = "YXZ";
      tilt.rotation.y = ramp.rot;
      tilt.rotation.x = -0.24;
      group.add(tilt);
      const deck = new THREE.Mesh(deckGeo, deckMat);
      deck.position.y = 0.55;
      tilt.add(deck);
      const stripe = new THREE.Mesh(stripeGeo, stripeMat);
      stripe.position.set(0, 0.55 + 0.175 + 0.04, -3.4);
      tilt.add(stripe);
      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(railGeo, railMat);
        rail.position.set(side * 2.62, 0.55 + 0.175 + 0.13, 0);
        tilt.add(rail);
      }
      for (const side of [-1, 1]) {
        const localX = side * 2.9;
        const localZ = -4.6;
        const cos = Math.cos(ramp.rot);
        const sin = Math.sin(ramp.rot);
        const wx = ramp.x + localX * cos + localZ * sin;
        const wz = ramp.z - localX * sin + localZ * cos;
        const baseY = heightAt(wx, wz) - (ramp.y + 0.2);
        const pole = new THREE.Mesh(entryPoleGeo, entryMat);
        pole.position.set(localX, baseY + 1.1, localZ);
        group.add(pole);
        const flag = new THREE.Mesh(entryFlagGeo, entryMat);
        flag.position.set(localX - side * 0.24, baseY + 2.05, localZ);
        group.add(flag);
      }
      group.position.set(ramp.x, ramp.y + 0.2, ramp.z);
      this.applyShadowFlags(group);
      this.scene.add(group);
    }
  }

  private buildSkier(body: THREE.Group): void {
    const material = (token: string, roughness: number): THREE.MeshStandardMaterial =>
      new THREE.MeshStandardMaterial({ color: new THREE.Color(token), flatShading: true, roughness });

    const skiMat = material(STYLE.skierSki, 0.55);
    const skiTipMat = material(STYLE.skierSkiTip, 0.5);
    const jacketMat = material(STYLE.skierJacket, 0.75);
    const trimMat = material(STYLE.skierJacketTrim, 0.7);
    const pantsMat = material(STYLE.skierPants, 0.8);
    const helmetMat = material(STYLE.skierHelmet, 0.5);
    const goggleMat = material(STYLE.skierGoggle, 0.25);
    const poleMat = material(STYLE.skierPole, 0.4);
    const gloveMat = material(STYLE.skierGlove, 0.7);
    const bootMat = material(STYLE.skierBoot, 0.65);
    const packMat = material(STYLE.skierBackpack, 0.8);

    const add = (
      parent: THREE.Object3D,
      geometry: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0,
      rz = 0,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      mesh.castShadow = this.profile.shadows;
      parent.add(mesh);
      return mesh;
    };

    // 双板 + 固定器 + 雪靴：独立枢轴，绕前进轴（z）滚转模拟压刃。
    const bootGeo = new THREE.BoxGeometry(0.26, 0.34, 0.4);
    const bindingGeo = new THREE.BoxGeometry(0.3, 0.12, 0.36);
    const skiPivots: THREE.Group[] = [];
    for (const side of [-1, 1]) {
      const ski = new THREE.Group();
      ski.position.set(side * 0.3, 0, 0);
      body.add(ski);
      add(ski, new THREE.BoxGeometry(0.24, 0.09, 2.0), skiMat, 0, 0.055, 0.05);
      add(ski, new THREE.BoxGeometry(0.24, 0.09, 0.42), skiTipMat, 0, 0.115, 1.2, -0.42);
      add(ski, bindingGeo, bootMat, 0, 0.16, 0.0);
      add(ski, bootGeo, bootMat, 0, 0.35, 0.02);
      skiPivots.push(ski);
    }
    this.skiLeft = skiPivots[0];
    this.skiRight = skiPivots[1];

    // 腿：髋部枢轴，便于收身/腾空收腿。
    const legPivots: THREE.Group[] = [];
    for (const side of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(side * 0.25, 1.05, -0.2);
      body.add(leg);
      add(leg, new THREE.BoxGeometry(0.27, 0.52, 0.32), pantsMat, 0, -0.27, 0, 0.35);
      add(leg, new THREE.BoxGeometry(0.24, 0.5, 0.27), pantsMat, side * 0.015, -0.55, 0.2, -0.3);
      legPivots.push(leg);
    }
    this.legLeft = legPivots[0];
    this.legRight = legPivots[1];
    add(body, new THREE.BoxGeometry(0.62, 0.3, 0.44), pantsMat, 0, 1.02, -0.2, 0.12);

    // 躯干枢轴。
    const torso = new THREE.Group();
    torso.position.set(0, 1.32, -0.1);
    body.add(torso);
    add(torso, new THREE.BoxGeometry(0.68, 0.82, 0.44), jacketMat, 0, 0, 0);
    add(torso, new THREE.BoxGeometry(0.7, 0.14, 0.46), trimMat, 0, 0.2, 0);
    add(torso, new THREE.BoxGeometry(0.44, 0.56, 0.2), packMat, 0, -0.02, -0.3);
    this.torsoGroup = torso;

    // 头颈枢轴（挂在躯干上随躯干前倾）。
    const head = new THREE.Group();
    head.position.set(0, 0.63, 0.16);
    torso.add(head);
    add(head, new THREE.IcosahedronGeometry(0.31, 1), helmetMat, 0, 0, 0);
    add(head, new THREE.BoxGeometry(0.4, 0.15, 0.1), goggleMat, 0, 0, 0.25);
    add(head, new THREE.BoxGeometry(0.32, 0.06, 0.04), trimMat, 0, 0.23, 0.04);
    this.headGroup = head;

    // 手臂：肩枢轴 + 肘枢轴（前臂、手套、雪杖挂在肘下）。
    const armUpperGeo = new THREE.BoxGeometry(0.18, 0.46, 0.2);
    const armLowerGeo = new THREE.BoxGeometry(0.16, 0.46, 0.18);
    const gloveGeo = new THREE.BoxGeometry(0.2, 0.18, 0.22);
    const poleGeo = new THREE.CylinderGeometry(0.022, 0.022, 1.25, 5);
    const arms: THREE.Group[] = [];
    const forearms: THREE.Group[] = [];
    for (const side of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(side * 0.48, 0.08, 0.12);
      arm.rotation.z = side * 0.28;
      torso.add(arm);
      add(arm, armUpperGeo, jacketMat, 0, -0.23, 0, 0.45, 0, 0);
      const forearm = new THREE.Group();
      forearm.position.set(0, -0.46, 0.04);
      forearm.rotation.x = -0.75;
      arm.add(forearm);
      add(forearm, armLowerGeo, jacketMat, 0, -0.23, 0);
      add(forearm, gloveGeo, gloveMat, 0, -0.5, 0);
      add(forearm, poleGeo, poleMat, 0, -0.62, 0.06, 1.15, 0, 0);
      arms.push(arm);
      forearms.push(forearm);
    }
    this.armLeft = arms[0];
    this.armRight = arms[1];
    this.forearmLeft = forearms[0];
    this.forearmRight = forearms[1];
  }

  private updatePlayer(state: SkiState, dt: number): void {
    this.lastHeading = state.heading;
    this.playerRoot.position.set(state.x, state.y, state.z);
    this.playerRoot.rotation.y = state.heading;
    const safeDt = clamp(dt, 0.001, 0.05);
    const snap = this.snapPose;
    if (snap) {
      this.lastPoseLandings = state.landings;
      this.landingTimer = 0;
      this.prevEdge = state.edge;
      this.plantTimer = 0;
    } else {
      this.poseTime += safeDt;
      if (state.landings > this.lastPoseLandings) {
        this.lastPoseLandings = state.landings;
        this.landingTimer = 0.25;
      }
      this.landingTimer = Math.max(0, this.landingTimer - safeDt);
      if (polePlantDue(this.prevEdge, state.edge, state.grounded, this.poseTime, this.lastPlantTime)) {
        this.lastPlantTime = this.poseTime;
        this.plantTimer = 0.18;
      }
      this.plantTimer = Math.max(0, this.plantTimer - safeDt);
      this.prevEdge = state.edge;
    }
    const pose = poseTargets(state, this.poseTime);
    const plant = this.plantTimer > 0 ? Math.sin(Math.PI * (1 - this.plantTimer / 0.18)) : 0;
    const landingScale = landingScaleForTimer(this.landingTimer);
    const targetScaleY = Math.min(pose.scaleY, landingScale);
    const armPlant = plant * 0.55;
    if (snap) {
      this.playerBody.rotation.z = pose.lean;
      this.playerBody.rotation.x = pose.pitch;
      this.playerBody.scale.y = targetScaleY;
      this.skiLeft.rotation.z = pose.skiRoll;
      this.skiRight.rotation.z = pose.skiRoll;
      this.torsoGroup.rotation.x = pose.torsoPitch;
      this.torsoGroup.rotation.z = pose.upperLean;
      this.headGroup.rotation.x = pose.headPitch;
      this.armLeft.rotation.x = pose.armL - armPlant;
      this.armRight.rotation.x = pose.armR;
      this.forearmLeft.rotation.x = pose.forearmL - armPlant * 0.6;
      this.forearmRight.rotation.x = pose.forearmR;
      this.legLeft.rotation.x = pose.legL;
      this.legRight.rotation.x = pose.legR;
      this.snapPose = false;
    } else {
      const k = safeDt;
      this.playerBody.rotation.z = damp(this.playerBody.rotation.z, pose.lean, 12, k);
      this.playerBody.rotation.x = damp(this.playerBody.rotation.x, pose.pitch, 8, k);
      this.playerBody.scale.y = damp(this.playerBody.scale.y, targetScaleY, 10, k);
      this.skiLeft.rotation.z = damp(this.skiLeft.rotation.z, pose.skiRoll, 14, k);
      this.skiRight.rotation.z = damp(this.skiRight.rotation.z, pose.skiRoll, 14, k);
      this.torsoGroup.rotation.x = damp(this.torsoGroup.rotation.x, pose.torsoPitch, 12, k);
      this.torsoGroup.rotation.z = damp(this.torsoGroup.rotation.z, pose.upperLean, 12, k);
      this.headGroup.rotation.x = damp(this.headGroup.rotation.x, pose.headPitch, 10, k);
      this.armLeft.rotation.x = damp(this.armLeft.rotation.x, pose.armL - armPlant, 12, k);
      this.armRight.rotation.x = damp(this.armRight.rotation.x, pose.armR, 12, k);
      this.forearmLeft.rotation.x = damp(this.forearmLeft.rotation.x, pose.forearmL - armPlant * 0.6, 12, k);
      this.forearmRight.rotation.x = damp(this.forearmRight.rotation.x, pose.forearmR, 12, k);
      this.legLeft.rotation.x = damp(this.legLeft.rotation.x, pose.legL, 12, k);
      this.legRight.rotation.x = damp(this.legRight.rotation.x, pose.legR, 12, k);
    }
  }

  private dropTrailSegment(state: SkiState, elapsed: number): void {
    const rx = Math.cos(state.heading);
    const rz = -Math.sin(state.heading);
    const width = trailWidthForEdge(state.edge);
    for (const side of [-1, 1]) {
      const x = state.x + rx * side * TRAIL_OFFSET;
      const z = state.z + rz * side * TRAIL_OFFSET;
      const y = heightAt(x, z) + 0.035;
      const n = normalAt(x, z, 1);
      const dummy = this.trailDummy;
      dummy.position.set(x, y, z);
      dummy.quaternion.setFromUnitVectors(UP, this.tmpNormal.set(n.nx, n.ny, n.nz).normalize());
      dummy.rotateY(state.heading + state.edge * 0.25);
      dummy.scale.set(width, 1, TRAIL_LENGTH);
      dummy.updateMatrix();
      const index = this.trailCursor;
      this.trailCursor = (this.trailCursor + 1) % TRAIL_CAPACITY;
      this.trailMesh.setMatrixAt(index, dummy.matrix);
      this.trailMesh.setColorAt(index, this.trailTrackColor);
      this.trailBirth[index] = elapsed;
    }
  }

  private updateTrail(state: SkiState, elapsed: number): void {
    const speed = Math.hypot(state.vx, state.vz);
    const active = state.grounded && speed > 3 && Math.abs(state.edge) > 0.12;
    if (!active) {
      this.trailHasLast = false;
      this.trailDistance = 0;
    } else {
      const moved = Math.hypot(state.x - this.trailLastX, state.z - this.trailLastZ);
      if (!this.trailHasLast || moved > 6) {
        this.trailHasLast = true;
        this.trailDistance = 0;
      } else {
        this.trailDistance += moved;
      }
      this.trailLastX = state.x;
      this.trailLastZ = state.z;
      let guard = 0;
      while (this.trailDistance >= TRAIL_SPACING && guard < 8) {
        this.trailDistance -= TRAIL_SPACING;
        this.dropTrailSegment(state, elapsed);
        guard += 1;
      }
    }

    const dummy = this.trailDummy;
    let dirty = false;
    for (let i = 0; i < TRAIL_CAPACITY; i++) {
      const birth = this.trailBirth[i];
      if (!Number.isFinite(birth)) continue;
      const age = elapsed - birth;
      if (age > TRAIL_LIFETIME || age < -1) {
        this.trailBirth[i] = Number.NEGATIVE_INFINITY;
        dummy.position.set(0, -9999, 0);
        dummy.quaternion.identity();
        dummy.scale.set(0.0001, 0.0001, 0.0001);
        dummy.updateMatrix();
        this.trailMesh.setMatrixAt(i, dummy.matrix);
        dirty = true;
        continue;
      }
      const fade = clamp((age - (TRAIL_LIFETIME - TRAIL_FADE_TIME)) / TRAIL_FADE_TIME, 0, 1);
      this.trailColor.copy(this.trailTrackColor).lerp(this.trailSnowColor, fade);
      this.trailMesh.setColorAt(i, this.trailColor);
      dirty = true;
    }
    if (dirty) {
      this.trailMesh.instanceMatrix.needsUpdate = true;
      if (this.trailMesh.instanceColor) this.trailMesh.instanceColor.needsUpdate = true;
    }
  }

  private emitSpray(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
  ): void {
    const index = this.sprayCursor;
    this.sprayCursor = (this.sprayCursor + 1) % SPRAY_CAPACITY;
    this.sprayPositions[index * 3] = x;
    this.sprayPositions[index * 3 + 1] = y;
    this.sprayPositions[index * 3 + 2] = z;
    const particle = this.sprayData[index];
    particle.vx = vx;
    particle.vy = vy;
    particle.vz = vz;
    particle.life = life;
    particle.maxLife = life;
  }

  private updateSpray(state: SkiState, dt: number): void {
    const speed = Math.hypot(state.vx, state.vz);
    const fx = Math.sin(state.heading);
    const fz = Math.cos(state.heading);
    const rx = Math.cos(state.heading);
    const rz = -Math.sin(state.heading);

    if (state.landings > this.sprayLastLandings) {
      this.sprayLastLandings = state.landings;
      const count = landingSprayCount(this.sprayPrevAirTime);
      for (let i = 0; i < count; i++) {
        const angle = this.sprayRng() * Math.PI * 2;
        const horizontal = this.sprayRng() * 1.6;
        const up = 1.8 + this.sprayRng() * 1.2;
        const life = 0.4 + this.sprayRng() * 0.3;
        this.emitSpray(
          state.x,
          state.y + 0.1,
          state.z,
          Math.cos(angle) * horizontal + state.vx * 0.1,
          up,
          Math.sin(angle) * horizontal + state.vz * 0.1,
          life,
        );
      }
    }

    if (state.grounded && speed > 4) {
      const rate = sprayEmissionRate(speed, state.edge, state.weight);
      this.sprayAccum += rate * dt;
      let count = Math.floor(this.sprayAccum);
      this.sprayAccum -= count;
      if (count > 32) count = 32;
      for (let i = 0; i < count; i++) {
        const back = -(0.4 + this.sprayRng() * 0.4);
        const lateral = state.edge * (1.2 + this.sprayRng() * 1.2);
        const up = Math.min(3.2, 1.2 + 0.08 * speed) * (0.85 + this.sprayRng() * 0.3);
        const life = 0.35 + this.sprayRng() * 0.35;
        const offset = state.edge * 0.2;
        this.emitSpray(
          state.x - fx * 0.8 + rx * offset,
          state.y + 0.1,
          state.z - fz * 0.8 + rz * offset,
          fx * back + rx * lateral + state.vx * 0.25,
          up,
          fz * back + rz * lateral + state.vz * 0.25,
          life,
        );
      }
    } else {
      this.sprayAccum = 0;
    }

    const positions = this.sprayPositions;
    for (let i = 0; i < SPRAY_CAPACITY; i++) {
      const particle = this.sprayData[i];
      if (particle.life <= 0) continue;
      particle.life -= dt;
      if (particle.life <= 0) {
        positions[i * 3 + 1] = -9999;
        continue;
      }
      particle.vy -= SPRAY_GRAVITY * dt;
      positions[i * 3] += particle.vx * dt;
      positions[i * 3 + 1] += particle.vy * dt;
      positions[i * 3 + 2] += particle.vz * dt;
    }
    const attr = this.spray.geometry.getAttribute("position") as THREE.BufferAttribute;
    attr.needsUpdate = true;
    this.sprayPrevAirTime = state.airTime;
  }

  private updateSnow(state: SkiState, dt: number, elapsed: number): void {
    const positions = this.snowPositions;
    for (let i = 0; i < this.snowCount; i++) {
      const flake = this.snowData[i];
      flake.y -= flake.speed * dt;
      if (flake.y < -3) {
        flake.y += 28;
        flake.x = (this.snowRng() * 2 - 1) * 50;
        flake.z = (this.snowRng() * 2 - 1) * 50;
      }
      const ox = flake.x + Math.sin(elapsed * 0.7 + flake.phase) * 1.6;
      const oz = flake.z + Math.cos(elapsed * 0.5 + flake.phase) * 0.8;
      positions[i * 3] = state.x + ox;
      positions[i * 3 + 1] = state.y + flake.y;
      positions[i * 3 + 2] = state.z + oz;
    }
    const attr = this.snow.geometry.getAttribute("position") as THREE.BufferAttribute;
    attr.needsUpdate = true;
  }

  private updateShadow(state: SkiState): void {
    if (!this.profile.shadows) return;
    this.sunTarget.set(state.x, state.y, state.z + 6);
    this.sun.target.position.copy(this.sunTarget);
    this.sun.position.copy(this.sunTarget).add(SUN_OFFSET);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
  }

  private updateBlobShadow(state: SkiState): void {
    const ground = heightAt(state.x, state.z);
    const above = Math.max(0, state.y - ground);
    const factor = clamp(1 - above * 0.22, 0.15, 1);
    this.blobShadow.position.set(state.x, ground + 0.06, state.z);
    const n = normalAt(state.x, state.z, 1);
    this.tmpNormal.set(n.nx, n.ny, n.nz).normalize();
    this.blobShadow.quaternion.setFromUnitVectors(UP, this.tmpNormal);
    const scale = 0.55 + 0.45 * factor;
    this.blobShadow.scale.set(0.95 * scale, 1, 1.55 * scale);
    const material = this.blobShadow.material as THREE.MeshBasicMaterial;
    material.opacity = this.profile.blobShadowOpacity * factor;
  }

  private updateCamera(state: SkiState, dt: number): void {
    const speed = Math.hypot(state.vx, state.vz);
    const camX = state.x - 1.9;
    const camZ = state.z - 10.5;
    const baseHeight = heightAt(camX, camZ) + 2.2;
    const desiredY = Math.max(state.y + 5.6 + speed * 0.045, baseHeight);
    const safeDt = clamp(dt, 0.001, 0.05);

    if (state.landings > this.lastLandings) {
      this.lastLandings = state.landings;
      if (this.cameraReady) {
        this.camDip = cameraDipForAirTime(this.prevAirTime);
      }
    }

    this.tmpDesired.set(camX, desiredY, camZ);
    this.tmpLook.set(state.x + state.vx * 0.14, state.y + 1.2, state.z + 8 + Math.min(speed * 0.12, 5));

    if (!this.cameraReady) {
      this.camPos.copy(this.tmpDesired);
      this.lookTarget.copy(this.tmpLook);
      this.cameraReady = true;
    } else {
      this.camPos.x = damp(this.camPos.x, this.tmpDesired.x, 5.5, safeDt);
      this.camPos.y = damp(this.camPos.y, this.tmpDesired.y, 4.2, safeDt);
      this.camPos.z = damp(this.camPos.z, this.tmpDesired.z, 7.0, safeDt);
      const floor = heightAt(this.camPos.x, this.camPos.z) + 2;
      if (this.camPos.y < floor) this.camPos.y = floor;
      this.lookTarget.x = damp(this.lookTarget.x, this.tmpLook.x, 7, safeDt);
      this.lookTarget.y = damp(this.lookTarget.y, this.tmpLook.y, 6, safeDt);
      this.lookTarget.z = damp(this.lookTarget.z, this.tmpLook.z, 7, safeDt);
      const rollTarget = cameraRollTarget(state.edge, state.grounded);
      this.camRoll = damp(this.camRoll, rollTarget, 4, safeDt);
      this.camDip = damp(this.camDip, 0, 6, safeDt);
    }

    const floorY = heightAt(this.camPos.x, this.camPos.z) + 2;
    const cameraY = Math.max(this.camPos.y - this.camDip, floorY);
    this.camera.position.set(this.camPos.x, cameraY, this.camPos.z);
    this.camera.lookAt(this.lookTarget);
    this.camera.rotateZ(this.camRoll);

    const targetFov = 62 + clamp(speed / 40, 0, 1) * 11;
    this.currentFov = this.cameraReady ? damp(this.currentFov, targetFov, 3, safeDt) : targetFov;
    if (Math.abs(this.camera.fov - this.currentFov) > 0.01) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
    this.prevAirTime = state.airTime;
  }

  private updateFrame(state: SkiState, dt: number, elapsed: number): void {
    this.updateWeather(dt);
    this.updatePlayer(state, dt);
    this.updateCamera(state, dt);
    this.updateShadow(state);
    this.updateSnow(state, dt, elapsed);
    this.updateBlobShadow(state);
    if (!this.capturing) {
      this.updateTrail(state, elapsed);
      this.updateSpray(state, dt);
    }
    if (this.gradePass) {
      const speed = Math.hypot(state.vx, state.vz);
      this.gradePass.uniforms.speedLine.value = clamp((speed - 20) / 24, 0, 1) * 0.12;
      this.gradePass.uniforms.aspect.value = this.camera.aspect;
    }
  }

  private draw(): void {
    this.skyDome.position.copy(this.camera.position);
    for (const ridge of this.ridgeMeshes) ridge.position.copy(this.camera.position);
    this.horizonGlow.position.copy(this.camera.position);
    if (this.composer) this.composer.render();
    else this.webgl.render(this.scene, this.camera);
  }

  private updateAdaptiveDpr(dt: number): void {
    if (this.quality === "high" || this.dprOverride !== null) return;
    const intervalMs = clamp(dt, 0, 1) * 1000;
    if (intervalMs <= 0) return;
    this.frameIntervals[this.frameIntervalIndex] = intervalMs;
    this.frameIntervalIndex = (this.frameIntervalIndex + 1) % ADAPTIVE_DPR_WINDOW_FRAMES;
    if (this.frameIntervalCount < ADAPTIVE_DPR_WINDOW_FRAMES) {
      this.frameIntervalCount += 1;
      return;
    }
    const sorted = Array.from(this.frameIntervals).sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)];
    const next = adaptiveDprWindow(this.adaptiveScale, p95, this.adaptiveUpFrames);
    this.adaptiveUpFrames = next.upFrames;
    if (Math.abs(next.scale - this.adaptiveScale) > 1e-6) {
      this.adaptiveScale = next.scale;
      this.applyPixelRatio();
      this.webgl.setSize(window.innerWidth, window.innerHeight);
      if (this.composer) this.composer.setSize(window.innerWidth, window.innerHeight);
    }
  }

  render(state: SkiState, dt: number, elapsed: number): void {
    this.lastElapsed = elapsed;
    this.updateAdaptiveDpr(dt);
    this.updateFrame(state, dt, elapsed);
    this.webgl.info.reset();
    this.frames++;
    this.draw();
  }

  telemetry(state: SkiState): SnowTestTelemetry {
    const info = this.webgl.info;
    return {
      x: this.playerRoot.position.x,
      heading: this.lastHeading,
      modelYaw: this.playerRoot.rotation.y,
      leanZ: this.playerBody.rotation.z,
      y: state.y,
      z: state.z,
      speed: Math.hypot(state.vx, state.vz),
      grounded: state.grounded,
      frames: this.frames,
      quality: this.quality,
      rendererInfo: this.rendererInfo,
      gpuTimer: this.timerQueryExt !== null,
      render: {
        calls: info.render.calls,
        triangles: info.render.triangles,
        points: info.render.points,
        lines: info.render.lines,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
      },
    };
  }

  /**
   * 同步渲染当前姿态并立刻 readPixels（同任务内完成，不依赖 preserveDrawingBuffer）。
   * 固定 DPR=1，PNG 已垂直翻转；捕获前把 camera/角色阻尼/阴影 target 一并 snap。
   */
  captureFrame(state: SkiState, options: SnowCaptureOptions = {}): SnowCaptureResult {
    const width = Math.max(16, Math.floor(options.width ?? window.innerWidth));
    const height = Math.max(16, Math.floor(options.height ?? window.innerHeight));
    const x = options.x ?? state.x;
    const z = options.z ?? state.z;
    const heading = options.heading ?? state.heading;
    const edge = clamp(options.edge ?? 0, -1, 1);
    const weight = clamp(options.weight ?? 0, -1, 1);
    const grounded = options.grounded ?? true;
    const speed = Math.max(0, options.speed ?? 0);
    const groundY = heightAt(x, z);
    const y = grounded ? groundY : groundY + 2.4 + Math.min(speed * 0.04, 1.2);
    const poseState: SkiState = {
      ...state,
      x,
      y,
      z,
      heading,
      edge,
      weight,
      grounded,
      vx: 0,
      vy: grounded ? 0 : 1.2,
      vz: speed,
    };
    const pose: SnowCapturePose = { x, y, z, heading, edge, weight, grounded, speed };

    const previousRatio = this.webgl.getPixelRatio();
    const previousSize = this.webgl.getSize(new THREE.Vector2());
    const previousAspect = this.camera.aspect;
    try {
      this.webgl.setPixelRatio(1);
      this.webgl.setSize(width, height, false);
      if (this.composer) {
        this.composer.setPixelRatio(1);
        this.composer.setSize(width, height);
      }
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      this.snapCamera(poseState);
      this.capturing = true;
      this.updateFrame(poseState, 1 / 60, this.lastElapsed);
      this.capturing = false;
      this.snapShadow(poseState);
      this.webgl.info.reset();
      this.draw();

      const gl = this.webgl.getContext();
      const raw = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      const flipped = new Uint8ClampedArray(width * height * 4);
      const rowBytes = width * 4;
      for (let row = 0; row < height; row++) {
        const source = (height - 1 - row) * rowBytes;
        flipped.set(raw.subarray(source, source + rowBytes), row * rowBytes);
      }
      const out = document.createElement("canvas");
      out.width = width;
      out.height = height;
      const ctx = out.getContext("2d");
      if (!ctx) throw new Error("capture: 2D canvas 不可用");
      const image = ctx.createImageData(width, height);
      image.data.set(flipped);
      ctx.putImageData(image, 0, 0);
      return {
        width,
        height,
        png: out.toDataURL("image/png"),
        quality: this.quality,
        pose,
      };
    } finally {
      this.capturing = false;
      this.webgl.setPixelRatio(previousRatio);
      this.webgl.setSize(previousSize.x, previousSize.y, false);
      if (this.composer) {
        this.composer.setPixelRatio(previousRatio);
        this.composer.setSize(previousSize.x, previousSize.y);
      }
      this.camera.aspect = previousAspect;
      this.camera.updateProjectionMatrix();
      this.snapCamera();
    }
  }

  /** 基准采样：每帧同步 render 后 gl.finish()；有 EXT_disjoint_timer_query_webgl2 时附 GPU 计时。 */
  async benchSample(state: SkiState, frames = 24): Promise<SnowBenchSample> {
    const count = Math.max(4, Math.min(120, Math.floor(frames)));
    const gl = this.webgl.getContext() as WebGL2RenderingContext;
    const ext = this.timerQueryExt;
    const finishSamples: number[] = [];
    let gpuTimerMs: number | null = null;
    let timerQuery = false;
    const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

    for (let i = 0; i < count; i++) {
      let query: WebGLQuery | null = null;
      if (ext) {
        try {
          query = gl.createQuery();
          if (query) {
            gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
            timerQuery = true;
          }
        } catch {
          query = null;
        }
      }
      const started = now();
      this.benchTime += 1 / 60;
      this.updateFrame(state, 1 / 60, this.benchTime);
      this.webgl.info.reset();
      this.frames++;
      this.draw();
      if (ext && query) {
        try {
          gl.endQuery(ext.TIME_ELAPSED_EXT);
        } catch {
          // 计时查询失败时退回 gl.finish 计时。
        }
      }
      gl.finish();
      finishSamples.push(now() - started);

      if (ext && query && i === count - 1) {
        let available = false;
        for (let tries = 0; tries < 400; tries++) {
          try {
            const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT) as boolean;
            const ready = gl.getQueryParameter(query, ext.QUERY_RESULT_AVAILABLE) as boolean;
            if (disjoint) break;
            if (ready) {
              available = true;
              break;
            }
          } catch {
            break;
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 2));
        }
        if (available) {
          try {
            const ns = gl.getQueryParameter(query, ext.QUERY_RESULT) as number;
            if (Number.isFinite(ns) && ns > 0) gpuTimerMs = ns / 1e6;
          } catch {
            gpuTimerMs = null;
          }
        }
        try {
          gl.deleteQuery(query);
        } catch {
          // 忽略查询清理失败。
        }
      }
    }

    const sorted = [...finishSamples].sort((a, b) => a - b);
    return {
      frames: count,
      timerQuery,
      gpuTimerMs,
      finishMs: {
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
        min: sorted[0] ?? 0,
        max: sorted[sorted.length - 1] ?? 0,
      },
    };
  }
}
