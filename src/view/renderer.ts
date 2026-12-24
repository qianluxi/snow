import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  ADAPTIVE_DPR_WINDOW_FRAMES,
  adaptiveDprWindow,
  qualityProfile,
  type QualityProfile,
  type QualityTier,
} from "../quality.ts";
import { corridorHalfWidth, heightAt, normalAt } from "../sim/heightfield.ts";
import { MAX_SPEED } from "../config.ts";
import { CORRIDOR_BOTTOM_HALF_WIDTH, CORRIDOR_TOP_HALF_WIDTH, FINISH_Z } from "../config.ts";
import type { SkiState } from "../sim/ski.ts";
import {
  ENV_MAP_INTENSITY,
  STYLE,
  TONE_TOKENS,
  composeWeatherTokens,
  resolveWeatherTokens,
  type SkyWeather,
  type TimeOfDay,
  type WeatherPreset,
  type WeatherTokens,
} from "../style.ts";
import {
  ROCK_HALF_HEIGHT_FACTOR,
  ROCK_RADIUS_X_FACTOR,
  ROCK_RADIUS_Z_FACTOR,
  TREE_TRUNK_BOTTOM_RADIUS,
  TREE_TRUNK_HEIGHT,
  TREE_TRUNK_TOP_RADIUS,
  rockGeometry,
  treeVisualTilt,
  treeVisualWidth,
} from "../world/geometry.ts";
import {
  finishForestSpecs,
  finishScenerySpecs,
  mulberry32,
  type FinishMound,
  type Rock,
  type Tree,
  type World,
} from "../world/mountain.ts";
import {
  POSTFX_CONFIG,
  POSTFX_GRADE_FRAGMENT_SHADER,
  POSTFX_GRADE_VERTEX_SHADER,
  maskBackdropFromGtao,
  postfxPassOrder,
  resolvePostfxPlan,
} from "./postfx.ts";

export { resolveWeatherTokens } from "../style.ts";

const TERRAIN_MIN_X = -170;
const TERRAIN_MAX_X = 170;
const TERRAIN_MIN_Z = -40;
const TERRAIN_MAX_Z = 1400;
/** 地形网格顶点间距（米）：顶点色与高度采样步长。 */
export const TERRAIN_STEP = 2;

const SUN_OFFSET = new THREE.Vector3(-70, 140, -50);

export interface SunOffset {
  x: number;
  y: number;
  z: number;
}

/** 纯函数：按天气太阳高度缩放计算方向光偏移（黄昏/清晨更低斜，暴雪更平缓）。 */
export function sunOffsetForWeather(sunHeightScale: number): SunOffset {
  const scale = clamp(Number.isFinite(sunHeightScale) ? sunHeightScale : 1, 0.25, 1.5);
  return { x: SUN_OFFSET.x, y: SUN_OFFSET.y * scale, z: SUN_OFFSET.z };
}

export interface FinishCameraFraming {
  lookDrop: number;
  lookForward: number;
  cameraDrop: number;
}

/**
 * 纯函数：起点段镜头构图。
 * 与 golden 基线对齐：不对起点机位额外下压/前移视线（避免以构图规避空旷指标）。
 */
export function startCameraFraming(z: number): FinishCameraFraming {
  void z;
  return { lookDrop: 0, lookForward: 0, cameraDrop: 0 };
}

/**
 * 纯函数：终点段镜头构图。
 * 与 golden 基线对齐：不再对 z760/z830 下压机位或前移视线；环境空旷由真实美术（远山/森林）解决。
 */
export function finishCameraFraming(z: number): FinishCameraFraming {
  void z;
  return { lookDrop: 0, lookForward: 0, cameraDrop: 0 };
}

export interface FinishGateSpec {
  z: number;
  halfSpan: number;
  poleHeight: number;
  bannerBottom: number;
  bannerTop: number;
}

/** 终点横幅棋盘格列/行数（参考旗门/终点设施：红白棋格比纯红横幅更有竞速识别度）。 */
export const FINISH_BANNER_CHECKERS_X = 8;
export const FINISH_BANNER_CHECKERS_Y = 2;
/** 棋盘格 UV 上界（保证 u=1/v=1 落在最后一格，不越界）。 */
const FINISH_BANNER_UV_MAX = 0.999999;
/** 终点杆顶小旗尺寸与挂点（内侧偏移/下移量/偏转角），整体不超过立柱高度。 */
const FINISH_PENNANT_WIDTH = 0.95;
const FINISH_PENNANT_HEIGHT = 0.55;
const FINISH_PENNANT_DEPTH = 0.06;
const FINISH_PENNANT_INSET = 0.52;
const FINISH_PENNANT_DROP = 0.45;
const FINISH_PENNANT_YAW = 0.22;

/**
 * 纯函数：终点横幅棋盘格（u/v ∈ [0,1]，返回 true 为主色格）。
 * 越界/非有限输入按 0 处理，cols/rows 非法时回退默认值。
 */
export function finishBannerCheck(
  u: number,
  v: number,
  cols = FINISH_BANNER_CHECKERS_X,
  rows = FINISH_BANNER_CHECKERS_Y,
): boolean {
  const c = Number.isFinite(cols) && cols >= 1 ? Math.floor(cols) : FINISH_BANNER_CHECKERS_X;
  const r = Number.isFinite(rows) && rows >= 1 ? Math.floor(rows) : FINISH_BANNER_CHECKERS_Y;
  const cu = clamp(Number.isFinite(u) ? u : 0, 0, FINISH_BANNER_UV_MAX);
  const cv = clamp(Number.isFinite(v) ? v : 0, 0, FINISH_BANNER_UV_MAX);
  const col = Math.min(c - 1, Math.floor(cu * c));
  const row = Math.min(r - 1, Math.floor(cv * r));
  return (col + row) % 2 === 0;
}

/** 纯函数：终点门尺寸（视觉-only，不参与碰撞/物理；低矮小型门，避免遮挡上半画面）。 */
export function finishGateSpec(): FinishGateSpec {
  return {
    z: FINISH_Z + 6,
    halfSpan: 4.2,
    poleHeight: 3.0,
    bannerBottom: 2.2,
    bannerTop: 2.8,
  };
}

/** 终点雪面棋盘格线：横向分段贴地、宽度/抬升量（避免与地形 z-fighting）。 */
export const FINISH_LINE_DEPTH = 0.75;
export const FINISH_LINE_LIFT = 0.045;
export const FINISH_LINE_COLUMNS = 8;
export const FINISH_LINE_CHECKERS = 16;
/** 终点横幅/终点线贴图各向异性（横幅透视拉长时保持棋格清晰）。 */
export const FINISH_BANNER_ANISOTROPY = 4;

export interface FinishLineStripData {
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array;
}

/**
 * 纯函数：终点雪面棋盘格线几何（只读 heightAt 采样，纯视觉，不参与碰撞）。
 * 沿 x 分列贴合地形高度并统一抬高 FINISH_LINE_LIFT；z 跨度为终点门中心前后 depth/2；
 * UV 沿 x 0→1、沿 z 0→1，供 16×1 棋盘格贴图使用；非法列数/深度回退默认。
 */
export function finishLineStripData(
  spec: FinishGateSpec,
  groundAt: (x: number, z: number) => number,
  columns = FINISH_LINE_COLUMNS,
  depth = FINISH_LINE_DEPTH,
): FinishLineStripData {
  const cols = Number.isFinite(columns) && columns >= 1 ? Math.floor(columns) : FINISH_LINE_COLUMNS;
  const d = Number.isFinite(depth) && depth > 0 ? depth : FINISH_LINE_DEPTH;
  const z0 = spec.z - d / 2;
  const z1 = spec.z + d / 2;
  const count = (cols + 1) * 2;
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  let p = 0;
  let uv = 0;
  for (let row = 0; row < 2; row++) {
    const z = row === 0 ? z0 : z1;
    for (let col = 0; col <= cols; col++) {
      const u = col / cols;
      const x = -spec.halfSpan + u * spec.halfSpan * 2;
      const ground = groundAt(x, z);
      positions[p++] = x;
      positions[p++] = (Number.isFinite(ground) ? ground : 0) + FINISH_LINE_LIFT;
      positions[p++] = z;
      uvs[uv++] = u;
      uvs[uv++] = row;
    }
  }
  const indices = new Uint16Array(cols * 6);
  let i = 0;
  for (let col = 0; col < cols; col++) {
    const a = col;
    const b = col + 1;
    const dRow = cols + 1 + col;
    const e = dRow + 1;
    indices[i++] = a;
    indices[i++] = dRow;
    indices[i++] = b;
    indices[i++] = b;
    indices[i++] = dRow;
    indices[i++] = e;
  }
  return { positions, uvs, indices };
}
const UP = new THREE.Vector3(0, 1, 0);
const SNOW_RNG_SEED = 0xc0ffee;
const SPRAY_RNG_SEED = 0x5eed5;
const SNOW_OPACITY = 0.72;

/** 地形侧向裙边：宽度 90 m、6 列（列间距 15 m，大于顶点色压雪带波长）。 */
export const TERRAIN_SKIRT_WIDTH = 90;
export const TERRAIN_SKIRT_COLUMNS = 6;
const RIDGE_HALF_WIDTH = 900;
const RIDGE_BOTTOM_Y = -160;

/** 双板滑痕：每个采样点生成左右两条实例。 */
const TRAIL_SKI_COUNT = 2;

/**
 * 纯函数：滑痕实例池容量（专家意见2 P1 容量问题）。
 * 由速度上限、采样间距、生命周期与双板数量共同推导：
 * ceil(maxSpeed × lifetime / spacing) × skiCount，再向上取整到 64 的倍数留出余量。
 * 旧实现固定 512 个实例，最大速度 44 m/s 下 10 s 双轨需要约 1174 个实例。
 */
export function trailCapacityFor(maxSpeed: number, spacing: number, lifetime: number, skiCount: number): number {
  const speed = Number.isFinite(maxSpeed) && maxSpeed > 0 ? maxSpeed : 0;
  const step = Number.isFinite(spacing) && spacing > 0 ? spacing : TRAIL_SPACING;
  const life = Number.isFinite(lifetime) && lifetime > 0 ? lifetime : TRAIL_LIFETIME;
  const skis = Number.isFinite(skiCount) && skiCount >= 1 ? Math.floor(skiCount) : TRAIL_SKI_COUNT;
  const needed = Math.ceil((speed * life) / step) * skis;
  return Math.max(64, Math.ceil(needed / 64) * 64);
}

const TRAIL_SPACING = 0.75;
const TRAIL_LENGTH = 1.9;
const TRAIL_LIFETIME = 10;
const TRAIL_FADE_TIME = 2;
const TRAIL_OFFSET = 0.3;
/** 单帧位移超过该阈值视为瞬移/重置，不跨帧连线（米）。 */
const TRAIL_MAX_STEP = 6;

/** 滑痕实例池容量：由 MAX_SPEED / 间距 / 寿命 / 双板数推导（专家意见2 P1）。 */
export const TRAIL_CAPACITY = trailCapacityFor(MAX_SPEED, TRAIL_SPACING, TRAIL_LIFETIME, TRAIL_SKI_COUNT);

/** 雪道旗门/边桩（参考竞速旗门提示）：沿程旗杆与旗面规格，纯渲染不参与碰撞。 */
export const TRAIL_MARKER_START_Z = 20;
export const TRAIL_MARKER_END_Z = 820;
export const TRAIL_MARKER_SPACING = 40;
export const TRAIL_MARKER_ALTERNATE = 80;
export interface TrailMarkerSpec {
  x: number;
  y: number;
  z: number;
  side: -1 | 1;
  /** 红/蓝交替分段，便于从远处辨识滑行道。 */
  red: boolean;
}
/** 纯函数：雪道两侧旗杆/旗面的世界坐标（贴地 heightAt，左右对称，红蓝分段交替）。 */
export function trailMarkerSpecs(): TrailMarkerSpec[] {
  const specs: TrailMarkerSpec[] = [];
  for (let z = TRAIL_MARKER_START_Z; z <= TRAIL_MARKER_END_Z; z += TRAIL_MARKER_SPACING) {
    const hw = corridorHalfWidth(z);
    const red = Math.floor(z / TRAIL_MARKER_ALTERNATE) % 2 === 0;
    for (const side of [-1, 1] as const) {
      const x = side * hw;
      specs.push({ x, y: heightAt(x, z), z, side, red });
    }
  }
  return specs;
}

const SPRAY_CAPACITY = 256;
const SPRAY_GRAVITY = 6;

const WEATHER_TRANSITION_SECONDS = 1.5;

const TERRAIN_TEXTURE_SEED = 0x7e44a1;

const BACKDROP_PARALLAX_X = 0.5;
const BACKDROP_PARALLAX_Z = 0.9;

interface Snowflake {
  x: number;
  y: number;
  z: number;
  speed: number;
  phase: number;
  driftX: number;
  driftZ: number;
  size: number;
  opacity: number;
  streak: number;
  streakAngle: number;
  streakStretch: number;
}

/** 纯函数：雪花漂移速度分量（按漂移角分解，非有限输入安全回落）。 */
export function snowflakeDrift(driftAngle: number, driftSpeed: number): { driftX: number; driftZ: number } {
  const angle = Number.isFinite(driftAngle) ? driftAngle : 0;
  const speed = Math.max(0, Number.isFinite(driftSpeed) ? driftSpeed : 0);
  return { driftX: Math.sin(angle) * speed, driftZ: Math.cos(angle) * speed };
}

/** 纯函数：近景雪花短线倾角（rad），由水平漂移与下落速度决定，限制在 ±0.6 rad。 */
export function snowStreakAngle(driftX: number, fallSpeed: number): number {
  const dx = Number.isFinite(driftX) ? driftX : 0;
  const speed = Math.max(0.2, Number.isFinite(fallSpeed) ? fallSpeed : 1.2);
  const angle = clamp(Math.atan2(-dx, speed), -0.6, 0.6);
  return angle === 0 ? 0 : angle;
}

interface SprayParticle {
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  scale: number;
}

/**
 * 喷雪片元着色器（专家意见2 P1 跨 GPU 兼容）。
 * smoothstep 边界按升序书写：GLSL 规范不保证 edge0 >= edge1 时的结果，
 * 旧写法把两个边界写成降序（0.5 → 0.08），依赖驱动行为；
 * 现改为 1.0 - smoothstep(0.08, 0.5, x)。
 */
/** 天空穹顶顶点着色器（专家意见3 三-1）：把局部球面方向传给片元。 */
export const SKY_VERTEX_SHADER = `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * 天空片元着色器（专家意见3 三-1）：按视线方向计算
 * 天顶→地平线连续渐变（smoothstep）、柔和太阳光晕、高空薄云（2D FBM，按覆盖度阈值羽化）。
 * 所有渐变都在片元中按高度连续计算，不再依赖顶点色插值；输出走与场景一致的色调映射/色空间链路。
 */
export const SKY_FRAGMENT_SHADER = `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uNadir;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uCloudColor;
  uniform vec3 uCloudShade;
  uniform vec3 uFogColor;
  uniform float uCloudCover;
  uniform float uSunStrength;
  uniform float uTime;
  varying vec3 vDir;

  float hash21(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float cloudFbm(vec2 p) {
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      sum += valueNoise(p) * amp;
      p = p * 2.03 + vec2(17.1, 9.2);
      amp *= 0.5;
    }
    return sum;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = dir.y;

    // 1) 天顶→地平线连续渐变；地平线以下过渡到 nadir（主要被地形遮挡）。
    float up = smoothstep(0.0, 0.85, max(h, 0.0));
    vec3 col = mix(uHorizon, uZenith, pow(up, 0.85));
    col = mix(col, uNadir, smoothstep(0.0, 0.35, -h));

    // 2) 柔和太阳光晕：宽晕 + 窄核 + 低空大气散射，太阳附近辉光更集中、远景天空层次更明确。
    vec3 sunDir = normalize(uSunDir);
    float s = max(dot(dir, sunDir), 0.0);
    float halo = pow(s, 6.0) * 0.34 + pow(s, 40.0) * 0.22 + pow(s, 3.0) * 0.08;
    col += uSunColor * halo * uSunStrength;
    float lowSky = 1.0 - smoothstep(0.0, 0.5, abs(h));
    col = mix(col, uSunColor, pow(s, 2.5) * lowSky * 0.14 * uSunStrength);
    vec3 scatter = mix(uHorizon, uSunColor, 0.35);
    col += scatter * pow(1.0 - max(h, 0.0), 3.0) * 0.05 * uSunStrength;

    // 3) 高空薄云：方向投影到高空平面做 2D FBM；主云层 + 不同方向/尺度的细长卷云，
    // 卷云只在高空带保留，压低总体覆盖以保留大块干净天空。
    if (h > 0.015) {
      vec2 uv = dir.xz / (h + 0.18) * 1.6 + vec2(uTime * 0.006, uTime * 0.0024);
      float n = cloudFbm(uv) * 0.75 + cloudFbm(uv * 2.1 + vec2(4.7, -2.3)) * 0.25;
      float lowEdge = 0.62 - uCloudCover * 0.38;
      float highEdge = 0.86 - uCloudCover * 0.28;
      float cloud = smoothstep(lowEdge, max(lowEdge + 0.05, highEdge), n);
      float fade = smoothstep(0.015, 0.22, h) * (1.0 - smoothstep(0.72, 1.0, h) * 0.3);
      float lit = 0.55 + 0.45 * pow(max(dot(dir, sunDir), 0.0), 2.0);
      vec3 cloudCol = mix(uCloudShade, uCloudColor, clamp(lit + (n - 0.52) * 0.7, 0.0, 1.0));
      col = mix(col, cloudCol, cloud * fade * 0.62);
      vec2 uvCirrus =
        vec2(dir.x * 0.55 + dir.z * 0.32, dir.z * 0.18 - dir.x * 0.24) / (h + 0.24) * 2.2 +
        vec2(uTime * 0.0032, uTime * 0.0011);
      float cirrusNoise = cloudFbm(uvCirrus * vec2(1.0, 2.4) + vec2(11.3, -3.7));
      float cirrus = smoothstep(0.61 - uCloudCover * 0.12, 0.86 - uCloudCover * 0.08, cirrusNoise);
      float cirrusFade = smoothstep(0.16, 0.42, h) * (1.0 - smoothstep(0.82, 1.0, h) * 0.5);
      float cirrusLit = 0.6 + 0.4 * pow(max(dot(dir, sunDir), 0.0), 1.5);
      col = mix(col, mix(uCloudShade, uCloudColor, cirrusLit), cirrus * cirrusFade * 0.34);
    }

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // 8-bit 输出抖动：平滑天空渐变跨大面积时消除 1/255 量化色带（专家意见3 三-1）。
    gl_FragColor.rgb += (hash21(gl_FragCoord.xy) - 0.5) / 255.0;
  }
`;

/** 纯函数：天空高度渐变权重（0=地平线，1=天顶），与 Shader 的 smoothstep/pow 曲线一致。 */
export function skyGradientMix(height: number): number {
  const h = clamp(Number.isFinite(height) ? height : 0, 0, 1);
  const up = smoothStep01(clamp(h / 0.85, 0, 1));
  return Math.pow(up, 0.85);
}

/** 纯函数：薄云覆盖度夹取（0–1，非有限输入按 0）。 */
export function skyCloudCoverage(cloudCover: number): number {
  return clamp(Number.isFinite(cloudCover) ? cloudCover : 0, 0, 1);
}

/** 纯函数：薄云 FBM 阈值（覆盖度越高阈值越低，云层越密），与 Shader 公式一致。 */
export function skyCloudThreshold(cloudCover: number): { low: number; high: number } {
  const cover = skyCloudCoverage(cloudCover);
  return { low: 0.62 - cover * 0.38, high: 0.86 - cover * 0.28 };
}

export const SPRAY_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  varying float vOpacity;
  void main() {
    vec2 pc = gl_PointCoord - 0.5;
    // 柔和雪粉：中心亮、边缘羽化，随寿命衰减，不再是硬边圆点。
    float alpha = (1.0 - smoothstep(0.08, 0.5, length(pc))) * vOpacity;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(uColor, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * 雪粒片元着色器：圆点/近景拉长细线两种形态，透明度按每粒不透明度与天气可见比例衰减。
 * 颜色 uniform 经 THREE.Color 转入线性空间，输出必须走与场景一致的色调映射/sRGB 编码，
 * 否则黄昏暖色雪粒会被直接按线性值显示而偏暗、偏橙。
 */
export const SNOW_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vOpacity;
  varying float vStreak;
  varying float vAngle;
  void main() {
    vec2 pc = gl_PointCoord - 0.5;
    float alpha;
    if (vStreak > 0.5) {
      float ca = cos(vAngle);
      float sa = sin(vAngle);
      vec2 q = vec2(pc.x * ca + pc.y * sa, -pc.x * sa + pc.y * ca);
      float thin = 1.0 - smoothstep(0.04, 0.16, abs(q.x));
      float ends = 1.0 - smoothstep(0.28, 0.5, abs(q.y));
      alpha = thin * ends;
    } else {
      alpha = 1.0 - smoothstep(0.18, 0.5, length(pc));
    }
    float outAlpha = alpha * vOpacity * uOpacity;
    if (outAlpha < 0.01) discard;
    gl_FragColor = vec4(uColor, outAlpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * 纯函数：喷雪粒子视觉参数——随寿命衰减缩小并变淡，形成雪粉而非固定大小白点。
 * scale 用于区分雪雾（大团）、后喷（中）、刻滑扇形（细粉），夹取到 0.4–2。
 * 透明度随剩余寿命线性衰减到 0（专家意见2 P1）：旧实现寿命归零时仍有 0.18，会在消失瞬间跳变闪烁。
 */
export function sprayVisual(life: number, maxLife: number, scale = 1): { size: number; opacity: number } {
  const max = Number.isFinite(maxLife) && maxLife > 0 ? maxLife : 1;
  const remaining = Number.isFinite(life) ? clamp(life, 0, max) : 0;
  const t = remaining / max;
  const base = clamp(Number.isFinite(scale) ? scale : 1, 0.4, 2);
  return { size: (0.12 + 0.28 * t) * base, opacity: 0.9 * t };
}

export interface RidgeSpec {
  z: number;
  minHeight: number;
  maxHeight: number;
  color: string;
  seed: number;
  renderOrder: number;
  depth: number;
  peaks: number;
  /** 中景前坡裸岩比例（0–1，专家意见 #1/#3：积雪覆盖 + 岩石裸露）。 */
  rock: number;
  /** 横向分段数（专家意见2 三-1：近景更密、远景更疏，不把远山全部改成高精度网格）。 */
  segments: number;
  /** 前坡细节层级：2=近景（含局部悬崖带）、1=中景（单层岩带）、0=远景（简化四行）。 */
  detail: number;
  /** 次级山峰/山脊分叉数量（专家意见2 三-1）。 */
  secondary: number;
}

// 远层先画、近层后画（depthTest 关闭，renderOrder 升序即前后顺序），避免远山覆盖近山。
export const RIDGE_SPECS: readonly RidgeSpec[] = [
  {
    z: 520,
    minHeight: 60,
    maxHeight: 108,
    color: STYLE.ridgeNear,
    seed: 0x1a2b3c,
    renderOrder: -930,
    depth: 70,
    peaks: 4,
    rock: 0.18,
    segments: 96,
    detail: 2,
    secondary: 4,
  },
  {
    z: 600,
    minHeight: 85,
    maxHeight: 150,
    color: STYLE.ridgeMid,
    seed: 0x2b3c4d,
    renderOrder: -940,
    depth: 90,
    peaks: 4,
    rock: 0.55,
    segments: 72,
    detail: 1,
    secondary: 3,
  },
  {
    z: 700,
    minHeight: 110,
    maxHeight: 195,
    color: STYLE.ridgeFar,
    seed: 0x3c4d5e,
    renderOrder: -950,
    depth: 110,
    peaks: 5,
    rock: 0.26,
    segments: 48,
    detail: 0,
    secondary: 3,
  },
];

export interface RidgeAerialPerspective {
  /** 与天空/地平线色的混合比例（越大越浅、空气感越强）。 */
  haze: number;
  /** 峰顶雪线亮色强度（越远对比度越低）。 */
  crestContrast: number;
  /** 背光山谷阴影强度（越远越淡）。 */
  shade: number;
}

/** 纯函数：山体空气透视参数（专家意见 #1：越远颜色越浅、对比度越低）。layerIndex 0=近 1=中 2=远。 */
/**
 * 纯函数：背景山体/远山随天气的能见度衰减（专家意见3 七：阴天薄雾、暴雪冷色短能见度）。
 * cloudCover 0.18=晴天无衰减；0.5=少量飘雪薄雾；0.88=暴雪时近层约 0.62、远山约 0.9 融入雾色。
 * 只影响背景美术顶点色，不改地形/物理高度；非有限输入安全回落。
 */
export function backdropWeatherHaze(cloudCover: number, distance: number): number {
  const cover = clamp(Number.isFinite(cloudCover) ? cloudCover : 0, 0, 1);
  const d = Math.max(0, Number.isFinite(distance) ? distance : 0);
  const overcast = clamp((cover - 0.18) / 0.7, 0, 1);
  const farFactor = clamp((d - 180) / 700, 0, 1);
  return clamp(overcast * (0.35 + 0.55 * farFactor), 0, 0.92);
}

export function ridgeAerialPerspective(layerIndex: number): RidgeAerialPerspective {
  const order = clamp(Number.isFinite(layerIndex) ? layerIndex : 0, 0, 2);
  return {
    haze: 0.18 + order * 0.1,
    crestContrast: 0.58 - order * 0.08,
    shade: 0.35 - order * 0.05,
  };
}

export interface RidgeParallaxFactor {
  x: number;
  y: number;
  z: number;
}

/**
 * 纯函数：三层山体各自相对相机的位置视差系数（专家意见 #1：相机下降时的视差设计）。
 * 越远的山层系数越接近 1（更随相机保持远距离），越近的山层位移越明显。
 */
export function ridgeParallaxFactor(layerIndex: number): RidgeParallaxFactor {
  const order = clamp(Number.isFinite(layerIndex) ? layerIndex : 0, 0, 2);
  // 纵向（y）必须几乎完全跟随相机：雪道从起点到终点下降数百米，若按旧的 0.14–0.24 只跟随一部分，
  // 相机下降后山体会相对抬升到镜头之上，山脚裙边与地形之间露出大片雾色横带（专家意见3 三-1/三-2）。
  return {
    x: 0.35 + order * 0.1,
    y: 0.97 + order * 0.01,
    z: 0.72 + order * 0.1,
  };
}

export interface RidgeProfileSpec {
  minHeight: number;
  maxHeight: number;
  seed: number;
  peaks?: number;
  /** 次级山峰/山脊分叉数量（专家意见2 三-1）；省略时按主峰数推导。 */
  secondary?: number;
  /** 该层横向分段数（用于保证次峰宽度不小于 3 个列间距，避免欠采样）；省略按 64。 */
  segments?: number;
}

/**
 * 纯函数：确定性的多峰山脊剖面高度（m）。
 * 每层生成 peaks 个独立峰顶（位置/高度/宽度由 seed 决定），峰间自然落到山谷基座，
 * 保证有明显峰顶、山脊与山谷，而不是单一正弦平面。
 * 专家意见2 三-1：再叠加 secondary 个更窄、左右不对称（skew）的次级山峰，
 * 在主峰包络上形成不规则次峰与山脊分叉；所有随机量按峰序号固定消耗，结果与 x 无关地确定。
 */
export function ridgeHeightAt(x: number, spec: RidgeProfileSpec, halfWidth = RIDGE_HALF_WIDTH): number {
  const peaks = Math.max(1, Math.floor(spec.peaks ?? 4));
  const rng = mulberry32(spec.seed);
  const base = spec.minHeight * 0.52;
  const span = halfWidth * 2;
  let height = base;
  for (let i = 0; i < peaks; i++) {
    const center = -halfWidth + ((i + 0.5 + (rng() - 0.5) * 0.45) / peaks) * span;
    const peakHeight = spec.minHeight + (spec.maxHeight - spec.minHeight) * (0.72 + 0.28 * rng());
    const width = (span / peaks) * (0.78 + 0.42 * rng());
    const d = Math.abs(x - center) / width;
    if (d < 1) {
      const profile = Math.pow(1 - d, 1.18);
      height = Math.max(height, peakHeight * profile + spec.minHeight * 0.35 * (1 - profile));
    }
  }
  const secondary = Math.max(0, Math.floor(spec.secondary ?? Math.max(2, Math.round(peaks * 0.75))));
  const secondaryRng = mulberry32((spec.seed ^ 0x5eed1e) >>> 0);
  // 次峰宽度下限 = 3 个列间距，保证远景（分段更疏）也不会把次峰采样成锯齿。
  const minSecondaryWidth = (span / Math.max(2, Math.floor(spec.segments ?? 64))) * 3;
  for (let i = 0; i < secondary; i++) {
    const center = -halfWidth + ((i + 0.5 + (secondaryRng() - 0.5) * 0.9) / secondary) * span;
    const bump = (spec.maxHeight - spec.minHeight) * (0.3 + 0.25 * secondaryRng());
    const width = Math.max(minSecondaryWidth, (span / secondary) * (0.12 + 0.1 * secondaryRng()));
    const skew = 0.55 + 0.9 * secondaryRng();
    const signed = (x - center) / width;
    const d = Math.abs(signed) * (signed < 0 ? skew : 1);
    if (d < 1) height += bump * Math.pow(1 - d, 1.35);
  }
  return Math.min(spec.maxHeight, Math.max(spec.minHeight * 0.45, height));
}

/** snowSurfaceFbm 内部坐标缩放（用于把输入倍率换算成噪声波长）。 */
const FBM_COORD_SCALE = 0.045;
/** snowSurfaceFbm 相邻倍频坐标倍率。 */
const FBM_OCTAVE_LACUNARITY = 2.03;

/** 纯函数：snowSurfaceFbm(coord * frequency, ..., octaves) 的最细倍频世界波长（m）。 */
export function snowFbmFinestWavelength(frequency: number, octaves = 3): number {
  if (!Number.isFinite(frequency) || frequency <= 0) return 0;
  const count = Math.max(1, Math.floor(Number.isFinite(octaves) ? octaves : 1));
  return 1 / (frequency * FBM_COORD_SCALE * Math.pow(FBM_OCTAVE_LACUNARITY, count - 1));
}
/** 裸岩噪声横向输入倍率（专家意见2 三-1）。 */
const RIDGE_ROCK_FREQ = 2.2;
/** 悬崖噪声横向输入倍率（专家意见2 三-1）。 */
const RIDGE_CLIFF_FREQ = 0.9;

/** 纯函数：山体列间距（m），segments 为该层横向分段数。 */
export function ridgeColumnSpacing(segments: number): number {
  const count = Math.max(2, Math.floor(Number.isFinite(segments) ? segments : 64));
  return (RIDGE_HALF_WIDTH * 2) / count;
}

/**
 * 纯函数：山体噪声带限系数（0–1，专家意见2 三-1 第3轮）。
 * 山体按列采样（近景列间距约 18.75 m、远景 37.5 m），若噪声最细一层的波长小于列间距，
 * 逐列采样会把噪声混叠成"每列一个随机值"——相邻列的裸岩/悬崖强度大幅跳变，
 * 在山体上形成规则锯齿尖刺与竖直条带，正好违背"不规则次峰、裸岩按噪声分布而非整齐过渡"。
 * 这里按列间距降频：最细一层波长至少覆盖 minColumns 列。
 * columnSpacing 非有限或 ≤0 时不限制（返回 1），保持旧调用与旧断言兼容。
 */
export function ridgeNoiseBandLimit(
  columnSpacing: number,
  baseFrequency: number,
  octaves = 3,
  minColumns = 4,
): number {
  if (!Number.isFinite(columnSpacing) || columnSpacing <= 0) return 1;
  const frequency = Number.isFinite(baseFrequency) && baseFrequency > 0 ? baseFrequency : 0;
  if (frequency <= 0) return 1;
  const count = Math.max(1, Math.floor(Number.isFinite(octaves) ? octaves : 1));
  const finestWavelength = 1 / (frequency * Math.pow(2.03, count - 1));
  const required = columnSpacing * Math.max(1, Math.floor(Number.isFinite(minColumns) ? minColumns : 1));
  return Math.min(1, finestWavelength / required);
}

/**
 * 纯函数：山体正面裸岩分布噪声（0–1，专家意见2 三-1：裸岩按噪声分布而非整齐过渡）。
 * columnSpacing 传入该层列间距时按带限采样（见 ridgeNoiseBandLimit），缺省不限制。
 */
export function ridgeRockNoise(x: number, seed: number, columnSpacing = 0): number {
  const safeX = Number.isFinite(x) ? x : 0;
  const safeSeed = Number.isFinite(seed) ? Math.trunc(seed) : 0;
  const scale = ridgeNoiseBandLimit(columnSpacing, RIDGE_ROCK_FREQ * FBM_COORD_SCALE, 3, 4);
  return snowSurfaceFbm(safeX * scale * RIDGE_ROCK_FREQ + (safeSeed % 997) * 1.37, (safeSeed % 89) * 2.1, 3);
}

/**
 * 纯函数：山体受光面比例（0–1，专家意见2 三-1：近景山体增加明显明暗面）。
 * 峰线向 +x 抬升的一侧朝 -x（太阳所在侧）受光；太阳方向取自当前天气高度缩放，
 * 天气改变太阳高度时山体明暗面随之变化，与地形方向光保持一致。
 */
export function ridgeFacetLight(crestSlope: number, sunHeightScale: number): number {
  const slope = Number.isFinite(crestSlope) ? clamp(crestSlope, -1.5, 1.5) : 0;
  const sun = sunOffsetForWeather(sunHeightScale);
  const length = Math.hypot(sun.x, sun.y, sun.z) || 1;
  return clamp(0.5 + slope * -(sun.x / length) * 0.8, 0, 1);
}

/** 纯函数：各层明暗面对比度（近景最强、远景最弱），layerIndex 0=近 1=中 2=远。 */
export function ridgeFacetContrast(layerIndex: number): number {
  const order = Math.round(clamp(Number.isFinite(layerIndex) ? layerIndex : 0, 0, 2));
  return [0.5, 0.34, 0.2][order] ?? 0.2;
}

export interface RidgePaintParams {
  /** 雪线比例（峰线越高越接近 1）。 */
  snow: number;
  /** 裸岩混合比例（按噪声分布，受 spec.rock 调制）。 */
  rockMix: number;
  /** 受光比例（0–1）。 */
  facet: number;
  /** 背光阴影强度（(1-受光) × 该层对比度）。 */
  shadow: number;
}

/**
 * 纯函数：单列山体着色参数（专家意见2 三-1 第2轮：把着色逻辑从私有方法抽出为可测纯函数）。
 * 雪线随峰线高度、裸岩按噪声分布、明暗面随当前天气太阳方向；非有限输入安全回落。
 */
export function ridgePaintParams(
  spec: { minHeight: number; maxHeight: number; seed: number; rock: number; segments?: number },
  layerIndex: number,
  x: number,
  crestY: number,
  crestSlope: number,
  sunHeightScale: number,
): RidgePaintParams {
  const valley = spec.minHeight * 0.52;
  const range = Math.max(1, spec.maxHeight - valley);
  const safeCrest = Number.isFinite(crestY) ? crestY : valley;
  const snow = clamp((safeCrest - valley) / range, 0, 1);
  const columnSpacing = Number.isFinite(spec.segments) ? ridgeColumnSpacing(spec.segments as number) : 0;
  const rockMix = clamp(spec.rock * (0.3 + 1.25 * ridgeRockNoise(x, spec.seed, columnSpacing)), 0, 1);
  const facet = ridgeFacetLight(crestSlope, sunHeightScale);
  return { snow, rockMix, facet, shadow: (1 - facet) * ridgeFacetContrast(layerIndex) };
}

/**
 * 纯函数：局部悬崖强度（0–1，专家意见2 三-1：只有部分区段出现悬崖/岩壁）。
 * columnSpacing 传入该层列间距时按带限采样，避免悬崖带逐列跳变形成规则尖刺。
 */
export function ridgeCliffFactor(x: number, seed: number, columnSpacing = 0): number {
  const safeX = Number.isFinite(x) ? x : 0;
  const safeSeed = Number.isFinite(seed) ? Math.trunc(seed) : 0;
  const scale = ridgeNoiseBandLimit(columnSpacing, RIDGE_CLIFF_FREQ * FBM_COORD_SCALE, 2, 4);
  const noise = snowSurfaceFbm(safeX * scale * RIDGE_CLIFF_FREQ + (safeSeed % 1000) * 3.7, (safeSeed % 97) * 1.3, 2);
  return clamp((noise - 0.42) * 3.2, 0, 1);
}

export type RidgeRowRole = "base" | "slope" | "cliffBase" | "cliffTop" | "crest" | "back";

export interface RidgeRowSpec {
  role: RidgeRowRole;
  /** 前坡平滑（无悬崖）时的深度比例 0=坡脚 1=峰线。 */
  smoothDepth: number;
  /** 前坡平滑（无悬崖）时的高度比例 0=谷底 1=峰线。 */
  smoothHeight: number;
  /** 悬崖最陡时的深度比例（仅悬崖行使用）。 */
  steepDepth?: number;
  /** 悬崖最陡时的高度比例（仅悬崖行使用）。 */
  steepHeight?: number;
}

/**
 * 纯函数：山体前坡行布局（专家意见2 三-1：近、中、远景采用不同几何复杂度）。
 * detail 2=近景（坡脚/雪坡/悬崖底/悬崖顶/峰线/后坡底）、1=中景（单层岩带）、0=远景（简化四行）。
 */
export function ridgeRowLayout(detail: number): readonly RidgeRowSpec[] {
  const level = clamp(Math.floor(Number.isFinite(detail) ? detail : 0), 0, 2);
  if (level === 2) {
    return [
      { role: "base", smoothDepth: 0, smoothHeight: 0 },
      { role: "slope", smoothDepth: 0.28, smoothHeight: 0.22 },
      { role: "cliffBase", smoothDepth: 0.38, smoothHeight: 0.45, steepDepth: 0.55, steepHeight: 0.5 },
      { role: "cliffTop", smoothDepth: 0.78, smoothHeight: 0.7, steepDepth: 0.6, steepHeight: 0.88 },
      { role: "crest", smoothDepth: 1, smoothHeight: 1 },
      { role: "back", smoothDepth: 1, smoothHeight: 0 },
    ];
  }
  if (level === 1) {
    return [
      { role: "base", smoothDepth: 0, smoothHeight: 0 },
      { role: "slope", smoothDepth: 0.4, smoothHeight: 0.3 },
      { role: "cliffTop", smoothDepth: 0.68, smoothHeight: 0.42, steepDepth: 0.62, steepHeight: 0.74 },
      { role: "crest", smoothDepth: 1, smoothHeight: 1 },
      { role: "back", smoothDepth: 1, smoothHeight: 0 },
    ];
  }
  return [
    { role: "base", smoothDepth: 0, smoothHeight: 0 },
    { role: "slope", smoothDepth: 0.68, smoothHeight: 0.42 },
    { role: "crest", smoothDepth: 1, smoothHeight: 1 },
    { role: "back", smoothDepth: 1, smoothHeight: 0 },
  ];
}

export interface RidgeLayerGeometry {
  columns: number;
  rows: number;
  positions: Float32Array;
  indices: Uint16Array;
}

/**
 * 纯函数：单层山体网格（专家意见2 三-1）。
 * 列数按 spec.segments（近密远疏），前坡行按 spec.detail 展开，
 * 悬崖行在 ridgeCliffFactor 高的区段收窄深度差、拉大高度差，形成局部岩壁。
 */
export function ridgeLayerGeometry(spec: RidgeSpec): RidgeLayerGeometry {
  const columns = Math.max(2, Math.floor(spec.segments) + 1);
  const layout = ridgeRowLayout(spec.detail);
  const rows = layout.length;
  const positions = new Float32Array(columns * rows * 3);
  // 山体前坡行底：旧实现 valley=minHeight*0.52 使岩带/雪坡全部挤在峰顶下方几十米内，
  // 山脚到谷底只剩一整块 200 m 高的雾色裙边（专家意见3 三-1：大面积水平雾色带）。
  // 现在把前坡行展开到峰顶下方约 1.5~2 倍 minHeight 处，让岩带/雪坡覆盖真正的山体高度；
  // 裙边（base→slope）只保留在最下方一段，并由 paintRidgeLayer 染成接近天空地平线的雾色。
  const valley = -spec.minHeight;
  const frontZ = spec.z - spec.depth * 0.5;
  const backZ = spec.z + spec.depth;
  const columnSpacing = ridgeColumnSpacing(spec.segments);
  for (let c = 0; c < columns; c++) {
    const x = -RIDGE_HALF_WIDTH + (2 * RIDGE_HALF_WIDTH * c) / (columns - 1);
    const crest = ridgeHeightAt(x, spec);
    const cliff = ridgeCliffFactor(x, spec.seed, columnSpacing);
    for (let r = 0; r < rows; r++) {
      const row = layout[r];
      const offset = (c * rows + r) * 3;
      let y = RIDGE_BOTTOM_Y;
      let z = frontZ;
      if (row.role === "back") {
        z = backZ;
      } else if (row.role === "crest") {
        y = crest;
        z = spec.z;
      } else if (row.role !== "base") {
        const steepDepth = row.steepDepth ?? row.smoothDepth;
        const steepHeight = row.steepHeight ?? row.smoothHeight;
        const depth = lerp(row.smoothDepth, steepDepth, cliff);
        const heightT = lerp(row.smoothHeight, steepHeight, cliff);
        y = valley - 4 + (crest - valley) * heightT;
        z = frontZ + (spec.z - frontZ) * depth;
      }
      positions[offset] = x;
      positions[offset + 1] = y;
      positions[offset + 2] = z;
    }
  }
  // 只输出前坡各带（base → crest，自下而上依次覆盖）；保留 back 行顶点以维持网格布局但不再绘制
  // “峰线→后坡底”的雾色背面带（专家意见3 三-1/三-2）：材质关闭深度测试时，背面带会以整片雾色
  // 遮住天空 Shader，形成水平色带与平板般的天幕。winding 统一，双面材质下与旧前坡一致。
  const indices = new Uint16Array((columns - 1) * (rows - 2) * 6);
  let i = 0;
  for (let r = 0; r < rows - 2; r++) {
    for (let c = 0; c < columns - 1; c++) {
      const a = c * rows + r;
      const b = a + 1;
      const d = (c + 1) * rows + r;
      const e = d + 1;
      indices[i++] = a;
      indices[i++] = b;
      indices[i++] = d;
      indices[i++] = b;
      indices[i++] = e;
      indices[i++] = d;
    }
  }
  return { columns, rows, positions, indices };
}


/**
 * 远景二维程序化山体（专家意见3 三-2）：独立于玩家雪道高度场 heightAt() 的远景美术网格。
 * 山体是 (x, z) 二维高度场：主峰列 + 沿纵深蜿蜒的山脊线 + 大/中/小多尺度噪声与脊状沟壑，
 * 再按真实坡度、海拔与太阳方向着色（雪线、裸岩、背光冷蓝、山脊亮雪）。
 * 覆盖 x∈[-1125,1125]、z∈[780,1260]，位于三层近/中/远景山脊之后。
 */
export interface DistantRangeSpec {
  minX: number;
  maxX: number;
  columns: number;
  minZ: number;
  maxZ: number;
  rows: number;
  seed: number;
}

export const DISTANT_RANGE: DistantRangeSpec = {
  minX: -1125,
  maxX: 1125,
  // 远山细分：相对基线 151×33 网格至少翻倍（301×65，横向间距 7.5 m），消除折纸面片轮廓。
  columns: 301,
  minZ: 780,
  maxZ: 1260,
  rows: 65,
  seed: 0x4d2a17,
};

/** 远景网格横向间距（m）。 */
export const DISTANT_GRID_SPACING = (DISTANT_RANGE.maxX - DISTANT_RANGE.minX) / (DISTANT_RANGE.columns - 1);
/** 几何噪声最低波长相对网格间距的倍数（专家意见4 三-问题1：λ_min ≥ 4Δx，避免欠采样混叠）。 */
export const DISTANT_GEOMETRY_MIN_WAVELENGTH_FACTOR = 4;
/**
 * 远景几何高度场只保留网格可靠表达的大/中尺度分量（专家意见4 三-问题1）。
 * 所有分量最细波长均 ≥ 4×网格间距（≈30 m）；更细的岩石/雪脊交给片元细节 Shader。
 */
export const DISTANT_GEOMETRY_NOISE = {
  large: { fx: 0.085, fz: 0.085, octaves: 3, amp: 86 },
  ridged: { fx: 0.14, fz: 0.07, octaves: 2, amp: 104 },
  mid: { fx: 0.12, fz: 0.1, octaves: 2, amp: 50 },
  detail: { fx: 0.21, fz: 0.17, octaves: 2, amp: 10 },
} as const;

/** 纯函数：远景几何噪声分量中的最小世界波长（m）。 */
export function distantGeometryMinNoiseWavelength(): number {
  let min = Number.POSITIVE_INFINITY;
  for (const layer of Object.values(DISTANT_GEOMETRY_NOISE)) {
    for (const frequency of [layer.fx, layer.fz]) {
      min = Math.min(min, snowFbmFinestWavelength(frequency, layer.octaves));
    }
  }
  return Number.isFinite(min) ? min : 0;
}

/** 主峰列（沿蜿蜒后的 x 坐标：峰心、高度 m、半宽 m），峰谷交错构成山脉骨架。 */
const DISTANT_PEAKS: readonly (readonly [number, number, number])[] = [
  [-980, 145, 220],
  [-700, 235, 235],
  [-420, 180, 200],
  [-150, 275, 230],
  [140, 205, 210],
  [430, 250, 235],
  [720, 195, 215],
  [980, 140, 200],
];

const DISTANT_NORMAL_STEP = 8;

/** 纯函数：远景山体二维高度 H(x,z)（m，确定性、有界）。 */
export function distantMountainHeight(x: number, z: number): number {
  const cx = Number.isFinite(x) ? x : 0;
  const cz = Number.isFinite(z) ? z : DISTANT_RANGE.minZ;
  const spanZ = DISTANT_RANGE.maxZ - DISTANT_RANGE.minZ;
  // 前坡从山脚向纵深抬升（z 前缘 780 → 约 1010 抬升完成），之后维持高山体。
  const rise = 0.2 + 0.8 * smoothStep01(clamp((cz - DISTANT_RANGE.minZ) / 230, 0, 1));
  void spanZ;
  // 山脊线沿纵深蜿蜒：不同 z 的峰位左右偏移，形成有纵深的山脊与谷地而不是单层剪影。
  const meander = 72 * Math.sin(cz * 0.0065 + 0.8) + 34 * Math.sin(cz * 0.014 - 1.7);
  const u = cx + meander;
  let base = 0;
  for (const [center, height, width] of DISTANT_PEAKS) {
    const d = Math.abs(u - center) / width;
    if (d < 1) base = Math.max(base, height * Math.pow(1 - d, 1.2));
  }
  // 多尺度二维噪声（专家意见4 三-问题1）：只保留网格可稳定采样的大/中尺度地形变化，
  // 最细波长 ≥ 4×网格间距（≈63 m）；更细岩石、雪脊与凹凸交给远景片元细节 Shader。
  const large =
    snowSurfaceFbm(cx * DISTANT_GEOMETRY_NOISE.large.fx + 5.1, cz * DISTANT_GEOMETRY_NOISE.large.fz - 2.4, DISTANT_GEOMETRY_NOISE.large.octaves) - 0.5;
  const ridgedRaw = snowSurfaceFbm(
    cx * DISTANT_GEOMETRY_NOISE.ridged.fx + 17.3,
    cz * DISTANT_GEOMETRY_NOISE.ridged.fz + 3.9,
    DISTANT_GEOMETRY_NOISE.ridged.octaves,
  );
  const ridged = 1 - Math.abs(2 * ridgedRaw - 1);
  const mid =
    snowSurfaceFbm(cx * DISTANT_GEOMETRY_NOISE.mid.fx + 2.7, cz * DISTANT_GEOMETRY_NOISE.mid.fz - 6.1, DISTANT_GEOMETRY_NOISE.mid.octaves) - 0.5;
  const detail =
    snowSurfaceFbm(cx * DISTANT_GEOMETRY_NOISE.detail.fx - 8.3, cz * DISTANT_GEOMETRY_NOISE.detail.fz + 4.7, DISTANT_GEOMETRY_NOISE.detail.octaves) - 0.5;
  const envelope = clamp(base / 190, 0, 1) * rise;
  const body =
    base * rise +
    large * DISTANT_GEOMETRY_NOISE.large.amp * envelope +
    (ridged - 0.52) * DISTANT_GEOMETRY_NOISE.ridged.amp * envelope +
    mid * DISTANT_GEOMETRY_NOISE.mid.amp * envelope +
    detail * DISTANT_GEOMETRY_NOISE.detail.amp * envelope;
  // 前缘渐低形成山脚，与近景山脊衔接；后缘靠后的部分被前峰地形遮挡（无深度测试，按行由后向前绘制）。
  return clamp(body * (0.3 + 0.7 * rise), -10, 430);
}

export interface DistantNormal {
  nx: number;
  ny: number;
  nz: number;
  /** 坡度（gradient 模长）。 */
  slope: number;
}

/** 纯函数：远景山体表面法线（中心差分，沿 x/z 真实起伏而非仅横向剖面）。 */
export function distantMountainNormal(x: number, z: number, step = DISTANT_NORMAL_STEP): DistantNormal {
  const s = Number.isFinite(step) && step > 0 ? step : DISTANT_NORMAL_STEP;
  const px = Number.isFinite(x) ? x : 0;
  const pz = Number.isFinite(z) ? z : DISTANT_RANGE.minZ;
  const dhx = (distantMountainHeight(px + s, pz) - distantMountainHeight(px - s, pz)) / (2 * s);
  const dhz = (distantMountainHeight(px, pz + s) - distantMountainHeight(px, pz - s)) / (2 * s);
  const nx = -dhx;
  const nz = -dhz;
  const len = Math.hypot(nx, 1, nz) || 1;
  return { nx: nx / len, ny: 1 / len, nz: nz / len, slope: Math.hypot(nx, nz) };
}

export interface DistantShade {
  /** 积雪覆盖比例（0–1）：高海拔缓坡高、陡坡低。 */
  snow: number;
  /** 裸岩比例（1 - snow）。 */
  rock: number;
  /** 太阳受光因子（0–1，随天气太阳高度变化）。 */
  light: number;
  /** 坡度（gradient 模长）。 */
  slope: number;
  /** 相对海拔（0–1）。 */
  altitude: number;
}

/** 纯函数：远景山体着色参数（专家意见3 三-2：坡度 + 海拔 + 太阳方向决定雪/岩/明暗）。 */
export function distantMountainShade(x: number, z: number, sunHeightScale: number): DistantShade {
  const px = Number.isFinite(x) ? x : 0;
  const pz = Number.isFinite(z) ? z : DISTANT_RANGE.minZ;
  const height = distantMountainHeight(px, pz);
  const normal = distantMountainNormal(px, pz);
  const sun = sunOffsetForWeather(sunHeightScale);
  const len = Math.hypot(sun.x, sun.y, sun.z) || 1;
  const light = clamp(
    normal.nx * (sun.x / len) + normal.ny * (sun.y / len) + normal.nz * (sun.z / len),
    0,
    1,
  );
  const altitude = clamp((height - 10) / 330, 0, 1);
  // 顶点色噪声同样按网格带限（约 120 m），避免每列独立跳变；细尺度裸岩/雪痕由片元细节 Shader 补足。
  const rockNoise = snowSurfaceFbm(px * 0.09 + 13.1, pz * 0.09 - 7.3, 2);
  // 高海拔缓坡积雪、陡坡岩石与雪线交错、山谷（低海拔）裸露岩石与积雪堆积。
  // 坡度权重按远景实际坡度分布（p50≈1.2）归一，避免大部分山体被一刀切判为裸岩。
  const steep = clamp((normal.slope - 0.3) / 1.7, 0, 1);
  const snowLine = clamp(0.7 + altitude * 0.36 + (rockNoise - 0.5) * 0.6 - steep * 0.56, 0, 1);
  return { snow: snowLine, rock: 1 - snowLine, light, slope: normal.slope, altitude };
}

export interface DistantRangeGeometry {
  columns: number;
  rows: number;
  positions: Float32Array;
  indices: Uint32Array;
}

/** 纯函数：二维山体网格（从后向前输出三角形，使前方山坡覆盖后方山脚，无需深度测试）。 */
export function distantMountainGeometry(spec: DistantRangeSpec = DISTANT_RANGE): DistantRangeGeometry {
  const columns = Math.max(2, Math.floor(spec.columns));
  const rows = Math.max(2, Math.floor(spec.rows));
  const positions = new Float32Array(columns * rows * 3);
  let p = 0;
  for (let r = 0; r < rows; r++) {
    const z = spec.minZ + ((spec.maxZ - spec.minZ) * r) / (rows - 1);
    for (let c = 0; c < columns; c++) {
      const x = spec.minX + ((spec.maxX - spec.minX) * c) / (columns - 1);
      positions[p++] = x;
      positions[p++] = distantMountainHeight(x, z);
      positions[p++] = z;
    }
  }
  const indices = new Uint32Array((columns - 1) * (rows - 1) * 6);
  let i = 0;
  for (let r = rows - 2; r >= 0; r--) {
    for (let c = 0; c < columns - 1; c++) {
      const a = r * columns + c;
      const b = a + 1;
      const d = (r + 1) * columns + c;
      const e = d + 1;
      indices[i++] = a;
      indices[i++] = d;
      indices[i++] = b;
      indices[i++] = b;
      indices[i++] = d;
      indices[i++] = e;
    }
  }
  return { columns, rows, positions, indices };
}

/** 远景山体片元细节噪声（专家意见4 三-问题1）：细尺度岩石/雪脊交给 Shader，而非几何高度场。 */
export const DISTANT_MOUNTAIN_DETAIL_GLSL = /* glsl */ `
float distantDetailHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float distantDetailNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = distantDetailHash(i);
  float b = distantDetailHash(i + vec2(1.0, 0.0));
  float c = distantDetailHash(i + vec2(0.0, 1.0));
  float d = distantDetailHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float distantDetailFbm(vec2 p) {
  return distantDetailNoise(p) * 0.6 + distantDetailNoise(p * 2.07 + vec2(5.1, -7.3)) * 0.4;
}
`;

/** 为远景山体注入片元级岩石/雪脊细节（不改变网格采样，也不改变物理地形）。 */
export function applyDistantMountainDetailShader(material: THREE.MeshBasicMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vDistantWorld;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvDistantWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vDistantWorld;\n${DISTANT_MOUNTAIN_DETAIL_GLSL}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
float distantFine = distantDetailFbm(vDistantWorld.xz * 0.095);
float distantRock = smoothstep(0.58, 0.78, distantDetailFbm(vDistantWorld.xz * 0.19 + vec2(7.7, -3.1)));
diffuseColor.rgb *= mix(0.91, 1.09, distantFine);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.86, 0.9, 0.94), distantRock * 0.16);
`,
      );
  };
  material.customProgramCacheKey = () => "distant-mountain-detail-v1";
}

/**
 * 远山/近脊片元细节 GLSL（真实山体纹理，不改变几何与物理地形）：
 * 多倍频 fBm（3 octaves）+ 顺坡岩/雪条纹；强度由 uRidgeFinish（相机进入终点段）驱动。
 */
export const RIDGE_DETAIL_GLSL = /* glsl */ `
float ridgeDetailHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float ridgeDetailNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = ridgeDetailHash(i);
  float b = ridgeDetailHash(i + vec2(1.0, 0.0));
  float c = ridgeDetailHash(i + vec2(0.0, 1.0));
  float d = ridgeDetailHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float ridgeDetailFbm(vec2 p) {
  float v = 0.0;
  float amp = 0.55;
  for (int i = 0; i < 3; i++) {
    v += ridgeDetailNoise(p) * amp;
    p = p * 2.07 + vec2(13.7, -7.1);
    amp *= 0.5;
  }
  return v;
}
`;

/** 为山脊层注入片元级岩石/雪脊纹理与终点段山脚林带（不改变网格采样与物理地形）。 */
export function applyRidgeDetailShader(material: THREE.MeshBasicMaterial): void {
  // 细节/林带强度由相机沿程位置统一驱动（终点前 ~300 m 内渐入），避免仅靠各层世界 z 导致
  // z350 机位的中远景层被误判进入终点段。
  const ridgeFinishUniform = { value: 0 };
  material.userData.ridgeFinishUniform = ridgeFinishUniform;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRidgeFinish = ridgeFinishUniform;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vRidgeLocal;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRidgeLocal = position.xy;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec2 vRidgeLocal;\nuniform float uRidgeFinish;\n${RIDGE_DETAIL_GLSL}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
// 近景山脊在终点段（uRidgeFinish=1）逐片元增加顺坡岩/雪条纹，弱化大块面片的平涂感；
// 主要沿 x 变化、沿 y 缓变，避免逐像素高频噪声同时拉低空旷天空与 MAE。
float ridgeFinish = uRidgeFinish;
float ridgeFlute = ridgeDetailNoise(vec2(vRidgeLocal.x * 0.20 + vRidgeLocal.y * 0.01, 3.7));
float ridgeFluteFine = ridgeDetailNoise(vec2(vRidgeLocal.x * 0.45 + vRidgeLocal.y * 0.02, 9.1));
float ridgePatch = ridgeDetailNoise(vec2(vRidgeLocal.x * 0.06 + vRidgeLocal.y * 0.01, vRidgeLocal.y * 0.045) + vec2(17.3, 1.1));
float ridgeDetailStrength = ridgeFinish;
diffuseColor.rgb *= 1.0 + ((ridgeFlute - 0.5) * 0.15 + (ridgeFluteFine - 0.5) * 0.075 + (ridgePatch - 0.5) * 0.09) * ridgeDetailStrength;
// 海拔冷暖层次：高处偏亮雪、低处偏冷岩/林，避免整面同色雾板。
float ridgeAlt = smoothstep(-150.0, 120.0, vRidgeLocal.y);
diffuseColor.rgb = mix(diffuseColor.rgb * vec3(0.97, 0.985, 0.997), diffuseColor.rgb * vec3(1.004, 1.002, 0.998), ridgeAlt * ridgeDetailStrength);
// 终点段山谷两侧林带：低处山坡成片松林（仅终点段、仅两侧山坡，保留中央山体/天空）。
float ridgeForestSide = smoothstep(180.0, 260.0, abs(vRidgeLocal.x));
float ridgeForestBand = smoothstep(-150.0, -80.0, vRidgeLocal.y) * (1.0 - smoothstep(0.0, 70.0, vRidgeLocal.y));
float ridgeForestPatch = smoothstep(0.53, 0.56, ridgeDetailFbm(vec2(vRidgeLocal.x * 0.075 + 2.7, vRidgeLocal.y * 0.14 - 1.3)));
float ridgeForest = ridgeForestSide * ridgeForestBand * ridgeForestPatch * ridgeFinish;
vec3 ridgeForestColor = vec3(0.075, 0.155, 0.095) * (0.72 + 0.56 * ridgeDetailFbm(vRidgeLocal * 0.15 + vec2(1.9, 4.3)));
diffuseColor.rgb = mix(diffuseColor.rgb, ridgeForestColor, ridgeForest * 0.85);
`,
      );
  };
  material.customProgramCacheKey = () => "ridge-detail-forest-v1";
}

export interface TreeTierSpec {
  radius: number;
  height: number;
  base: number;
  snow: number;
}

/**
 * 5 种松树轮廓（专家意见 #3）：经典锥形、三层塔形、细长尖塔、宽冠三层、四层雪松。
 * 所有层都限制在共享碰撞树冠范围（底 1.0*scale、顶 4.4*scale、底半径 1.35*scale）内。
 */
export const TREE_VARIANTS: readonly (readonly TreeTierSpec[])[] = [
  [{ radius: 1.35, height: 3.4, base: 1.0, snow: 0.34 }],
  [
    { radius: 1.35, height: 1.55, base: 1.0, snow: 0.28 },
    { radius: 1.05, height: 1.45, base: 2.0, snow: 0.42 },
    { radius: 0.72, height: 1.35, base: 2.9, snow: 0.58 },
  ],
  [
    { radius: 1.0, height: 1.7, base: 1.0, snow: 0.3 },
    { radius: 0.82, height: 1.6, base: 2.0, snow: 0.46 },
    { radius: 0.6, height: 1.6, base: 2.75, snow: 0.62 },
  ],
  [
    { radius: 1.35, height: 1.8, base: 1.0, snow: 0.3 },
    { radius: 1.1, height: 1.7, base: 2.0, snow: 0.44 },
    { radius: 0.8, height: 1.5, base: 2.85, snow: 0.56 },
  ],
  [
    { radius: 1.2, height: 1.25, base: 1.0, snow: 0.36 },
    { radius: 1.05, height: 1.25, base: 1.85, snow: 0.48 },
    { radius: 0.85, height: 1.2, base: 2.65, snow: 0.58 },
    { radius: 0.55, height: 1.1, base: 3.25, snow: 0.7 },
  ],
];

export function treeVariantIndex(tree: { variant?: number; tone: number }): number {
  const count = TREE_VARIANTS.length;
  if (typeof tree.variant === "number" && Number.isFinite(tree.variant)) {
    return ((Math.floor(tree.variant) % count) + count) % count;
  }
  const tone = Number.isFinite(tree.tone) ? clamp(tree.tone, 0, 0.999) : 0;
  return Math.min(count - 1, Math.floor(tone * count));
}

export function rockVariantIndex(rock: { variant?: number; tone: number }): number {
  if (typeof rock.variant === "number" && Number.isFinite(rock.variant)) {
    return ((Math.floor(rock.variant) % 3) + 3) % 3;
  }
  const tone = Number.isFinite(rock.tone) ? clamp(rock.tone, 0, 0.999) : 0;
  return Math.min(2, Math.floor(tone * 3));
}

/**
 * 纯函数：岩石顶部积雪覆盖率（0.25–1，专家意见 #3：积雪覆盖岩石与裸露岩石并存）。
 * tone 越高雪覆盖越厚，不同岩石变体基准覆盖率不同；非有限 tone 按 0.5 处理。
 */
export function rockSnowCoverage(rock: { variant?: number; tone: number }): number {
  const tone = clamp(Number.isFinite(rock.tone) ? rock.tone : 0.5, 0, 1);
  const variant = rockVariantIndex(rock);
  const base = 0.35 + tone * 0.65;
  const factor = variant === 1 ? 1 : variant === 2 ? 0.8 : 0.9;
  return clamp(base * factor, 0.25, 1);
}

/** 近景树判定距离（米，距雪道边缘）；超过该距离使用低细节轮廓（专家意见 #3）。 */
export const NEAR_TREE_DISTANCE = 14;

/** 纯函数：树到雪道边缘的距离（米）；雪道内为负值。 */
export function treeCorridorDistance(tree: { x: number; z: number }): number {
  const x = Number.isFinite(tree.x) ? tree.x : 0;
  const z = Number.isFinite(tree.z) ? tree.z : 0;
  return Math.abs(x) - corridorHalfWidth(z);
}

export interface TreeLod {
  specs: readonly TreeTierSpec[];
  detailed: boolean;
}

/**
 * 纯函数：树木远近 LOD（专家意见 #3）。
 * 近景且开启 sceneryDetail 时保留全部分层树冠；中远景或低画质合并为单层轮廓，
 * 共用原树冠底/顶/最大半径包络，保证碰撞包络与远景高度一致。
 */
export function treeLodSpecs(
  tiers: readonly TreeTierSpec[],
  distanceFromCorridor: number,
  sceneryDetail: boolean,
): TreeLod {
  if (tiers.length === 0) return { specs: [], detailed: false };
  const distance = Number.isFinite(distanceFromCorridor) ? distanceFromCorridor : NEAR_TREE_DISTANCE + 1;
  if (sceneryDetail && distance <= NEAR_TREE_DISTANCE) {
    return { specs: tiers, detailed: true };
  }
  let base = Number.POSITIVE_INFINITY;
  let top = Number.NEGATIVE_INFINITY;
  let radius = 0;
  let snow = 0;
  for (const tier of tiers) {
    base = Math.min(base, tier.base);
    top = Math.max(top, tier.base + tier.height);
    radius = Math.max(radius, tier.radius);
    snow += tier.snow;
  }
  return {
    specs: [{ radius, height: Math.max(0.1, top - base), base, snow: snow / tiers.length }],
    detailed: false,
  };
}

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

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

/** 屏幕右转（edge>0）时绕 z 轴正向旋转，身体顶部朝 -x（屏幕右）。 */
export function leanTarget(edge: number): number {
  return edge * 0.28;
}

export interface SkiTipSegment {
  z: number;
  y: number;
  rx: number;
  length: number;
  radiusScale: number;
}

/** 纯函数：雪板四段弧形上翘板头布局（专家意见 #4：有弧度的板头，而非简单长方形）。 */
export function skiTipLayout(): readonly SkiTipSegment[] {
  return [
    { z: 0.9, y: 0.082, rx: -0.16, length: 0.26, radiusScale: 1 },
    { z: 1.04, y: 0.14, rx: -0.46, length: 0.25, radiusScale: 0.94 },
    { z: 1.14, y: 0.25, rx: -0.78, length: 0.22, radiusScale: 0.86 },
    { z: 1.21, y: 0.39, rx: -1.1, length: 0.18, radiusScale: 0.78 },
  ];
}

export interface SkiBindingSpec {
  toeZ: number;
  heelZ: number;
  plateY: number;
  leverY: number;
}

export interface SkiBoardSegment {
  z: number;
  y: number;
  width: number;
  length: number;
  rx: number;
}

/**
 * 纯函数：雪板板身分段布局（专家意见2 五-3「加强雪板几何」）。
 * 板腰收窄形成侧切、板头/板尾更宽，板尾略上翘；各段首尾相接，从板尾排到板头过渡段。
 */
export function skiBoardLayout(): readonly SkiBoardSegment[] {
  return [
    { z: -0.93, y: 0.064, width: 0.25, length: 0.2, rx: 0.08 },
    { z: -0.64, y: 0.05, width: 0.255, length: 0.38, rx: 0 },
    { z: -0.2, y: 0.05, width: 0.225, length: 0.5, rx: 0 },
    { z: 0.26, y: 0.05, width: 0.25, length: 0.42, rx: 0 },
    { z: 0.62, y: 0.05, width: 0.262, length: 0.3, rx: 0 },
  ];
}

/** 纯函数：雪板前后固定器/释放杆锚点（专家意见 #4：固定器细节）。 */
export function skiBindingSpec(): SkiBindingSpec {
  return { toeZ: 0.22, heelZ: -0.26, plateY: 0.12, leverY: 0.185 };
}

// —— 滑雪者造型几何 ——
// 借鉴参考项目 pinecrest-plow 的做法：平滑着色 + 旋转体/倒角挤出塑造连续轮廓，
// 配合 PBR 粗糙度/金属度/清漆对比与分层小件；不再用平面着色（flatShading）的圆柱/方块拼接。

/** 雪板平滑放样沿用原板身/板头布局覆盖的长度区间。 */
export const SKI_TAIL_Z = -1.03;
export const SKI_TIP_Z = 1.3;
const SKI_TIP_LIFT_START = 0.86;
const SKI_TAIL_LIFT_START = -0.93;
const SKI_TIP_LIFT = 0.42;
const SKI_TAIL_LIFT = 0.055;
const SKI_CENTER_Y = 0.048;

export interface SkiSection {
  halfWidth: number;
  thickness: number;
  lift: number;
}

const SKI_HALF_WIDTH_KNOTS: readonly (readonly [number, number])[] = [
  [-1.03, 0.012],
  [-1.0, 0.086],
  [-0.92, 0.103],
  [-0.78, 0.106],
  [-0.4, 0.094],
  [0.02, 0.08],
  [0.36, 0.092],
  [0.66, 0.106],
  [0.86, 0.105],
  [0.98, 0.098],
  [1.1, 0.082],
  [1.2, 0.06],
  [1.27, 0.036],
  [1.3, 0.012],
];

function smoothStep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/** 按节点分段 smoothstep 插值（一阶连续，避免折线拐角在平滑着色下显形）。 */
function smoothKnots(knots: readonly (readonly [number, number])[], x: number): number {
  if (!(x > knots[0][0])) return knots[0][1];
  for (let i = 1; i < knots.length; i++) {
    const [x1, v1] = knots[i];
    if (x <= x1) {
      const [x0, v0] = knots[i - 1];
      return v0 + (v1 - v0) * smoothStep01((x - x0) / Math.max(1e-6, x1 - x0));
    }
  }
  return knots[knots.length - 1][1];
}

/**
 * 纯函数：平滑放样雪板在 z 处的截面参数（侧切板腰、圆弧板头、连续上翘、板尾微翘）。
 * 板长仍覆盖 [-1.03, 1.30]（与 skiBoardLayout/skiTipLayout 一致），但由单一连续曲面构成。
 */
export function skiSectionAt(z: number): SkiSection {
  const zz = clamp(Number.isFinite(z) ? z : 0, SKI_TAIL_Z, SKI_TIP_Z);
  const halfWidth = smoothKnots(SKI_HALF_WIDTH_KNOTS, zz);
  const tipU = clamp((zz - SKI_TIP_LIFT_START) / (SKI_TIP_Z - SKI_TIP_LIFT_START), 0, 1);
  const tailU = clamp((SKI_TAIL_LIFT_START - zz) / (SKI_TAIL_LIFT_START - SKI_TAIL_Z), 0, 1);
  const lift = SKI_TIP_LIFT * Math.pow(tipU, 2.2) + SKI_TAIL_LIFT * tailU * tailU;
  const thickness = 0.03 - 0.012 * tipU - 0.006 * tailU;
  return { halfWidth, thickness, lift };
}

type SkiRingKind = "base" | "edge" | "top" | "accent";

/**
 * 雪板截面环（归一化 x/y）：圆角侧壁 + 顶面板 + 底部滑行面；
 * 顶面在 |nx|∈[0.195,0.355] 处用相邻重复点界定出两条清晰撞色条。
 */
const SKI_RING: readonly (readonly [number, number, SkiRingKind])[] = [
  [-1.0, -0.28, "edge"],
  [-1.0, 0.22, "edge"],
  [-0.93, 0.6, "edge"],
  [-0.84, 0.84, "top"],
  [-0.4, 0.94, "top"],
  [-0.365, 0.95, "top"],
  [-0.355, 0.95, "accent"],
  [-0.195, 0.98, "accent"],
  [-0.185, 0.98, "top"],
  [0.185, 0.98, "top"],
  [0.195, 0.98, "accent"],
  [0.355, 0.95, "accent"],
  [0.365, 0.95, "top"],
  [0.84, 0.84, "top"],
  [0.93, 0.6, "edge"],
  [1.0, 0.22, "edge"],
  [1.0, -0.28, "edge"],
  [0.84, -0.78, "base"],
  [0.3, -0.92, "base"],
  [-0.3, -0.92, "base"],
  [-0.84, -0.78, "base"],
];

/** 平滑放样雪板：单一连续曲面（圆角板刃、侧切、上翘板头、双条雪板涂装），顶点色 + 平滑法线。 */
export function createSkiGeometry(): THREE.BufferGeometry {
  const stationCount = 34;
  const ringCount = SKI_RING.length;
  const vertexCount = (stationCount + 1) * ringCount;
  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const palette: Record<SkiRingKind, THREE.Color> = {
    base: new THREE.Color(STYLE.skierSki),
    edge: new THREE.Color(STYLE.skierPole),
    top: new THREE.Color(STYLE.skierSki),
    accent: new THREE.Color(STYLE.skierJacketTrim),
  };
  let p = 0;
  for (let i = 0; i <= stationCount; i++) {
    const z = SKI_TAIL_Z + ((SKI_TIP_Z - SKI_TAIL_Z) * i) / stationCount;
    const section = skiSectionAt(z);
    const centerY = SKI_CENTER_Y + section.lift;
    for (let r = 0; r < ringCount; r++) {
      const [nx, ny, kind] = SKI_RING[r];
      positions[p] = nx * section.halfWidth;
      positions[p + 1] = centerY + ny * section.thickness * 0.5;
      positions[p + 2] = z;
      const c = palette[kind];
      colors[p] = c.r;
      colors[p + 1] = c.g;
      colors[p + 2] = c.b;
      p += 3;
    }
  }
  const indices: number[] = [];
  for (let i = 0; i < stationCount; i++) {
    for (let r = 0; r < ringCount; r++) {
      const r2 = (r + 1) % ringCount;
      const a = i * ringCount + r;
      const b = i * ringCount + r2;
      const c = (i + 1) * ringCount + r;
      const d = (i + 1) * ringCount + r2;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 纯函数：单侧金属板刃几何（专家意见3 五）：沿雪板侧切轮廓的窄立条，顶点位置跟随
 * skiSectionAt() 的半宽与上翘，覆盖 [-1.03, 1.30] 全长；side=±1 指定左/右侧。
 */
export function createSkiEdgeGeometry(side: number): THREE.BufferGeometry {
  const dir = side >= 0 ? 1 : -1;
  const stations = 34;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= stations; i++) {
    const z = SKI_TAIL_Z + ((SKI_TIP_Z - SKI_TAIL_Z) * i) / stations;
    const section = skiSectionAt(z);
    const x = dir * (section.halfWidth + 0.0015);
    const centerY = SKI_CENTER_Y + section.lift;
    positions.push(x, centerY + section.thickness * 0.14, z);
    positions.push(x, centerY - section.thickness * 0.3, z);
  }
  for (let i = 0; i < stations; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    if (dir > 0) indices.push(a, c, b, b, c, d);
    else indices.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** 织物纹理尺寸与沿 UV 的重复次数（专家意见3 五：极细微织物法线/粗糙度）。 */
export const FABRIC_WEAVE_SIZE = 64;
export const FABRIC_WEAVE_THREADS = 4;
export const FABRIC_WEAVE_REPEAT = 5;

/**
 * 纯函数：程序化织物交织高度（0–1，周期 size 可无缝平铺，专家意见3 五）。
 * 经/纬两组正弦交织 + 细微纱线颗粒，避免服装只有纯色塑料感。
 */
export function fabricWeaveHeight(x: number, y: number, size: number = FABRIC_WEAVE_SIZE): number {
  const n = Math.max(2, Math.floor(Number.isFinite(size) ? size : FABRIC_WEAVE_SIZE));
  const wrap = (value: number): number => {
    if (!Number.isFinite(value)) return 0;
    return ((Math.floor(value) % n) + n) % n;
  };
  const ix = wrap(x);
  const iy = wrap(y);
  const u = (ix / n) * Math.PI * 2 * FABRIC_WEAVE_THREADS;
  const v = (iy / n) * Math.PI * 2 * FABRIC_WEAVE_THREADS;
  const weave = 0.5 + 0.3 * Math.sin(u) * Math.sin(v) + 0.12 * Math.sin((u + v) * 2);
  const grain = (hash2D(ix, iy) - 0.5) * 0.12;
  return clamp(weave + grain, 0, 1);
}

/** 纯函数：织物高度场（周期 size²）。 */
export function createFabricWeaveHeightField(size: number = FABRIC_WEAVE_SIZE): Float32Array {
  const n = Math.max(2, Math.floor(Number.isFinite(size) ? size : FABRIC_WEAVE_SIZE));
  const field = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) field[y * n + x] = fabricWeaveHeight(x, y, n);
  }
  return field;
}

/** 纯函数：织物法线贴图字节（切线空间，强度很弱以免近景出现夸大的凹凸）。 */
export function fabricWeaveNormalBytes(size: number = FABRIC_WEAVE_SIZE): Uint8Array {
  const n = Math.max(2, Math.floor(Number.isFinite(size) ? size : FABRIC_WEAVE_SIZE));
  const field = createFabricWeaveHeightField(n);
  const data = new Uint8Array(n * n * 4);
  const strength = 1.6;
  const at = (x: number, y: number): number => field[((y + n) % n) * n + ((x + n) % n)];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * n + x) * 4;
      data[i] = Math.round((-dx / len * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((dy / len * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((1 / len * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  return data;
}

/** 纯函数：织物粗糙度字节（G 通道 0.82–0.99，纱线交叠处略光滑）。 */
export function fabricWeaveRoughnessBytes(size: number = FABRIC_WEAVE_SIZE): Uint8Array {
  const n = Math.max(2, Math.floor(Number.isFinite(size) ? size : FABRIC_WEAVE_SIZE));
  const field = createFabricWeaveHeightField(n);
  const data = new Uint8Array(n * n * 4);
  for (let i = 0; i < field.length; i++) {
    const value = Math.round(clamp(0.82 + 0.14 * field[i], 0.78, 0.99) * 255);
    data[i * 4] = value;
    data[i * 4 + 1] = value;
    data[i * 4 + 2] = value;
    data[i * 4 + 3] = 255;
  }
  return data;
}

/** 纯函数：织物法线/粗糙度贴图（RepeatWrapping + mipmap + 各向异性）。 */
export function createFabricWeaveTextures(
  maxAnisotropy = 2,
): { normal: THREE.DataTexture; roughness: THREE.DataTexture } {
  const size = FABRIC_WEAVE_SIZE;
  const anisotropy = Number.isFinite(maxAnisotropy) ? clamp(Math.floor(maxAnisotropy), 1, 4) : 1;
  const make = (bytes: Uint8Array): THREE.DataTexture => {
    const texture = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(FABRIC_WEAVE_REPEAT, FABRIC_WEAVE_REPEAT);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = anisotropy;
    texture.needsUpdate = true;
    return texture;
  };
  return {
    normal: make(fabricWeaveNormalBytes(size)),
    roughness: make(fabricWeaveRoughnessBytes(size)),
  };
}

/**
 * 平滑锥形肢体（旋转体：两端半球收口、中段微鼓），用于衣袖/裤腿/袖口。
 * 几何自 y=0（上端关节）向下延伸至 y=-length。
 */
export function taperedLimbGeometry(
  radiusTop: number,
  radiusBottom: number,
  length: number,
  radial = 14,
): THREE.LatheGeometry {
  const rTop = Math.max(0.001, radiusTop);
  const rBot = Math.max(0.001, radiusBottom);
  const len = Math.max(0.01, length);
  const capBottom = Math.min(rBot * 0.5, len * 0.18);
  const capTop = Math.min(rTop * 0.5, len * 0.18);
  const points: THREE.Vector2[] = [new THREE.Vector2(0, 0)];
  const capSteps = 5;
  for (let i = 1; i <= capSteps; i++) {
    const a = (i / capSteps) * (Math.PI / 2);
    points.push(new THREE.Vector2(rBot * Math.sin(a), capBottom * (1 - Math.cos(a))));
  }
  const bodyStart = capBottom;
  const bodyEnd = len - capTop;
  const midSamples = 7;
  for (let i = 1; i <= midSamples; i++) {
    const t = i / midSamples;
    const base = rBot + (rTop - rBot) * smoothStep01(t);
    const bulge = Math.sin(Math.PI * t) * Math.min(rBot, rTop) * 0.06;
    points.push(new THREE.Vector2(base + bulge, bodyStart + (bodyEnd - bodyStart) * t));
  }
  for (let i = 1; i <= capSteps; i++) {
    const a = (i / capSteps) * (Math.PI / 2);
    points.push(new THREE.Vector2(rTop * Math.cos(a), bodyEnd + capTop * Math.sin(a)));
  }
  const geo = new THREE.LatheGeometry(points, radial);
  geo.translate(0, -len, 0);
  return geo;
}

/** 合并重复顶点后重算法线：让倒角挤出的圆角过渡在平滑着色下连续，不显棱面。 */
function smoothGeometryNormals(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const merged = mergeVertices(geo, 1e-4);
  merged.computeVertexNormals();
  geo.dispose();
  return merged;
}

/** 圆角倒角面板（XY 圆角矩形沿 Z 居中挤出，合并顶点后平滑法线），用于背包/口袋/固定器/鞋扣等小件。 */
export function roundedPanelGeometry(
  width: number,
  height: number,
  depth: number,
  radius = 0.04,
  bevel = 0.02,
  curveSegments = 6,
): THREE.BufferGeometry {
  const w = Math.max(0.004, width);
  const h = Math.max(0.004, height);
  const d = Math.max(0.004, depth);
  const bv = Math.min(Math.max(0, bevel), d * 0.45, w * 0.45, h * 0.45);
  // 倒角会在轮廓外扩 bevelSize，这里先内缩芯部尺寸，保证最终包围盒等于请求的 width/height/depth。
  const shapeW = Math.max(0.002, w - bv * 2);
  const shapeH = Math.max(0.002, h - bv * 2);
  const r = Math.min(Math.max(0, radius - bv), shapeW / 2 - 0.0005, shapeH / 2 - 0.0005);
  const x = -shapeW / 2;
  const y = -shapeH / 2;
  const shape = new THREE.Shape();
  shape.moveTo(x + r, y);
  shape.lineTo(x + shapeW - r, y);
  shape.quadraticCurveTo(x + shapeW, y, x + shapeW, y + r);
  shape.lineTo(x + shapeW, y + shapeH - r);
  shape.quadraticCurveTo(x + shapeW, y + shapeH, x + shapeW - r, y + shapeH);
  shape.lineTo(x + r, y + shapeH);
  shape.quadraticCurveTo(x, y + shapeH, x, y + shapeH - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  const core = Math.max(0.002, d - bv * 2);
  const ext = new THREE.ExtrudeGeometry(shape, {
    depth: core,
    bevelEnabled: bv > 0,
    bevelThickness: bv,
    bevelSize: bv,
    bevelSegments: 4,
    curveSegments,
  });
  ext.translate(0, 0, -core / 2);
  return smoothGeometryNormals(ext);
}

/**
 * 雪靴：侧面轮廓（平鞋底、上翘圆鞋头、脚背弧线、高帮鞋舌）倒角挤出的平滑壳体。
 * 坐标：z 前后（鞋头 +z）、y 自鞋底向上、x 居中；放在雪板上时再加鞋底高度。
 */
export function createBootGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.2, 0);
  shape.lineTo(0.13, 0);
  shape.quadraticCurveTo(0.212, 0.006, 0.22, 0.072);
  shape.quadraticCurveTo(0.222, 0.122, 0.16, 0.152);
  shape.quadraticCurveTo(0.085, 0.178, 0.05, 0.24);
  shape.quadraticCurveTo(0.024, 0.31, 0.036, 0.415);
  shape.lineTo(-0.135, 0.415);
  shape.quadraticCurveTo(-0.175, 0.33, -0.166, 0.22);
  shape.quadraticCurveTo(-0.158, 0.12, -0.2, 0.06);
  shape.closePath();
  const bevel = 0.02;
  const width = 0.17;
  const core = Math.max(0.01, width - bevel * 2);
  const ext = new THREE.ExtrudeGeometry(shape, {
    depth: core,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 4,
    curveSegments: 8,
  });
  ext.rotateY(-Math.PI / 2);
  ext.computeBoundingBox();
  const box = ext.boundingBox;
  if (box) ext.translate(-(box.min.x + box.max.x) / 2, 0, 0);
  return smoothGeometryNormals(ext);
}

const TORSO_RADIUS_KNOTS: readonly (readonly [number, number])[] = [
  [-0.47, 0.255],
  [-0.43, 0.292],
  [-0.34, 0.316],
  [-0.2, 0.334],
  [-0.04, 0.354],
  [0.12, 0.373],
  [0.24, 0.374],
  [0.34, 0.345],
  [0.41, 0.275],
  [0.455, 0.19],
  [0.475, 0.14],
];
const TORSO_DEPTH_SCALE = 0.68;

/** 纯函数：上衣躯干在局部高度 y 处的横截面半径（下摆微张、胸口饱满、肩部圆收）。 */
export function torsoRadiusAt(y: number): number {
  const yy = clamp(Number.isFinite(y) ? y : 0, -0.47, 0.475);
  return smoothKnots(TORSO_RADIUS_KNOTS, yy);
}

/** 上衣躯干：平滑旋转体（椭圆截面，z 向压扁 0.68）。 */
export function createTorsoGeometry(): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [new THREE.Vector2(0, -0.47)];
  const samples = 20;
  for (let i = 0; i <= samples; i++) {
    const y = -0.47 + (0.945 * i) / samples;
    points.push(new THREE.Vector2(torsoRadiusAt(y), y));
  }
  points.push(new THREE.Vector2(0, 0.475));
  const geo = new THREE.LatheGeometry(points, 22);
  geo.scale(1, 1, TORSO_DEPTH_SCALE);
  return geo;
}

/** 贴合躯干曲面的环形色带（胸条/下摆）。
 * 带子比躯干半径外扩 offset，上下唇边回收到躯干内部形成可见厚度。 */
function createTorsoBandGeometry(y0: number, y1: number, offset = 0.008): THREE.LatheGeometry {
  const points: THREE.Vector2[] = [];
  const samples = 6;
  points.push(new THREE.Vector2(torsoRadiusAt(y0) - 0.004, y0));
  points.push(new THREE.Vector2(torsoRadiusAt(y0) + offset, y0 + 0.006));
  for (let i = 1; i < samples; i++) {
    const y = y0 + ((y1 - y0) * i) / samples;
    points.push(new THREE.Vector2(torsoRadiusAt(y) + offset, y));
  }
  points.push(new THREE.Vector2(torsoRadiusAt(y1) + offset, y1 - 0.006));
  points.push(new THREE.Vector2(torsoRadiusAt(y1) - 0.004, y1));
  const geo = new THREE.LatheGeometry(points, 22);
  geo.scale(1, 1, TORSO_DEPTH_SCALE);
  return geo;
}

export interface SkierMaterialSpec {
  token: string;
  roughness: number;
  metalness: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  sheen?: boolean;
  vertexColors?: boolean;
}

/**
 * 骑手材质规格：借鉴参考游戏的 PBR 对比手法——
 * 织物哑光（上衣/裤子粗糙度 0.6–0.8 + 绒面 sheen）、头盔清漆亮面、镜片低粗糙高金属/清漆、
 * 雪杖与固定器金属质感、雪板清漆板面 + 顶点色涂装。
 */
export const SKIER_MATERIAL_SPECS = {
  ski: {
    token: STYLE.skierSki,
    roughness: 0.24,
    metalness: 0.2,
    clearcoat: 0.6,
    clearcoatRoughness: 0.16,
    vertexColors: true,
  },
  jacket: { token: STYLE.skierJacket, roughness: 0.62, metalness: 0.02, sheen: true },
  trim: { token: STYLE.skierJacketTrim, roughness: 0.68, metalness: 0.02, sheen: true },
  zip: { token: STYLE.skierJacketZip, roughness: 0.32, metalness: 0.65 },
  pants: { token: STYLE.skierPants, roughness: 0.78, metalness: 0.02, sheen: true },
  kneePad: { token: STYLE.skierKneePad, roughness: 0.55, metalness: 0.08 },
  helmet: {
    token: STYLE.skierHelmet,
    roughness: 0.28,
    metalness: 0.06,
    clearcoat: 0.85,
    clearcoatRoughness: 0.1,
  },
  goggleFrame: { token: STYLE.skierGoggle, roughness: 0.5, metalness: 0.1 },
  goggleLens: {
    token: STYLE.skierGoggleLens,
    roughness: 0.05,
    metalness: 0.45,
    clearcoat: 1,
    clearcoatRoughness: 0.03,
  },
  pole: { token: STYLE.skierPole, roughness: 0.28, metalness: 0.8 },
  grip: { token: STYLE.skierPoleGrip, roughness: 0.78, metalness: 0.02 },
  glove: { token: STYLE.skierGlove, roughness: 0.62, metalness: 0.02 },
  boot: {
    token: STYLE.skierBoot,
    roughness: 0.4,
    metalness: 0.05,
    clearcoat: 0.35,
    clearcoatRoughness: 0.3,
  },
  backpack: { token: STYLE.skierBackpack, roughness: 0.72, metalness: 0.02, sheen: true },
  hardware: { token: STYLE.skierSkiTip, roughness: 0.32, metalness: 0.7 },
} as const satisfies Record<string, SkierMaterialSpec>;

function makeSkierMaterial(spec: SkierMaterialSpec): THREE.MeshStandardMaterial {
  const color = new THREE.Color(spec.token);
  const common = {
    color,
    roughness: spec.roughness,
    metalness: spec.metalness,
    vertexColors: spec.vertexColors === true,
  };
  if (spec.clearcoat === undefined && spec.sheen !== true) {
    return new THREE.MeshStandardMaterial(common);
  }
  return new THREE.MeshPhysicalMaterial({
    ...common,
    clearcoat: spec.clearcoat ?? 0,
    clearcoatRoughness: spec.clearcoatRoughness ?? 0.2,
    sheen: spec.sheen ? 0.5 : 0,
    sheenRoughness: 0.55,
    sheenColor: color.clone().lerp(new THREE.Color(0xffffff), 0.55),
  });
}

/**
 * 参考 pinecrest-plow 的程序化 Canvas 接触阴影：径向渐变 white→transparent，
 * 用 map 的 alpha 做柔边衰减，取代硬边圆片贴片。
 */
export function createSoftRadialTexture(size = 128): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.03, size / 2, size / 2, size * 0.5);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.42, "rgba(255,255,255,0.86)");
  grad.addColorStop(0.78, "rgba(255,255,255,0.34)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

/**
 * 滑痕印章贴图：带状柔边（宽度方向 15% 羽化、长度方向仅两端收口，中段满幅）。
 * 配合 TRAIL_LENGTH(1.9) ≥ 2.5×TRAIL_SPACING(0.75)，相邻实例充分重叠成连续雪槽，
 * 不会出现椭圆印章首尾相接的"鱼鳞/方块"节奏。
 */
export function createTrailStampTexture(size = 64): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const image = ctx.createImageData(size, size);
  const edgeFeather = 0.16;
  const capFeather = 0.1;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const cap = smoothStep01(Math.min(v, 1 - v) / capFeather);
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const side = smoothStep01(Math.min(u, 1 - u) / edgeFeather);
      const idx = (y * size + x) * 4;
      image.data[idx] = 255;
      image.data[idx + 1] = 255;
      image.data[idx + 2] = 255;
      image.data[idx + 3] = Math.round(255 * side * cap);
    }
  }
  ctx.putImageData(image, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

/**
 * 程序化终点横幅棋盘格贴图（红白格，参考旗门/终点设施）：不引入外部图片，
 * 贴到终点门横幅与顶部小旗；无 document 环境（node 单测）返回 null，材质回退纯色。
 */
export function createFinishBannerTexture(
  cols = FINISH_BANNER_CHECKERS_X,
  rows = FINISH_BANNER_CHECKERS_Y,
  cell = 16,
): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const c = Number.isFinite(cols) && cols >= 1 ? Math.floor(cols) : FINISH_BANNER_CHECKERS_X;
  const r = Number.isFinite(rows) && rows >= 1 ? Math.floor(rows) : FINISH_BANNER_CHECKERS_Y;
  const cellSize = Number.isFinite(cell) && cell >= 2 ? Math.floor(cell) : 16;
  const canvas = document.createElement("canvas");
  canvas.width = c * cellSize;
  canvas.height = r * cellSize;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  for (let row = 0; row < r; row++) {
    for (let col = 0; col < c; col++) {
      ctx.fillStyle = finishBannerCheck((col + 0.5) / c, (row + 0.5) / r, c, r)
        ? STYLE.markerRed
        : STYLE.markerFlag;
      ctx.fillRect(col * cellSize, row * cellSize, cellSize, cellSize);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = FINISH_BANNER_ANISOTROPY;
  return tex;
}

/**
 * 程序化安全网菱形网面贴图（参考雪公园安全网）：透明底 + 橙红细网线，
 * 材质通过 alphaTest 透空菱形格，避免整块半透明色板。无 document 环境返回 null（回退纯色半透明网面）。
 */
export function createSafetyNetTexture(size = 64): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const n = Number.isFinite(size) && size >= 8 ? Math.floor(size) : 64;
  const canvas = document.createElement("canvas");
  canvas.width = n;
  canvas.height = n;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const rgb = parseHexColor(STYLE.markerRed) ?? [255, 107, 74];
  const image = ctx.createImageData(n, n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const thread = rampNetThreadAt((x + 0.5) / n, (y + 0.5) / n);
      const idx = (y * n + x) * 4;
      image.data[idx] = rgb[0];
      image.data[idx + 1] = rgb[1];
      image.data[idx + 2] = rgb[2];
      image.data[idx + 3] = thread ? 255 : 0;
    }
  }
  ctx.putImageData(image, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  return tex;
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

/**
 * 纯函数：根据滑行状态与落地压缩强度给出骑手各关节目标角（P0-2 + P2-1）。
 * landingCompression∈[0,1]：1 为刚落地最大压缩，额外加深膝盖弯曲/躯干前倾/雪杖前摆；
 * 腾空时双腿收起；转弯时雪杖随时间与压刃自然前后摆动。
 */
export function poseTargets(state: PoseInput, time: number, landingCompression = 0): PoseTargets {
  const edge = clamp(Number.isFinite(state.edge) ? state.edge : 0, -1, 1);
  const weight = clamp(Number.isFinite(state.weight) ? state.weight : 0, -1, 1);
  const grounded = state.grounded === true;
  const landing = clamp(Number.isFinite(landingCompression) ? landingCompression : 0, 0, 1);
  const forwardWeight = Math.max(0, weight);
  const lean = leanTarget(edge) * 1.5;
  const pitch = grounded ? 0.06 + 0.10 * forwardWeight : -0.15;
  const scaleY = grounded ? 1 - forwardWeight * 0.10 - Math.abs(edge) * 0.04 : 1.03;
  const skiRoll = edge * 0.42;
  const torsoPitch = (grounded ? 0.15 + 0.25 * forwardWeight : -0.25) + landing * 0.12;
  const upperLean = -edge * 0.15;
  const headPitch = grounded ? -torsoPitch * 0.4 : 0.1;
  const bob = Math.sin(time * 5.5) * 0.06 * Math.abs(edge);
  const poleSwing = Math.sin(time * 2.6) * (0.04 + 0.1 * Math.abs(edge));
  const armL = (grounded ? 0.35 : 0.85) - edge * 0.25 + bob + poleSwing - landing * 0.2;
  const armR = (grounded ? 0.35 : 0.85) + edge * 0.25 - bob - poleSwing - landing * 0.2;
  const forearmL = -0.75 + edge * 0.15 - landing * 0.18;
  const forearmR = -0.75 - edge * 0.15 - landing * 0.18;
  const airTuck = grounded ? 0 : 0.62;
  const legL = (grounded ? 0.3 * forwardWeight + 0.08 * Math.abs(edge) : airTuck) + landing * 0.38;
  const legR = (grounded ? 0.3 * forwardWeight - 0.08 * Math.abs(edge) : airTuck) + landing * 0.38;
  return { lean, pitch, scaleY, skiRoll, torsoPitch, upperLean, headPitch, armL, armR, forearmL, forearmR, legL, legR };
}

export interface RiderSecondaryMotion {
  /** 背包绕躯干枢轴的侧倾跟随（rad，与压刃方向相反形成轻微滞后）。 */
  packRoll: number;
  /** 背包前后跟随（腾空抬起、落地前压）。 */
  packPitch: number;
  /** 雪服躯干轻微扭转（rad）。 */
  jacketRoll: number;
}

/**
 * 纯函数：压刃时雪服与背包的轻微姿态跟随（专家意见3 五-5）。
 * 幅度很小（背包 ≤0.16 rad、雪服 ≤0.06 rad），只增加重量感与次级运动，不破坏滑行姿态。
 */
export function riderSecondaryMotion(edge: number, grounded: boolean, landingCompression = 0): RiderSecondaryMotion {
  const e = clamp(Number.isFinite(edge) ? edge : 0, -1, 1);
  const landing = clamp(Number.isFinite(landingCompression) ? landingCompression : 0, 0, 1);
  return {
    packRoll: e === 0 ? 0 : -e * 0.16,
    packPitch: (grounded ? (e === 0 ? 0 : -Math.abs(e) * 0.05) : 0.1) + landing * 0.08,
    jacketRoll: e === 0 ? 0 : -e * 0.06,
  };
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

/** 纯函数：植杖手侧。右转收刃（edge 正→非正）植左杖(-1)，左转收刃（负→非负）植右杖(+1)，交替自然。 */
export function polePlantSide(prevEdge: number, edge: number): 1 | -1 {
  const prev = Number.isFinite(prevEdge) ? prevEdge : 0;
  const current = Number.isFinite(edge) ? edge : 0;
  if (prev > 0.05 && current <= 0.05) return -1;
  if (prev < -0.05 && current >= -0.05) return 1;
  return prev >= 0 ? -1 : 1;
}

/** 纯函数：雪痕宽度（m），全压刃约 0.24 m（P1-1）。 */
export function trailWidthForEdge(edge: number): number {
  return 0.1 + 0.14 * Math.abs(clamp(edge, -1, 1));
}

/** 纯函数：雪痕可见强度（0.55–1），直滑较淡、压刃转弯更清晰（专家意见 #5：转弯时尤其明显）。 */
export function trailVisibilityForEdge(edge: number): number {
  const e = Math.abs(clamp(Number.isFinite(edge) ? edge : 0, -1, 1));
  return 0.55 + 0.45 * e;
}

export interface TrailSample {
  x: number;
  z: number;
  heading: number;
  edge: number;
}

export interface TrailStepInput {
  /** 上一帧位姿；null 表示尚无锚点（首次接地/未接地/瞬移重置后）。 */
  last: TrailSample | null;
  current: TrailSample;
  /** 距上一个采样点已累计的滑行距离（米）。 */
  carry: number;
  spacing?: number;
  maxStep?: number;
}

export interface TrailStepResult {
  /** 本帧应生成的滑痕采样点（沿上一帧→当前帧连线按 spacing 插值）。 */
  samples: TrailSample[];
  /** 本帧结束后的剩余累计距离（米）。 */
  carry: number;
  /** 是否重置（无锚点或位移超限），调用方应把 current 记为新锚点。 */
  reset: boolean;
}

/**
 * 纯函数：滑痕采样点（专家意见2 P1：低帧率/高速时不再重叠或断裂）。
 * 按 TRAIL_SPACING 沿“上一帧位置 → 当前帧位置”的运动向量插值，逐点给出位姿；
 * 旧实现把整帧所有采样点都放在当前帧位置，一帧跨多个间距时会重叠并留下空缺。
 */
export function trailSamplesForStep(input: TrailStepInput): TrailStepResult {
  const spacing = Number.isFinite(input.spacing) && (input.spacing as number) > 0 ? (input.spacing as number) : TRAIL_SPACING;
  const maxStep = Number.isFinite(input.maxStep) && (input.maxStep as number) > 0 ? (input.maxStep as number) : TRAIL_MAX_STEP;
  const last = input.last;
  const current = input.current;
  const carry = Number.isFinite(input.carry) && input.carry > 0 ? input.carry : 0;
  if (!last || !Number.isFinite(current.x + current.z + current.heading + current.edge)) {
    return { samples: [], carry: 0, reset: true };
  }
  const dx = current.x - last.x;
  const dz = current.z - last.z;
  const moved = Math.hypot(dx, dz);
  if (!Number.isFinite(moved) || moved > maxStep) {
    return { samples: [], carry: 0, reset: true };
  }
  if (moved <= 1e-9) {
    return { samples: [], carry, reset: false };
  }
  const total = carry + moved;
  const count = Math.floor(total / spacing);
  const samples: TrailSample[] = [];
  for (let i = 0; i < count; i++) {
    const along = spacing - carry + i * spacing;
    const t = clamp(along / moved, 0, 1);
    samples.push({
      x: last.x + dx * t,
      z: last.z + dz * t,
      heading: lerp(last.heading, current.heading, t),
      edge: lerp(last.edge, current.edge, t),
    });
  }
  return { samples, carry: Math.max(0, total - count * spacing), reset: false };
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

/** 纯函数：落地雪雾扩散粒数，滞空越久雪雾越多（4–10 粒），用于短时间雪雾效果。 */
export function landingMistCount(prevAirTime: number): number {
  const air = Math.max(0, Number.isFinite(prevAirTime) ? prevAirTime : 0);
  return Math.round(clamp(4 + air * 5, 4, 10));
}

export interface LandingEffectSpec {
  radial: number;
  mist: number;
  back: number;
  backSpeed: number;
  lateralSpread: number;
}

/**
 * 纯函数：落地雪爆参数（专家意见 #5：短时雪雾扩散 + 向后喷射）。
 * 滞空越久、落地速度越快，向后喷射的雪粉束越多、越快、扇形越宽；非有限输入安全回落。
 */
export function landingEffectSpec(prevAirTime: number, impactSpeed: number): LandingEffectSpec {
  const air = Math.max(0, Number.isFinite(prevAirTime) ? prevAirTime : 0);
  const speed = Math.max(0, Number.isFinite(impactSpeed) ? impactSpeed : 0);
  const back = Math.round(clamp(4 + air * 8 + Math.min(speed, 30) * 0.08, 4, 12));
  return {
    radial: landingSprayCount(prevAirTime),
    mist: landingMistCount(prevAirTime),
    back,
    backSpeed: 2.2 + Math.min(speed, 30) * 0.04 + Math.min(air, 1) * 0.4,
    lateralSpread: clamp(0.55 + air * 0.3 + speed * 0.005, 0.55, 1),
  };
}

/**
 * 纯函数：刻滑喷雪扇形参数。edge 决定扇形中心偏向（±1.1），r∈[0,1) 独立驱动 ±0.8 的扇面扩散；
 * 扩散符号随 edge 翻转，同一 r 下左右方向严格互为相反数（真正关于中线镜像，而非仅统计分布对称）。
 */
export function sprayFanCone(edge: number, r: number): { lateral: number; spread: number } {
  const e = clamp(Number.isFinite(edge) ? edge : 0, -1, 1);
  const t = clamp(Number.isFinite(r) ? r : 0.5, 0, 1);
  const spread = (t - 0.5) * 1.6;
  return { lateral: e * 1.1, spread: e < 0 ? -spread : spread };
}

/** 纯函数：喷雪左右板尾交替序号（偶数→右 +1，奇数→左 -1），非有限值按 0 处理。 */
export function sprayTailSide(sequence: number): number {
  const n = Number.isFinite(sequence) ? Math.floor(sequence) : 0;
  return ((n % 2) + 2) % 2 === 0 ? 1 : -1;
}

/** 纯函数：板尾发射横向偏移（m）= 左右板尾交替 ±TRAIL_OFFSET + 随 edge 符号翻转的压刃偏置。 */
export function sprayTailOffset(sequence: number, edge: number): number {
  const e = clamp(Number.isFinite(edge) ? edge : 0, -1, 1);
  return sprayTailSide(sequence) * TRAIL_OFFSET + e * 0.12;
}

export interface CloudPuffSpec {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
}

/** 纯函数：远山上方 7 团低多边形薄云（专家意见 #1：少量云层/薄雾）。 */
export function cloudPuffSpecs(seed = 0x5c10d): CloudPuffSpec[] {
  const rng = mulberry32(seed);
  const puffs: CloudPuffSpec[] = [];
  for (let i = 0; i < 7; i++) {
    puffs.push({
      x: -760 + (1520 / 6) * i + (rng() - 0.5) * 120,
      y: 118 + rng() * 58,
      z: 730 + rng() * 30,
      sx: 70 + rng() * 55,
      sy: 11 + rng() * 10,
      sz: 28 + rng() * 18,
    });
  }
  return puffs;
}

/** 纯函数：贴山脊顶部的 8 条低多边形薄雾带（专家意见 #1：山顶薄雾；确定性、扁长半透明）。 */
export function ridgeMistSpecs(seed = 0x6d157): CloudPuffSpec[] {
  const rng = mulberry32(seed);
  const puffs: CloudPuffSpec[] = [];
  for (let i = 0; i < 8; i++) {
    puffs.push({
      x: -820 + (1640 / 7) * i + (rng() - 0.5) * 140,
      y: 82 + rng() * 58,
      z: 620 + rng() * 70,
      sx: 80 + rng() * 70,
      sy: 5 + rng() * 5,
      sz: 22 + rng() * 16,
    });
  }
  return puffs;
}

export interface ReplayPose {
  t: number;
  x: number;
  z: number;
  heading: number;
  edge: number;
  weight: number;
  speed: number;
  grounded: boolean;
}

/**
 * 纯函数：确定性的刻滑回放轨迹（专家意见 #5）。
 * 不依赖随机数，从 z=60 出发做连续换刃转弯，用于累积滑痕/喷雪后截取动态验收画面。
 */
export function deterministicReplayPoses(duration = 5, step = 1 / 60): ReplayPose[] {
  const dt = Number.isFinite(step) && step > 0 ? Math.min(0.05, step) : 1 / 60;
  const total = Number.isFinite(duration) && duration > 0 ? Math.min(30, duration) : 5;
  const frames = Math.floor(total / dt);
  const poses: ReplayPose[] = [];
  let x = 0;
  let z = 60;
  for (let i = 0; i <= frames; i++) {
    const t = i * dt;
    const cycle = t * 1.65;
    const heading = -0.5 * Math.cos(cycle);
    const edge = clamp(-Math.sin(cycle) * 1.1, -1, 1);
    const weight = 0.35 * Math.sin(t * 1.1);
    const speed = 15 + 4 * Math.sin(t * 0.6 + 0.5);
    poses.push({ t, x, z, heading, edge, weight, speed, grounded: true });
    x += Math.sin(heading) * speed * dt;
    z += Math.cos(heading) * speed * dt;
    const limit = corridorHalfWidth(z) * 0.75;
    if (x > limit) x = limit;
    else if (x < -limit) x = -limit;
  }
  return poses;
}

export interface RockWallSpec {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rot: number;
  tone: number;
}

export interface SnowMoundSpec {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rot: number;
}

/**
 * 纯函数：雪道两侧的裸露岩壁与小型雪堆（专家意见 #3）。
 * 固定种子确定性布置，全部位于雪道外侧，避免干扰滑行与碰撞。
 */
export function sceneryExtraSpecs(seed: number): { walls: RockWallSpec[]; mounds: SnowMoundSpec[] } {
  const rng = mulberry32(((Number.isFinite(seed) ? seed : 1) ^ 0x9e3779b9) >>> 0);
  const walls: RockWallSpec[] = [];
  const mounds: SnowMoundSpec[] = [];
  for (let i = 0; i < 12; i++) {
    const z = 70 + rng() * 780;
    const side = rng() < 0.5 ? -1 : 1;
    const hw = corridorHalfWidth(z);
    const x = side * (hw + 9 + rng() * 22);
    const radius = 2.4 + rng() * 2.6;
    walls.push({
      x,
      y: heightAt(x, z),
      z,
      sx: radius * (1 + rng() * 0.5),
      sy: radius * (1.2 + rng() * 1.3),
      sz: radius * (0.8 + rng() * 0.5),
      rot: rng() * Math.PI * 2,
      tone: rng(),
    });
  }
  for (let i = 0; i < 16; i++) {
    const z = 40 + rng() * 820;
    const side = rng() < 0.5 ? -1 : 1;
    const hw = corridorHalfWidth(z);
    const x = side * (hw + 1.8 + rng() * 18);
    const radius = 0.9 + rng() * 1.5;
    mounds.push({
      x,
      y: heightAt(x, z),
      z,
      sx: radius * (1.2 + rng() * 0.8),
      sy: 0.35 + rng() * 0.45,
      sz: radius * (0.9 + rng() * 0.5),
      rot: rng() * Math.PI * 2,
    });
  }
  return { walls, mounds };
}

/** 跳台雪面曲面参数（专家意见2 三-3）：仅渲染几何，不改跳台触发与跳跃物理。 */
export const RAMP_WIDTH = 5.4;
export const RAMP_LENGTH = 9;
export const RAMP_ROWS = 12;
export const RAMP_RIM_HEIGHT = 0.16;
export const RAMP_RIM_WIDTH = 0.5;
export const RAMP_SKIRT = 0.4;
/** 唇口高度 = kick × 该系数（kick 2.8–3.6 → 约 1.2–1.5 m）。 */
export const RAMP_LIP_SCALE = 0.42;

/** 跳台两侧安全网（参考雪公园跳台周边设施，纯渲染不参与碰撞）。 */
export const RAMP_NET_SIDE_OFFSET = 0.95;
export const RAMP_NET_SECTIONS = 3;
export const RAMP_NET_POST_HEIGHT = 1.45;
export const RAMP_NET_POST_SIZE = 0.09;
export const RAMP_NET_PANEL_HEIGHT = 1.0;
export const RAMP_NET_START_RATIO = 0.18;
export const RAMP_NET_END_PADDING = 3.4;
/** 安全网菱形网格：每张贴图单元数与线宽（占单元比例）。 */
export const RAMP_NET_GRID_CELLS = 6;
export const RAMP_NET_THREAD_WIDTH = 0.14;

/**
 * 纯函数：安全网菱形网线判断（u/v 平铺坐标，返回 true 表示网线，false 为透空）。
 * 两组 ±45° 对角线按整数周期平铺，贴图边界连续；非法输入回落默认网线参数。
 */
export function rampNetThreadAt(
  u: number,
  v: number,
  cells = RAMP_NET_GRID_CELLS,
  width = RAMP_NET_THREAD_WIDTH,
): boolean {
  const c = Number.isFinite(cells) && cells >= 1 ? Math.floor(cells) : RAMP_NET_GRID_CELLS;
  const w = Number.isFinite(width) ? clamp(width, 0.02, 0.45) : RAMP_NET_THREAD_WIDTH;
  const pu = Number.isFinite(u) ? u : 0;
  const pv = Number.isFinite(v) ? v : 0;
  const wrap = (value: number): number => {
    const frac = value % 1;
    return frac < 0 ? frac + 1 : frac;
  };
  const a = wrap((pu + pv) * c);
  const b = wrap((pu - pv) * c);
  return a < w || a > 1 - w || b < w || b > 1 - w;
}

export interface RampNetMember {
  side: -1 | 1;
  /** 相对跳台中心的本地 x/z（m）；width 对网面为沿 z 的跨度，height 为高度。 */
  x: number;
  z: number;
  width: number;
  height: number;
}

export interface RampSafetyNetLayout {
  posts: RampNetMember[];
  panels: RampNetMember[];
}

/**
 * 纯函数：跳台两侧安全网布局（本地坐标，相对跳台中心）。
 * 覆盖跳台后半段与唇口外落地缓冲区；每侧 N+1 根立柱与 N 段网面，左右对称；
 * 非法尺寸/段数回退默认配置，非有限输入不产生 NaN。
 */
export function rampSafetyNetLayout(
  width = RAMP_WIDTH,
  length = RAMP_LENGTH,
  sections = RAMP_NET_SECTIONS,
): RampSafetyNetLayout {
  const w = Number.isFinite(width) && width > 0 ? width : RAMP_WIDTH;
  const l = Number.isFinite(length) && length > 0 ? length : RAMP_LENGTH;
  const n = Number.isFinite(sections) && sections >= 1 ? Math.floor(sections) : RAMP_NET_SECTIONS;
  const start = -l * RAMP_NET_START_RATIO;
  const end = l * 0.5 + RAMP_NET_END_PADDING;
  const span = end - start;
  const posts: RampNetMember[] = [];
  const panels: RampNetMember[] = [];
  for (const side of [-1, 1] as const) {
    const x = side * (w / 2 + RAMP_NET_SIDE_OFFSET);
    for (let i = 0; i <= n; i++) {
      posts.push({
        side,
        x,
        z: start + (span * i) / n,
        width: RAMP_NET_POST_SIZE,
        height: RAMP_NET_POST_HEIGHT,
      });
      if (i < n) {
        panels.push({
          side,
          x,
          z: start + (span * (i + 0.5)) / n,
          width: span / n,
          height: RAMP_NET_PANEL_HEIGHT,
        });
      }
    }
  }
  return { posts, panels };
}

/**
 * 纯函数：跳台顶面高度（米，相对地面），t∈[0,1] 沿滑行方向（0=起点，1=起跳唇口）。
 * 专家意见2 三-3：前段平缓雪面过渡、中段弧形抬升、尾段自然上翘；
 * 0.15u² + 0.85u⁴ 单调递增，起点斜率为 0、唇口斜率最大，非有限输入安全回落。
 */
export function rampProfileHeight(t: number, kick = 3): number {
  const u = clamp(Number.isFinite(t) ? t : 0, 0, 1);
  const lip = clamp(Number.isFinite(kick) ? kick : 3, 0, 6) * RAMP_LIP_SCALE;
  return lip * (0.15 * u * u + 0.85 * u * u * u * u);
}

export interface RampSurfaceSpec {
  width: number;
  length: number;
  kick: number;
  rows: number;
  rimHeight: number;
  rimWidth: number;
  skirt: number;
}

export interface RampSurfaceData {
  positions: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array;
  /** 每行顶面高度（米，相对地面），供校验与测试。 */
  heights: number[];
}

/**
 * 纯函数：程序化跳台雪面网格（专家意见2 三-3）。
 * 顶面沿滑行方向（+z）按 rampProfileHeight 抬升，两侧为积雪切面（落到地面以下 skirt），
 * 两侧边缘各有一道略高的雪脊轮廓；UV 沿用地形映射以便复用雪地法线/粗糙度贴图。
 * 每行 8 个顶点：0–3 顶面（左外/左内/右内/右外），4–7 对应底部。
 */
export function rampSurfaceData(
  origin: { x: number; z: number },
  groundAt: (x: number, z: number) => number,
  spec: RampSurfaceSpec,
): RampSurfaceData {
  const rows = Math.max(2, Math.floor(spec.rows));
  const width = Math.max(0.5, spec.width);
  const length = Math.max(0.5, spec.length);
  const rimWidth = Math.min(spec.rimWidth, width / 4);
  const vertexCount = (rows + 1) * 8;
  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const heights: number[] = [];
  const topColor = parseHexColor(STYLE.terrainSnowLight) ?? [238, 246, 252];
  const cutColor = parseHexColor(STYLE.terrainSnowShade) ?? [185, 213, 233];
  const columns = [-width / 2, -width / 2 + rimWidth, width / 2 - rimWidth, width / 2];
  for (let i = 0; i <= rows; i++) {
    const u = i / rows;
    const z = origin.z - length / 2 + u * length;
    const profile = rampProfileHeight(u, spec.kick);
    heights.push(profile);
    for (let c = 0; c < 4; c++) {
      const x = origin.x + columns[c];
      const ground = groundAt(x, z);
      const isOuter = c === 0 || c === 3;
      const topIndex = i * 8 + c;
      positions[topIndex * 3] = x;
      positions[topIndex * 3 + 1] = ground + profile + (isOuter ? spec.rimHeight : 0);
      positions[topIndex * 3 + 2] = z;
      colors[topIndex * 3] = topColor[0] / 255;
      colors[topIndex * 3 + 1] = topColor[1] / 255;
      colors[topIndex * 3 + 2] = topColor[2] / 255;
      uvs[topIndex * 2] = (x - TERRAIN_MIN_X) / (TERRAIN_MAX_X - TERRAIN_MIN_X);
      uvs[topIndex * 2 + 1] = (z - TERRAIN_MIN_Z) / (TERRAIN_MAX_Z - TERRAIN_MIN_Z);
      const bottomIndex = i * 8 + 4 + c;
      positions[bottomIndex * 3] = x;
      positions[bottomIndex * 3 + 1] = ground - spec.skirt;
      positions[bottomIndex * 3 + 2] = z;
      colors[bottomIndex * 3] = cutColor[0] / 255;
      colors[bottomIndex * 3 + 1] = cutColor[1] / 255;
      colors[bottomIndex * 3 + 2] = cutColor[2] / 255;
      uvs[bottomIndex * 2] = (x - TERRAIN_MIN_X) / (TERRAIN_MAX_X - TERRAIN_MIN_X);
      uvs[bottomIndex * 2 + 1] = (z - TERRAIN_MIN_Z) / (TERRAIN_MAX_Z - TERRAIN_MIN_Z);
    }
  }
  const indices: number[] = [];
  for (let i = 0; i < rows; i++) {
    const row = i * 8;
    const next = (i + 1) * 8;
    for (let c = 0; c < 3; c++) {
      indices.push(row + c, next + c, row + c + 1, row + c + 1, next + c, next + c + 1);
    }
    // 左侧与右侧积雪切面
    indices.push(row + 0, row + 4, next + 0, row + 4, next + 4, next + 0);
    indices.push(row + 3, next + 3, row + 7, row + 7, next + 3, next + 7);
  }
  // 起点与唇口端面
  for (const row of [0, rows * 8]) {
    for (let c = 0; c < 3; c++) {
      indices.push(row + c, row + 4 + c, row + c + 1, row + c + 1, row + 4 + c, row + 5 + c);
    }
  }
  return { positions, colors, uvs, indices: new Uint16Array(indices), heights };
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

/** 纯函数：落地膝盖缓冲强度 [0,1]，刚落地（timer≥0.25）为 1，恢复结束为 0。 */
export function landingCompressionForTimer(timer: number): number {
  if (!(timer > 0)) return 0;
  return clamp(Math.min(timer, 0.25) / 0.25, 0, 1);
}

export interface TerrainColorFactors {
  steep: number;
  ripple: number;
  /** 低频压雪带明暗（沿 x 方向缓慢起伏，0–1；高频条纹在法线贴图中）。 */
  groomed: number;
  /** 风吹雪脊（斜向脊状噪声，0–1，供中尺度雪面明暗/粗糙度使用）。 */
  sastrugi: number;
  mix: number;
}

function hash2D(ix: number, iz: number): number {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

/** 纯函数：程序化 FBM 雪面噪声（3 层 value noise，范围 [0,1]），供雪面颜色/风吹雪脊使用。 */
export function snowSurfaceFbm(x: number, z: number, octaves = 3): number {
  const count = Math.max(1, Math.min(6, Math.floor(Number.isFinite(octaves) ? octaves : 3)));
  const sx = (Number.isFinite(x) ? x : 0) * 0.045;
  const sz = (Number.isFinite(z) ? z : 0) * 0.045;
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = sx;
  let fz = sz;
  for (let i = 0; i < count; i++) {
    sum += valueNoise2D(fx, fz) * amp;
    norm += amp;
    amp *= 0.5;
    fx = fx * FBM_OCTAVE_LACUNARITY + 17.1;
    fz = fz * FBM_OCTAVE_LACUNARITY - 9.7;
  }
  return clamp(sum / norm, 0, 1);
}

/**
 * 顶点色压雪带频率（rad/m）：波长 ≈ 11.4 m ≥ 4×顶点间距（专家意见2 P1）。
 * 原 2.4 rad/m（波长 2.62 m）在 2 m 网格上接近采样极限，会产生不稳定条纹/摩尔纹；
 * 高频压雪条纹改由法线贴图（terrainGroomedHeight）承担，mipmap 负责远景衰减。
 */
export const TERRAIN_GROOMED_BAND_FREQ = 0.55;

/** 纯函数：顶点色用的低频压雪带明暗（0–1），沿 x 方向缓慢起伏。 */
export function terrainGroomedBand(x: number, z: number): number {
  const xx = Number.isFinite(x) ? x : 0;
  const zz = Number.isFinite(z) ? z : 0;
  return 0.5 + 0.5 * Math.sin(xx * TERRAIN_GROOMED_BAND_FREQ + 0.18 * Math.sin(zz * 0.09));
}

/**
 * 纯函数：雪面多频 FBM 起伏 + 低频压雪带 + 风吹雪脊明暗（P0-1 / 专家意见 #2）。
 * 专家意见2 P1（方案 A）：不再烘焙固定太阳方向的迎光/背光项——天气会改变太阳高度，
 * 顶点色里的固定方向明暗与实时方向光/阴影不一致；方向性光照交给 DirectionalLight、法线与阴影系统。
 * ny 仅用于坡度（陡峭处混入岩色），非有限输入安全回落。
 * detail（0–1）：压雪带与雪脊两项细节的权重。地形网格按 2 m 采样时取 1；
 * 侧向裙边按 15 m 列间距采样（大于压雪带波长）时按 1-t 衰减，避免裙边出现混叠条纹。
 */
export function terrainColorFactors(x: number, z: number, ny: number, detail = 1): TerrainColorFactors {
  const safeNy = Number.isFinite(ny) ? ny : 1;
  const weight = clamp(Number.isFinite(detail) ? detail : 1, 0, 1);
  const steep = clamp((1 - safeNy) * 2.6, 0, 1);
  const fbm = snowSurfaceFbm(x, z, 3);
  const wave =
    0.55 * Math.sin(x * 0.08 + z * 0.05) +
    0.3 * Math.sin(x * 0.21 - z * 0.13) +
    0.15 * Math.sin(z * 0.37 + x * 0.19);
  const ripple = clamp(0.5 + 0.42 * wave + 0.16 * (fbm - 0.5), 0, 1);
  const groomedBand = terrainGroomedBand(x, z);
  // 斜向风吹雪脊：沿 x 方向的频率高于 z 方向，形成拉长的脊状纹理；
  // 顶点色只保留低频（x 向最细晶格 ≈ 4.2 m ≥ 2×顶点间距），更细的脊线由法线贴图承担。
  const ridgeNoise = snowSurfaceFbm(x * 2.6 + 31.7, z * 1.6 - 17.2, 2);
  const sastrugiBand = clamp(1 - Math.abs(2 * ridgeNoise - 1), 0, 1);
  const groomed = groomedBand * weight;
  const sastrugi = sastrugiBand * weight;
  const mix = clamp(
    0.28 + 0.5 * ripple - 0.15 * steep + weight * (0.08 * (groomedBand - 0.5) + 0.05 * (sastrugiBand - 0.5)),
    0,
    1,
  );
  return { steep, ripple, groomed, sastrugi, mix };
}

/**
 * 纯函数：低频二维雪包噪声（0–1，专家意见3 四）。
 * 波长约 55–70 m，远超法线/粗糙度贴图 16 m 重复单元，用于打破压雪纹理的周期性重复感；
 * 只参与顶点色/着色器材质，不改变 heightAt() 物理高度。
 */
export function terrainMacroNoise(x: number, z: number): number {
  const xx = Number.isFinite(x) ? x : 0;
  const zz = Number.isFinite(z) ? z : 0;
  return clamp(snowSurfaceFbm(xx * 0.42 + 23.7, zz * 0.34 - 11.9, 2), 0, 1);
}

/**
 * 纯函数：雪道两侧积雪堆积系数（0–1，专家意见3 四）。
 * 雪道中心（|x|/halfWidth < 0.55）为 0（相对平整），靠近雪道边缘（t≈0.88–1.02）达到峰值，
 * 越过雪道向外渐弱。仅用于顶点色与着色器法线/粗糙度微扰，不改高度场，保持物理一致。
 */
export function terrainBankFactor(x: number, z: number): number {
  const xx = Math.abs(Number.isFinite(x) ? x : 0);
  const zz = Number.isFinite(z) ? z : 0;
  const hw = corridorHalfWidth(zz);
  if (!(hw > 0)) return 0;
  const t = xx / hw;
  const rise = smoothStep01(clamp((t - 0.55) / 0.33, 0, 1));
  const fall = 1 - smoothStep01(clamp((t - 1.02) / 0.43, 0, 1));
  return clamp(rise * fall, 0, 1);
}

/** 纯函数：雪道内压雪区系数（1=雪道内平整压雪，0=道外自然雪面，专家意见3 四）。 */
export function terrainRunFactor(x: number, z: number): number {
  const xx = Math.abs(Number.isFinite(x) ? x : 0);
  const zz = Number.isFinite(z) ? z : 0;
  const hw = corridorHalfWidth(zz);
  if (!(hw > 0)) return 0;
  const t = xx / hw;
  return 1 - smoothStep01(clamp((t - 0.82) / 0.23, 0, 1));
}

/** 雪面宏观法线扰动强度（世界高度梯度 → 法线）。 */
export const TERRAIN_MACRO_NORMAL_STRENGTH = 26;
/** 雪道两侧雪堆法线扰动强度。 */
export const TERRAIN_BANK_NORMAL_STRENGTH = 3.6;

/**
 * 雪面宏观着色器片段（专家意见3 四）：用世界坐标低频 2D 噪声表现
 * 大尺度雪包/风吹雪原与雪道两侧积雪堆积，并压平雪道中心的压雪纹理。
 * 与顶点色、法线/粗糙度贴图共同组成 大/中/小/动态 四层雪面；不修改物理高度场。
 */
export const TERRAIN_MACRO_SHADER_GLSL = /* glsl */ `
float terrainSnowHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float terrainSnowNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = terrainSnowHash(i);
  float b = terrainSnowHash(i + vec2(1.0, 0.0));
  float c = terrainSnowHash(i + vec2(0.0, 1.0));
  float d = terrainSnowHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float terrainSnowFbm(vec2 p) {
  return terrainSnowNoise(p) * 0.55 +
    terrainSnowNoise(p * 2.03 + vec2(17.1, -9.7)) * 0.3 +
    terrainSnowNoise(p * 4.1 + vec2(-5.3, 7.9)) * 0.15;
}
float terrainSnowMacro(vec2 xz) {
  float pillows = terrainSnowFbm(xz * 0.016 + vec2(3.7, 1.3));
  float drift = terrainSnowFbm(vec2(xz.x * 0.045 + xz.y * 0.011, xz.y * 0.021) + vec2(9.1, 4.4));
  float ripples = terrainSnowFbm(vec2(xz.x * 0.058 + xz.y * 0.017, xz.y * 0.024) + vec2(-4.3, 12.7));
  return pillows * 0.69 + drift * 0.29 + ripples * 0.02;
}
float terrainSnowHalfWidth(float z) {
  float t = clamp(z / ${FINISH_Z.toFixed(1)}, 0.0, 1.0);
  return ${CORRIDOR_TOP_HALF_WIDTH.toFixed(1)} + (${CORRIDOR_BOTTOM_HALF_WIDTH.toFixed(1)} - ${CORRIDOR_TOP_HALF_WIDTH.toFixed(1)}) * t;
}
float terrainSnowBank(float x, float z) {
  float hw = max(terrainSnowHalfWidth(z), 0.001);
  float t = abs(x) / hw;
  float rise = smoothstep(0.55, 0.88, t);
  float fall = 1.0 - smoothstep(1.02, 1.45, t);
  return clamp(rise * fall, 0.0, 1.0);
}
float terrainSnowRun(float x, float z) {
  float hw = max(terrainSnowHalfWidth(z), 0.001);
  float t = abs(x) / hw;
  return 1.0 - smoothstep(0.82, 1.05, t);
}
`;

const TERRAIN_MACRO_COLOR_GLSL = /* glsl */ `
float terrainMacroValue = terrainSnowMacro(vSnowWorld.xz);
float terrainBankValue = terrainSnowBank(vSnowWorld.x, vSnowWorld.z);
float terrainRunValue = terrainSnowRun(vSnowWorld.x, vSnowWorld.z);
float terrainIceValue = smoothstep(0.72, 0.9, terrainSnowFbm(vSnowWorld.xz * 0.032 + vec2(21.4, -8.2)));
// 大尺度雪包与两侧雪堆的明暗/冷暖变化（±8% / +12%）与细微风吹雪纹；局部冰雪区域偏冷蓝，不把整个场景刷成单色。
diffuseColor.rgb *= mix(0.92, 1.08, terrainMacroValue);
diffuseColor.rgb *= mix(1.0, 1.12, terrainBankValue);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.94, 0.98, 1.04), terrainIceValue * 0.38);
`;

const TERRAIN_MACRO_ROUGHNESS_GLSL = /* glsl */ `
// 中尺度：雪道中心压雪更平滑、道外风吹雪面更粗糙，叠加低频雪包变化与局部冰面。
roughnessFactor = clamp(
  roughnessFactor + (terrainMacroValue - 0.5) * 0.16 - terrainBankValue * 0.06 + (1.0 - terrainRunValue) * 0.05 - terrainIceValue * 0.12,
  0.5,
  1.0
);
`;

const TERRAIN_MACRO_NORMAL_GLSL = /* glsl */ `
// 雪道中心略压平压雪纹路，两侧雪堆保持更明显的起伏。
normal = normalize(mix(normal, nonPerturbedNormal, terrainRunValue * 0.3));
float terrainMacroEps = 1.4;
float terrainMacroDx =
  (terrainSnowMacro(vSnowWorld.xz + vec2(terrainMacroEps, 0.0)) - terrainSnowMacro(vSnowWorld.xz - vec2(terrainMacroEps, 0.0))) /
  (2.0 * terrainMacroEps);
float terrainMacroDz =
  (terrainSnowMacro(vSnowWorld.xz + vec2(0.0, terrainMacroEps)) - terrainSnowMacro(vSnowWorld.xz - vec2(0.0, terrainMacroEps))) /
  (2.0 * terrainMacroEps);
float terrainBankEps = 0.35;
float terrainBankDx =
  (terrainSnowBank(vSnowWorld.x + terrainBankEps, vSnowWorld.z) - terrainSnowBank(vSnowWorld.x - terrainBankEps, vSnowWorld.z)) /
  (2.0 * terrainBankEps);
float terrainBankDz =
  (terrainSnowBank(vSnowWorld.x, vSnowWorld.z + terrainBankEps) - terrainSnowBank(vSnowWorld.x, vSnowWorld.z - terrainBankEps)) /
  (2.0 * terrainBankEps);
vec3 terrainSnowGradient = vec3(
  -(terrainMacroDx * ${TERRAIN_MACRO_NORMAL_STRENGTH.toFixed(1)} + terrainBankDx * ${TERRAIN_BANK_NORMAL_STRENGTH.toFixed(1)}),
  0.0,
  -(terrainMacroDz * ${TERRAIN_MACRO_NORMAL_STRENGTH.toFixed(1)} + terrainBankDz * ${TERRAIN_BANK_NORMAL_STRENGTH.toFixed(1)})
);
normal = normalize(normal + (viewMatrix * vec4(terrainSnowGradient, 0.0)).xyz);
`;

/**
 * 把低频雪包 + 雪道两侧积雪堆积 Shader 片段注入 MeshStandardMaterial（专家意见3 四）。
 * 只影响着色（颜色/粗糙度/法线微扰），不改变顶点高度，物理 heightAt/normalAt 与渲染保持一致。
 */
export function applyTerrainSnowShader(material: THREE.MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vSnowWorld;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvSnowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vSnowWorld;\n${TERRAIN_MACRO_SHADER_GLSL}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${TERRAIN_MACRO_COLOR_GLSL}`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n${TERRAIN_MACRO_ROUGHNESS_GLSL}`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${TERRAIN_MACRO_NORMAL_GLSL}`);
  };
  material.customProgramCacheKey = () => "terrain-snow-macro-v1";
}

export function tileValueNoise(size: number, period: number, rng: () => number): Float32Array {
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

/** 纯函数：压雪机平行条纹高度（沿 x 方向周期变化，沿 y 不变）。 */
export function terrainGroomedHeight(x: number, y: number, size: number): number {
  void y;
  return 0.03 * Math.sin((x / size) * Math.PI * 2 * 40);
}

/** 压雪机行道数量（每个贴图周期 2 条行道，约 8 m 一道）。 */
export const TERRAIN_CORDUROY_LANES = 2;
/** 压雪细棱频率（沿 x 每贴图 80 条细棱，与 40 主沟槽同向、交替成双棱）。 */
export const TERRAIN_CORDUROY_RIB_FREQ = 80;
/** 压雪行道/细棱高度幅度（m，远小于主沟槽 0.03，只增加法线层次）。 */
export const TERRAIN_CORDUROY_RIB_AMPLITUDE = 0.011;
/** 细棱/接缝在主沟槽内的混合权重（和为 1，保证幅度不放大）。 */
export const TERRAIN_CORDUROY_RIB_WEIGHT = 0.62;
export const TERRAIN_CORDUROY_SEAM_WEIGHT = 0.38;
/** 细棱对粗糙度的反向调制系数（脊线略光滑，受光更亮）。 */
export const TERRAIN_CORDUROY_ROUGHNESS_FACTOR = 0.6;
const TERRAIN_CORDUROY_MAIN_FREQ = 40;
const TERRAIN_CORDUROY_LANE_PHASE = 0.6;
const TERRAIN_CORDUROY_RIB_PHASE = 0.9;
const TERRAIN_CORDUROY_SEAM_PHASE = 0.25;

/**
 * 纯函数：压雪机行道与次级细棱高度（参考压雪机梳齿纹理）。
 * 与 terrainGroomedHeight 同为沿 x 的压雪方向，但叠加两个尺度：
 * - 行道（每贴图 2 条，沿 y 变化）：道内沟槽较深、接缝处较浅，破坏压雪纹的完全均质；
 * - 细棱（每贴图 80 条）：主沟槽之间再分双棱，近景法线贴图受光时形成细密明暗。
 * 所有分量沿 x/y 均为整数周期，保证 RepeatWrapping 无缝；非有限输入安全回落。
 */
export function terrainGroomerLaneHeight(x: number, y: number, size: number): number {
  const s = Number.isFinite(size) && size > 0 ? size : 1;
  const px = Number.isFinite(x) ? x : 0;
  const py = Number.isFinite(y) ? y : 0;
  const u = px / s;
  const v = py / s;
  const laneRatio = 0.5 + 0.5 * Math.sin(v * Math.PI * 2 * TERRAIN_CORDUROY_LANES + TERRAIN_CORDUROY_LANE_PHASE);
  const rib = Math.sin(u * Math.PI * 2 * TERRAIN_CORDUROY_RIB_FREQ + TERRAIN_CORDUROY_RIB_PHASE);
  const seam = Math.sin(u * Math.PI * 2 * TERRAIN_CORDUROY_MAIN_FREQ + TERRAIN_CORDUROY_SEAM_PHASE);
  return TERRAIN_CORDUROY_RIB_AMPLITUDE * laneRatio * (TERRAIN_CORDUROY_RIB_WEIGHT * rib + TERRAIN_CORDUROY_SEAM_WEIGHT * seam);
}

/**
 * 纯函数：斜向风吹雪脊高度（相沿 2:-1 方向拉长，法线贴图产生不同方向高光）。
 * 相位沿 x、y 都取整数个周期（0.5×12=6、1×12=12），保证 RepeatWrapping 边界连续无接缝。
 */
export function terrainSastrugiHeight(x: number, y: number, size: number): number {
  return 0.016 * Math.sin(((x * 0.5 + y) / size) * Math.PI * 2 * 12);
}

/** 雪面高度场 fbm 分层（周期网格数, 振幅）：每层都按 size 周期回绕。 */
export const TERRAIN_HEIGHT_OCTAVES: readonly (readonly [number, number])[] = [
  [8, 0.5],
  [16, 0.26],
  [32, 0.15],
  [64, 0.09],
];

/**
 * 纯函数：周期细颗粒噪声（专家意见2 P0-问题二），范围 ±0.04。
 * 按 size 周期回绕的整数坐标做哈希采样，保证 H(0,y)=H(N,y)、H(x,0)=H(x,N)，
 * 重复贴图不会在边界出现规律性接缝（非有限输入安全回落）。
 */
export function terrainGrainHeight(x: number, y: number, size: number, seed: number): number {
  const n = Math.max(1, Math.floor(Number.isFinite(size) ? size : 1));
  const wrap = (value: number): number => {
    if (!Number.isFinite(value)) return 0;
    return ((Math.floor(value) % n) + n) % n;
  };
  const s = Number.isFinite(seed) ? Math.trunc(seed) : 0;
  const ix = (wrap(x) + Math.imul(s, 7919)) | 0;
  const iy = (wrap(y) + Math.imul(s, 104729)) | 0;
  return (hash2D(ix, iy) - 0.5) * 0.08;
}

/** 纯函数：固定种子 4 层 fbm + 压雪条纹 + 风吹雪脊 + 周期细颗粒高度场，范围约 [0,1]。 */
export function createTerrainHeightField(size: number, seed: number): Float32Array {
  const rng = mulberry32(seed);
  const field = new Float32Array(size * size);
  let total = 0;
  for (const [period, amp] of TERRAIN_HEIGHT_OCTAVES) {
    const noise = tileValueNoise(size, period, rng);
    for (let i = 0; i < field.length; i++) field[i] += noise[i] * amp;
    total += amp;
  }
  // 叠加层全部按 size 周期回绕：压雪机方向性条纹、斜向风吹雪脊与细颗粒噪声，
  // 供法线/粗糙度贴图产生不同方向高光，同时保证 RepeatWrapping 边界连续。
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      field[i] =
        field[i] / total +
        terrainGroomedHeight(x, y, size) +
        terrainGroomerLaneHeight(x, y, size) +
        terrainSastrugiHeight(x, y, size) +
        terrainGrainHeight(x, y, size, seed);
    }
  }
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

/** 纯函数：256² 粗糙度噪声（3 层 FBM 微颗粒 + 压雪/风吹雪脊），G 通道映射到 0.78–0.96。 */
export function terrainRoughnessBytes(size: number, seed: number): Uint8Array {
  const rng = mulberry32(seed);
  // 3 个尺度的程序化 FBM：大颗粒调子 + 中颗粒 + 细颗粒，避免粗糙度只有单一噪声频率。
  const coarse = tileValueNoise(size, 8, rng);
  const medium = tileValueNoise(size, 16, rng);
  const fine = tileValueNoise(size, 32, rng);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      // 压雪纹路处略降低粗糙度，让迎光面出现细密的雪脊高光；斜向风吹雪脊形成不同方向高光。
      // 两条纹路都取自周期函数，保证粗糙度贴图在 RepeatWrapping 边界连续。
      const corduroy = terrainGroomedHeight(x, y, size);
      const cordLane = terrainGroomerLaneHeight(x, y, size);
      const windRidge = terrainSastrugiHeight(x, y, size);
      const micro = clamp(coarse[i] * 0.45 + medium[i] * 0.35 + fine[i] * 0.2, 0, 1);
      const value = Math.round(
        clamp(0.78 + micro * 0.16 - corduroy - cordLane * TERRAIN_CORDUROY_ROUGHNESS_FACTOR + windRidge, 0.78, 0.96) * 255,
      );
      data[i * 4] = value;
      data[i * 4 + 1] = value;
      data[i * 4 + 2] = value;
      data[i * 4 + 3] = 255;
    }
  }
  return data;
}

/** 雪面贴图沿 x/z 的重复次数（覆盖 340 m × 1440 m 地形）。 */
const TERRAIN_TEXTURE_REPEAT_X = 21;
const TERRAIN_TEXTURE_REPEAT_Z = 90;
/** 雪面贴图各向异性上限（专家意见2 P0-问题一）。 */
const TERRAIN_TEXTURE_MAX_ANISOTROPY = 8;
/** 高度场 → 法线贴图的中心差分强度。 */
const TERRAIN_NORMAL_STRENGTH = 18;

export interface TerrainTextureFilter {
  magFilter: THREE.MagnificationTextureFilter;
  minFilter: THREE.MinificationTextureFilter;
  generateMipmaps: boolean;
  anisotropy: number;
}

/**
 * 纯函数：高频重复雪面贴图的过滤参数（专家意见2 P0-问题一）。
 * DataTexture 默认 NearestFilter 且不生成 mipmap，远景高频法线/粗糙度细节会闪烁、出现摩尔纹；
 * 这里统一改为线性放大 + 三线性 mipmap 缩小 + 最高 8× 各向异性（非有限/越界输入安全夹取）。
 */
export function terrainTextureFilter(maxAnisotropy: number): TerrainTextureFilter {
  const anisotropy = Number.isFinite(maxAnisotropy)
    ? clamp(Math.floor(maxAnisotropy), 1, TERRAIN_TEXTURE_MAX_ANISOTROPY)
    : 1;
  return {
    magFilter: THREE.LinearFilter,
    minFilter: THREE.LinearMipmapLinearFilter,
    generateMipmaps: true,
    anisotropy,
  };
}

function applyTerrainTextureFilter(texture: THREE.DataTexture, maxAnisotropy: number): void {
  const filter = terrainTextureFilter(maxAnisotropy);
  texture.magFilter = filter.magFilter;
  texture.minFilter = filter.minFilter;
  texture.generateMipmaps = filter.generateMipmaps;
  texture.anisotropy = filter.anisotropy;
}

/** 纯函数：雪面法线贴图（size² 高度场 → 切线空间法线，重复 21×90，线性 + mipmap + 各向异性）。 */
export function createTerrainNormalTexture(size: number, seed: number, maxAnisotropy: number): THREE.DataTexture {
  const height = createTerrainHeightField(size, seed);
  const bytes = terrainNormalBytes(height, size, TERRAIN_NORMAL_STRENGTH);
  const texture = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(TERRAIN_TEXTURE_REPEAT_X, TERRAIN_TEXTURE_REPEAT_Z);
  applyTerrainTextureFilter(texture, maxAnisotropy);
  texture.needsUpdate = true;
  return texture;
}

/** 纯函数：雪面粗糙度贴图（size² FBM 微颗粒 + 压雪/风吹雪脊，重复 21×90，线性 + mipmap + 各向异性）。 */
export function createTerrainRoughnessTexture(size: number, seed: number, maxAnisotropy: number): THREE.DataTexture {
  const bytes = terrainRoughnessBytes(size, seed);
  const texture = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(TERRAIN_TEXTURE_REPEAT_X, TERRAIN_TEXTURE_REPEAT_Z);
  applyTerrainTextureFilter(texture, maxAnisotropy);
  texture.needsUpdate = true;
  return texture;
}

function mixHexColor(a: string, b: string, t: number): string {
  const pa = parseHexColor(a) ?? [255, 255, 255];
  const pb = parseHexColor(b) ?? [255, 255, 255];
  const k = clamp(Number.isFinite(t) ? t : 0, 0, 1);
  const channels = pa.map((channel, index) => Math.round(channel + (pb[index] - channel) * k));
  return `#${channels.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function parseHexColor(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return null;
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** 纯函数：积雪材质颜色 × 天气雪面色调（sRGB 通道相乘，保持树雪/岩雪随天气统一偏向）。 */
export function snowCapTintHex(baseHex: string, tintHex: string): string {
  const base = parseHexColor(baseHex);
  const tint = parseHexColor(tintHex);
  if (!base) return "#ffffff";
  if (!tint) return baseHex.toLowerCase();
  const channels = base.map((channel, index) => Math.round((channel * tint[index]) / 255));
  return `#${channels.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** 雪粒/喷雪受光色：贴近雪色，同时按晴天/黄昏太阳色偏暖（参考逆光雪粉颗粒）。 */
export const SNOW_PARTICLE_CLEAR_WARM_MIX = 0.36;
/** 云量对太阳暖色的削弱（暴雪/阴天雪粒更接近灰白雾色）。 */
export const SNOW_PARTICLE_CLOUD_DAMPING = 0.55;
/** 雪粒基色向当前 snowTint 的混合比例（保留雪白主体，避免整片染色）。 */
export const SNOW_PARTICLE_SNOW_TINT_MIX = 0.3;

/**
 * 纯函数：雪粒/喷雪粒子颜色（sRGB hex）。
 * 以雪白混当前 snowTint 为基底，再按（1 - 云量×削弱系数）混入太阳色：
 * 黄昏/清晨得到暖色逆光颗粒，晴天白色雪粒略微偏暖，暴雪阴天保持接近灰白；
 * 非法/非有限输入安全回落，输出始终为小写 6 位 hex。
 */
export function snowParticleTint(snowTintHex: string, sunColorHex: string, cloudCover: number): string {
  const snowBase = mixHexColor("#ffffff", snowTintHex, SNOW_PARTICLE_SNOW_TINT_MIX);
  const cloud = clamp(Number.isFinite(cloudCover) ? cloudCover : 0, 0, 1);
  const warmMix = SNOW_PARTICLE_CLEAR_WARM_MIX * (1 - cloud * SNOW_PARTICLE_CLOUD_DAMPING);
  return mixHexColor(snowBase, sunColorHex, warmMix);
}

export interface TrailWeatherPalette {
  /** 压雪雪槽阴影色（用于刚刻出的滑痕）。 */
  track: string;
  /** 滑痕淡出后的雪面色（用于寿命末尾融入雪面）。 */
  snow: string;
}

/**
 * 纯函数：滑痕随天气雪面色调变化（sRGB hex）。
 * 滑痕使用无光照 MeshBasicMaterial 实例色，不会自动响应场景灯光/雪面天气染色，
 * 因此需显式乘当前 snowTint；白天（#ffffff）保持原始雪痕色，黄昏/暴雪随雪面统一偏色；
 * 非法/非字符串输入回退白天色，避免滑痕与周围雪面脱节。
 */
export function trailWeatherPalette(snowTintHex: string): TrailWeatherPalette {
  const tint = typeof snowTintHex === "string" ? snowTintHex : "#ffffff";
  return {
    track: snowCapTintHex(STYLE.snowTrack, tint),
    snow: snowCapTintHex(STYLE.terrainSnowLight, tint),
  };
}

function cloneWeather(tokens: WeatherTokens): WeatherTokens {
  return { ...tokens };
}

const WEATHER_LERP_FROM = new THREE.Color();
const WEATHER_LERP_TO = new THREE.Color();

/**
 * 纯函数式颜色插值（复用模块级 Color 临时对象，天气 1.5 s 过渡期间不逐帧分配 18 个 Color）。
 * 与旧实现一致：在线性工作空间 lerp 后转回 sRGB 小写 hex；非有限 t 按 0 处理。
 */
export function lerpWeatherHex(fromHex: string, toHex: string, t: number): string {
  const k = Number.isFinite(t) ? clamp(t, 0, 1) : 0;
  WEATHER_LERP_FROM.set(fromHex);
  WEATHER_LERP_TO.set(toHex);
  WEATHER_LERP_FROM.lerp(WEATHER_LERP_TO, k);
  return `#${WEATHER_LERP_FROM.getHexString()}`;
}

export function lerpWeather(from: WeatherTokens, to: WeatherTokens, t: number, out: WeatherTokens): void {
  out.skyZenith = lerpWeatherHex(from.skyZenith, to.skyZenith, t);
  out.skyHorizon = lerpWeatherHex(from.skyHorizon, to.skyHorizon, t);
  out.skyNadir = lerpWeatherHex(from.skyNadir, to.skyNadir, t);
  out.hemiSky = lerpWeatherHex(from.hemiSky, to.hemiSky, t);
  out.hemiGround = lerpWeatherHex(from.hemiGround, to.hemiGround, t);
  out.sunColor = lerpWeatherHex(from.sunColor, to.sunColor, t);
  out.fillColor = lerpWeatherHex(from.fillColor, to.fillColor, t);
  out.fogColor = lerpWeatherHex(from.fogColor, to.fogColor, t);
  out.hemiIntensity = lerp(from.hemiIntensity, to.hemiIntensity, t);
  out.sunIntensity = lerp(from.sunIntensity, to.sunIntensity, t);
  out.fillIntensity = lerp(from.fillIntensity, to.fillIntensity, t);
  out.fogNear = lerp(from.fogNear, to.fogNear, t);
  out.fogFar = lerp(from.fogFar, to.fogFar, t);
  out.snowTint = lerpWeatherHex(from.snowTint, to.snowTint, t);
  out.snowOpacity = lerp(from.snowOpacity, to.snowOpacity, t);
  out.snowSizeScale = lerp(from.snowSizeScale, to.snowSizeScale, t);
  out.snowDensity = lerp(from.snowDensity, to.snowDensity, t);
  out.sunHeightScale = lerp(from.sunHeightScale, to.sunHeightScale, t);
  out.cloudCover = lerp(from.cloudCover, to.cloudCover, t);
  out.horizonGlowStrength = lerp(from.horizonGlowStrength, to.horizonGlowStrength, t);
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
  forcePostfx: boolean;
  postfxPasses: string[];
  gtaoBackdropMasked: boolean;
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

/**
 * 户外环境贴图配色（专家意见3 六）：从当前天气 token 推导
 * 蓝天天穹、地平线浅雾、太阳高亮、远处冷色雪山轮廓与下方雪地反射色。
 */
export interface OutdoorEnvTokens {
  zenith: string;
  horizon: string;
  ground: string;
  mountain: string;
  sunColor: string;
  sunDir: { x: number; y: number; z: number };
}

export function outdoorEnvironmentTokens(tokens: WeatherTokens): OutdoorEnvTokens {
  return {
    zenith: tokens.skyZenith,
    horizon: tokens.skyHorizon,
    ground: mixHexColor(tokens.snowTint, "#cfe2f2", 0.45),
    mountain: mixHexColor(tokens.skyHorizon, "#58738f", 0.62),
    sunColor: tokens.sunColor,
    sunDir: sunOffsetForWeather(tokens.sunHeightScale),
  };
}

/** 环境反射场景中的环绕松林数量（参考图：雪场四周林线 + 远山，让头盔/镜片反射出雪场层次）。 */
export const OUTDOOR_FOREST_COUNT = 56;
/** 环绕松林参数：半径环带、树高/冠幅范围与角度抖动（均为世界单位/弧度）。 */
const OUTDOOR_FOREST_SEED = 0x5f0e57;
const OUTDOOR_FOREST_RADIUS_MIN = 27;
const OUTDOOR_FOREST_RADIUS_SPAN = 5.5;
const OUTDOOR_FOREST_HEIGHT_MIN = 2.6;
const OUTDOOR_FOREST_HEIGHT_SPAN = 2.5;
const OUTDOOR_FOREST_WIDTH_MIN = 0.85;
const OUTDOOR_FOREST_WIDTH_SPAN = 0.55;
const OUTDOOR_FOREST_ANGLE_JITTER = 0.35;
/** 环境太阳圆盘距离/尺寸（天空球半径 50 内）。 */
const OUTDOOR_SUN_RADIUS = 42;
const OUTDOOR_SUN_SCALE = 1.8;
/** 树冠雪帽相对树高/冠幅的比例与顶部起始位置。 */
const OUTDOOR_TREE_CAP_OFFSET_RATIO = 0.56;
const OUTDOOR_TREE_CAP_WIDTH_RATIO = 0.54;
const OUTDOOR_TREE_CAP_HEIGHT_RATIO = 0.42;
const OUTDOOR_TREE_CAP_SNOW_MIX = 0.28;
export interface OutdoorForestSpec {
  angle: number;
  radius: number;
  height: number;
  width: number;
  tone: number;
  yaw: number;
}

/** 纯函数：环绕环境场景的松林轮廓（固定种子、均匀覆盖全方向、高低/宽窄/深浅有变化）。 */
export function outdoorForestSpecs(count = OUTDOOR_FOREST_COUNT): OutdoorForestSpec[] {
  const total = Number.isFinite(count) && count >= 1 ? Math.floor(count) : OUTDOOR_FOREST_COUNT;
  const rng = mulberry32(OUTDOOR_FOREST_SEED);
  const specs: OutdoorForestSpec[] = [];
  for (let i = 0; i < total; i++) {
    const angle =
      (i / total) * Math.PI * 2 + (rng() - 0.5) * (Math.PI * 2 / total) * OUTDOOR_FOREST_ANGLE_JITTER;
    specs.push({
      angle,
      radius: OUTDOOR_FOREST_RADIUS_MIN + rng() * OUTDOOR_FOREST_RADIUS_SPAN,
      height: OUTDOOR_FOREST_HEIGHT_MIN + rng() * OUTDOOR_FOREST_HEIGHT_SPAN,
      width: OUTDOOR_FOREST_WIDTH_MIN + rng() * OUTDOOR_FOREST_WIDTH_SPAN,
      tone: rng(),
      yaw: rng() * Math.PI * 2,
    });
  }
  return specs;
}

/** 纯函数：把实际游戏远景二维山体几何缩放到户外环境场景（专家意见4 五：复用真实远山轮廓）。 */
export function buildOutdoorMountainGeometry(tokens: WeatherTokens, angle: number): THREE.BufferGeometry {
  const source = distantMountainGeometry();
  const positions = new Float32Array(source.positions.length);
  const colors = new Float32Array(source.columns * source.rows * 3);
  const snowLit = new THREE.Color(STYLE.ridgeSnowCrest).lerp(new THREE.Color(tokens.snowTint), 0.22);
  const snowShade = new THREE.Color("#7b99bb").lerp(new THREE.Color(tokens.skyHorizon), 0.12);
  const rockLit = new THREE.Color(STYLE.terrainRockTint);
  const rockShade = new THREE.Color("#3d536b").lerp(new THREE.Color(tokens.fogColor), 0.12);
  const fog = new THREE.Color(tokens.fogColor);
  const color = new THREE.Color();
  const scale = 0.03;
  const centerZ = (DISTANT_RANGE.minZ + DISTANT_RANGE.maxZ) / 2;
  const radius = 36;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  for (let i = 0; i < source.columns * source.rows; i++) {
    const x = source.positions[i * 3];
    const y = source.positions[i * 3 + 1];
    const z = source.positions[i * 3 + 2];
    const localX = x * scale;
    const localY = y * scale + 0.2;
    const localZ = (z - centerZ) * scale + radius;
    positions[i * 3] = localX * cos + localZ * sin;
    positions[i * 3 + 1] = localY;
    positions[i * 3 + 2] = -localX * sin + localZ * cos;
    const shade = distantMountainShade(x, z, tokens.sunHeightScale);
    const lit = clamp((shade.light - 0.25) / 0.62, 0, 1);
    color.copy(snowShade).lerp(snowLit, 0.14 + 0.86 * lit);
    color.lerp(lit > 0.5 ? rockLit : rockShade, shade.rock * 0.72);
    const haze = clamp(0.06 + (1 - shade.altitude) * 0.14, 0, 0.25);
    color.lerp(fog, haze);
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(source.indices, 1));
  return geo;
}

/** 纯函数：用实际 heightAt() 采样并着色雪面，生成环境贴图的雪地几何（专家意见4 五）。 */
export function buildOutdoorSnowfieldGeometry(tokens: WeatherTokens): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(64, 64, 16, 16);
  geo.rotateX(-Math.PI / 2);
  const position = geo.getAttribute("position") as THREE.BufferAttribute;
  const colors = new Float32Array(position.count * 3);
  const snowLight = new THREE.Color(STYLE.terrainSnowLight).lerp(new THREE.Color(tokens.snowTint), 0.35);
  const snowShade = new THREE.Color(STYLE.terrainSnowShade).lerp(new THREE.Color(tokens.fogColor), 0.25);
  const bankColor = new THREE.Color(STYLE.terrainSnowBank).lerp(snowLight, 0.2);
  const color = new THREE.Color();
  const baseY = heightAt(0, 120);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const gx = x * 0.75;
    const gz = 120 + z * 0.75;
    const h = heightAt(gx, gz) - baseY;
    position.setY(i, clamp(h * 0.12, -1.4, 0.9));
    const macro = terrainMacroNoise(gx, gz);
    const bank = terrainBankFactor(gx, gz);
    color.copy(snowShade).lerp(snowLight, clamp(0.45 + macro * 0.55, 0, 1)).lerp(bankColor, bank * 0.6);
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  position.needsUpdate = true;
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * 纯函数/场景构建：程序化户外环境场景（专家意见3 六 + 专家意见4 五），替代 RoomEnvironment 的室内环境光。
 * 复用实际游戏天空 Shader、远景二维山体几何（环状 4 层）与 heightAt() 采样的雪面；
 * 交给 PMREMGenerator.fromScene 预滤波后供头盔清漆/镜片/雪板反射与间接光使用。
 */
export function buildOutdoorEnvironmentScene(tokens: WeatherTokens): THREE.Scene {
  const palette = outdoorEnvironmentTokens(tokens);
  const scene = new THREE.Scene();
  const fogColor = new THREE.Color(tokens.fogColor);
  const cloudLit = fogColor
    .clone()
    .lerp(new THREE.Color(STYLE.ridgeSnowCrest), 0.78)
    .lerp(new THREE.Color(tokens.sunColor), 0.18);
  const cloudShade = fogColor.clone().lerp(new THREE.Color(tokens.skyZenith), 0.28);
  const sunStrength =
    clamp(0.55 + (1 - tokens.sunHeightScale) * 0.55, 0.35, 1.1) * (1 - tokens.cloudCover * 0.35);
  const skyGeo = new THREE.SphereGeometry(50, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uZenith: { value: new THREE.Color(tokens.skyZenith) },
      uHorizon: { value: new THREE.Color(tokens.skyHorizon) },
      uNadir: { value: new THREE.Color(tokens.skyNadir) },
      uSunDir: { value: new THREE.Vector3(palette.sunDir.x, palette.sunDir.y, palette.sunDir.z).normalize() },
      uSunColor: { value: new THREE.Color(tokens.sunColor) },
      uCloudColor: { value: cloudLit },
      uCloudShade: { value: cloudShade },
      uCloudCover: { value: tokens.cloudCover },
      uSunStrength: { value: sunStrength },
      uFogColor: { value: fogColor.clone() },
      uTime: { value: 0 },
    },
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.name = "env-sky";
  scene.add(sky);

  // 太阳圆盘：让黄昏/清晨环境反射出现暖色高光中心，并与天空 Shader 的太阳方向一致。
  const sunDir = new THREE.Vector3(palette.sunDir.x, palette.sunDir.y, palette.sunDir.z).normalize();
  const sunGeo = new THREE.SphereGeometry(1, 12, 8);
  const sunMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(palette.sunColor), fog: false });
  const sun = new THREE.Mesh(sunGeo, sunMat);
  sun.name = "env-sun";
  sun.position.copy(sunDir).multiplyScalar(OUTDOOR_SUN_RADIUS);
  sun.scale.setScalar(OUTDOOR_SUN_SCALE);
  scene.add(sun);

  const groundGeo = buildOutdoorSnowfieldGeometry(tokens);
  const groundMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.name = "env-ground";
  ground.userData.surface = "snowfield-heightAt";
  scene.add(ground);

  const mountainGroup = new THREE.Group();
  mountainGroup.name = "env-mountains";
  const mountainMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    fog: false,
    side: THREE.DoubleSide,
  });
  // 远山几何只构建一次（含按真实坡度/海拔/太阳方向的顶点色），四向共享几何与材质，仅旋转实例。
  const rangeGeo = buildOutdoorMountainGeometry(tokens, 0);
  for (let i = 0; i < 4; i++) {
    const range = new THREE.Mesh(rangeGeo, mountainMat);
    range.name = `env-distant-range-${i}`;
    range.rotation.y = (i / 4) * Math.PI * 2;
    mountainGroup.add(range);
  }
  scene.add(mountainGroup);

  // 环绕松林与雪帽：共享同一锥体几何，InstancedMesh 分组实例化，PMREM 仅生成一次，
  // 镜片/头盔可反射出近景林线与暖色天空的冷暖层次。
  const forestGroup = new THREE.Group();
  forestGroup.name = "env-forest";
  const forestSpecs = outdoorForestSpecs();
  const treeGeo = new THREE.ConeGeometry(1, 1, 6);
  treeGeo.translate(0, 0.5, 0);
  const canopyMat = new THREE.MeshBasicMaterial({ fog: false });
  const capMat = new THREE.MeshBasicMaterial({ fog: false });
  const canopyMesh = new THREE.InstancedMesh(treeGeo, canopyMat, forestSpecs.length);
  canopyMesh.name = "env-forest-canopy";
  const capMesh = new THREE.InstancedMesh(treeGeo, capMat, forestSpecs.length);
  capMesh.name = "env-forest-snowcap";
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const canopyDeep = new THREE.Color(STYLE.treeCanopyDeep);
  const canopyLight = new THREE.Color(STYLE.treeCanopyLight);
  const treeDust = new THREE.Color(STYLE.treeSnowDust);
  const snowTint = new THREE.Color(tokens.snowTint);
  forestSpecs.forEach((spec, index) => {
    const x = Math.sin(spec.angle) * spec.radius;
    const z = Math.cos(spec.angle) * spec.radius;
    dummy.position.set(x, 0.05, z);
    dummy.rotation.set(0, spec.yaw, 0);
    dummy.scale.set(spec.width, spec.height, spec.width);
    dummy.updateMatrix();
    canopyMesh.setMatrixAt(index, dummy.matrix);
    color
      .copy(canopyDeep)
      .lerp(canopyLight, clamp(0.18 + spec.tone * 0.58, 0, 1))
      .lerp(snowTint, 0.1 + spec.tone * 0.12);
    canopyMesh.setColorAt(index, color);
    dummy.position.set(x, 0.05 + spec.height * OUTDOOR_TREE_CAP_OFFSET_RATIO, z);
    dummy.scale.set(
      spec.width * OUTDOOR_TREE_CAP_WIDTH_RATIO,
      spec.height * OUTDOOR_TREE_CAP_HEIGHT_RATIO,
      spec.width * OUTDOOR_TREE_CAP_WIDTH_RATIO,
    );
    dummy.updateMatrix();
    capMesh.setMatrixAt(index, dummy.matrix);
    color.copy(treeDust).lerp(snowTint, OUTDOOR_TREE_CAP_SNOW_MIX);
    capMesh.setColorAt(index, color);
  });
  canopyMesh.instanceMatrix.needsUpdate = true;
  capMesh.instanceMatrix.needsUpdate = true;
  if (canopyMesh.instanceColor) canopyMesh.instanceColor.needsUpdate = true;
  if (capMesh.instanceColor) capMesh.instanceColor.needsUpdate = true;
  forestGroup.add(canopyMesh, capMesh);
  scene.add(forestGroup);
  return scene;
}

/** 释放程序化环境场景的几何/材质与贴图（共享几何/材质按引用去重，只释放一次）。 */
export function disposeEnvironmentScene(scene: THREE.Scene): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(material)) material.forEach((entry) => materials.add(entry));
    else if (material) materials.add(material);
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  scene.clear();
}

export interface RendererOptions {
  quality?: QualityTier;
  dpr?: number | null;
  /** 旧版四预设（兼容；专家意见3 七新增 time/sky 独立组合，优先使用）。 */
  weather?: WeatherPreset;
  /** 时间系统：day / dawn / dusk。 */
  time?: TimeOfDay;
  /** 天气系统：clear / flurries / storm。 */
  sky?: SkyWeather;
  /** 软件渲染器上强制启用 high 档完整后处理（GTAO/Bloom），供命令行回归覆盖真机路径。 */
  forcePostfx?: boolean;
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
  private readonly forcePostfx: boolean;

  private readonly playerRoot: THREE.Group;
  private readonly playerBody: THREE.Group;
  private readonly snow: THREE.Points;
  private snowMaterial!: THREE.ShaderMaterial;
  private readonly snowData: Snowflake[] = [];
  private readonly snowPositions: Float32Array;
  private readonly snowRng: () => number;
  private readonly snowCount: number;

  private readonly hemi: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;
  private readonly fill: THREE.DirectionalLight;
  private readonly sunTarget = new THREE.Vector3();
  private readonly skyDome: THREE.Mesh;
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly ridgeMeshes: THREE.Mesh[] = [];
  /** 终点专用视觉环境（额外森林/岩石/雪堆/终点门），仅靠近终点时显示（性能与起点/中段基线隔离）。 */
  private readonly finishSceneryRoot = new THREE.Group();
  private readonly terrainMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly snowCapMaterials: { material: THREE.MeshStandardMaterial; base: string }[] = [];
  private readonly distantRange: THREE.Mesh;
  private readonly horizonGlow: THREE.Mesh;
  private readonly horizonGlowMaterial: THREE.ShaderMaterial;
  private readonly ridgeMistLayer: THREE.Group;
  private ridgeMistMaterial!: THREE.MeshBasicMaterial;
  private readonly blobShadow: THREE.Mesh;
  private readonly tmpNormal = new THREE.Vector3();
  private composer: EffectComposer | null = null;
  private gradePass: ShaderPass | null = null;
  private postfxPasses: string[] = [];
  private gtaoBackdropMasked = false;
  private envTarget: THREE.WebGLRenderTarget | null = null;

  private readonly trailMesh: THREE.InstancedMesh;
  private readonly trailBirth = new Float32Array(TRAIL_CAPACITY).fill(Number.NEGATIVE_INFINITY);
  private readonly trailStrength = new Float32Array(TRAIL_CAPACITY).fill(1);
  private readonly trailDummy = new THREE.Object3D();
  private readonly trailColor = new THREE.Color();
  private readonly trailTrackColor = new THREE.Color(STYLE.snowTrack);
  private readonly trailSnowColor = new THREE.Color(STYLE.terrainSnowLight);
  private trailCursor = 0;
  private trailDistance = 0;
  private trailLastX = 0;
  private trailLastZ = 0;
  private trailLastHeading = 0;
  private trailLastEdge = 0;
  private trailHasLast = false;

  private readonly spray: THREE.Points;
  private sprayPositions!: Float32Array;
  private spraySizes!: Float32Array;
  private sprayOpacities!: Float32Array;
  private sprayMaterial!: THREE.ShaderMaterial;
  private readonly sprayData: SprayParticle[] = [];
  private sprayRng: () => number;
  private sprayCursor = 0;
  private sprayAccum = 0;
  private sprayTailSequence = 0;
  private sprayLastLandings = 0;
  private sprayPrevAirTime = 0;

  private skiLeft!: THREE.Group;
  private skiRight!: THREE.Group;
  private torsoGroup!: THREE.Group;
  private packGroup!: THREE.Group;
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
  private plantSide: 1 | -1 = -1;

  private effectivePixelRatio(): number {
    if (this.dprOverride !== null) return this.dprOverride;
    const base = Math.min(window.devicePixelRatio || 1, this.profile.dprCap);
    return base * this.adaptiveScale;
  }

  private applyPixelRatio(): void {
    const ratio = this.effectivePixelRatio();
    this.webgl.setPixelRatio(ratio);
    if (this.composer) this.composer.setPixelRatio(ratio);
    if (this.snowMaterial) {
      this.snowMaterial.uniforms.uScale.value = window.innerHeight * 0.5 * ratio;
    }
    if (this.sprayMaterial) {
      this.sprayMaterial.uniforms.uScale.value = window.innerHeight * 0.5 * ratio;
    }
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
    this.forcePostfx = options.forcePostfx === true;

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

    const initialWeather =
      options.time !== undefined || options.sky !== undefined
        ? composeWeatherTokens(options.time ?? "day", options.sky ?? "clear", this.quality)
        : resolveWeatherTokens(options.weather ?? "day", this.quality);
    this.weatherFrom = cloneWeather(initialWeather);
    this.weatherTo = cloneWeather(initialWeather);
    this.weatherCurrent = cloneWeather(initialWeather);
    this.weatherT = 1;
    const lightTokens: WeatherTokens = this.weatherCurrent;

    this.scene = new THREE.Scene();
    const fogColor = new THREE.Color(lightTokens.fogColor);
    this.scene.background = fogColor.clone();
    this.scene.fog = new THREE.Fog(fogColor, lightTokens.fogNear, lightTokens.fogFar);

    // far 1700：远景二维山体（z 780–1260）在起点机位也不被近裁剪面裁掉（专家意见3 三-2）。
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 1700);

    this.hemi = new THREE.HemisphereLight(lightTokens.hemiSky, lightTokens.hemiGround, lightTokens.hemiIntensity);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(lightTokens.sunColor, lightTokens.sunIntensity);
    const initialSun = sunOffsetForWeather(lightTokens.sunHeightScale);
    this.sun.position.set(initialSun.x, initialSun.y, initialSun.z);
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
        const envScene = buildOutdoorEnvironmentScene(lightTokens);
        this.envTarget = pmrem.fromScene(envScene, 0.04);
        this.scene.environment = this.envTarget.texture;
        this.scene.environmentIntensity = ENV_MAP_INTENSITY;
        disposeEnvironmentScene(envScene);
        pmrem.dispose();
      } catch {
        this.envTarget = null;
      }
    }

    this.skyDome = this.buildSkyDome();
    this.skyMaterial = this.skyDome.material as THREE.ShaderMaterial;
    this.scene.add(this.skyDome);
    this.distantRange = this.buildDistantRange();
    this.scene.add(this.distantRange);
    for (const spec of RIDGE_SPECS) {
      const ridge = this.buildRidgeLayer(spec);
      this.ridgeMeshes.push(ridge);
      this.scene.add(ridge);
    }
    this.horizonGlow = this.buildHorizonGlow();
    this.horizonGlowMaterial = this.horizonGlow.material as THREE.ShaderMaterial;
    this.scene.add(this.horizonGlow);
    this.ridgeMistLayer = this.buildRidgeMistLayer();
    this.scene.add(this.ridgeMistLayer);

    this.scene.add(this.buildTerrain());
    this.scene.add(this.buildTerrainSkirts());
    this.addTrailMarkers();
    this.finishSceneryRoot.name = "finish-scenery";
    this.scene.add(this.finishSceneryRoot);
    this.addTrees(world);
    this.addRocks(world);
    this.addExtraScenery(world);
    this.addFinishGate();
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
    const snowSizes = new Float32Array(this.snowCount);
    const snowOpacities = new Float32Array(this.snowCount);
    const snowStreaks = new Float32Array(this.snowCount);
    const snowAngles = new Float32Array(this.snowCount);
    const snowStretches = new Float32Array(this.snowCount);
    const snowRanks = new Float32Array(this.snowCount);
    for (let i = 0; i < this.snowCount; i++) {
      const driftAngle = this.snowRng() * Math.PI * 2;
      const driftSpeed = 0.2 + this.snowRng() * 0.9;
      const x = (this.snowRng() * 2 - 1) * 45;
      const y = this.snowRng() * 26;
      const z = (this.snowRng() * 2 - 1) * 45;
      const speed = 1.2 + this.snowRng() * 1.6;
      const phase = this.snowRng() * Math.PI * 2;
      const drift = snowflakeDrift(driftAngle, driftSpeed);
      const size = 0.55 + this.snowRng() * 1.05;
      const opacity = 0.42 + this.snowRng() * 0.58;
      const streak = this.snowRng() < 0.28 ? 1 : 0;
      const flake: Snowflake = {
        x,
        y,
        z,
        speed,
        phase,
        driftX: drift.driftX,
        driftZ: drift.driftZ,
        size,
        opacity,
        streak,
        streakAngle: snowStreakAngle(drift.driftX, speed),
        streakStretch: streak ? 1.8 + clamp(speed / 2.8, 0, 1) * 0.9 : 1,
      };
      this.snowData.push(flake);
      snowSizes[i] = flake.size;
      snowOpacities[i] = flake.opacity;
      snowStreaks[i] = flake.streak;
      snowAngles[i] = flake.streakAngle;
      snowStretches[i] = flake.streakStretch;
      snowRanks[i] = (i + 0.5) / this.snowCount;
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute("position", new THREE.BufferAttribute(this.snowPositions, 3));
    snowGeo.setAttribute("aSize", new THREE.BufferAttribute(snowSizes, 1));
    snowGeo.setAttribute("aOpacity", new THREE.BufferAttribute(snowOpacities, 1));
    snowGeo.setAttribute("aStreak", new THREE.BufferAttribute(snowStreaks, 1));
    snowGeo.setAttribute("aAngle", new THREE.BufferAttribute(snowAngles, 1));
    snowGeo.setAttribute("aStretch", new THREE.BufferAttribute(snowStretches, 1));
    snowGeo.setAttribute("aRank", new THREE.BufferAttribute(snowRanks, 1));
    this.snowMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(STYLE.snowflake) },
        uOpacity: { value: SNOW_OPACITY },
        uSize: { value: this.profile.snowSize },
        uScale: { value: window.innerHeight * 0.5 * this.effectivePixelRatio() },
        uDensity: { value: this.weatherCurrent.snowDensity },
      },
      vertexShader: `
        attribute float aSize;
        attribute float aOpacity;
        attribute float aStreak;
        attribute float aAngle;
        attribute float aStretch;
        attribute float aRank;
        uniform float uSize;
        uniform float uScale;
        uniform float uDensity;
        varying float vOpacity;
        varying float vStreak;
        varying float vAngle;
        void main() {
          // aRank∈(0,1) 与天气密度比较：暴雪保留全部雪粒，晴天隐藏部分雪粒。
          float visible = step(aRank, uDensity);
          vOpacity = aOpacity * visible;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          // 只有靠近相机的雪花才拉成短线状，远景仍保持圆点。
          float nearCamera = step(-mv.z, 16.0);
          vStreak = aStreak * nearCamera * visible;
          vAngle = aAngle * nearCamera;
          float stretch = mix(1.0, aStretch, step(0.5, vStreak));
          gl_PointSize = uSize * aSize * stretch * (uScale / max(1.0, -mv.z)) * visible;
        }
      `,
      fragmentShader: SNOW_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
    });
    this.snow = new THREE.Points(snowGeo, this.snowMaterial);
    this.snow.frustumCulled = false;
    this.scene.add(this.snow);

    this.sprayRng = mulberry32(SPRAY_RNG_SEED);
    this.sprayPositions = new Float32Array(SPRAY_CAPACITY * 3);
    this.spraySizes = new Float32Array(SPRAY_CAPACITY);
    this.sprayOpacities = new Float32Array(SPRAY_CAPACITY);
    for (let i = 0; i < SPRAY_CAPACITY; i++) {
      this.sprayPositions[i * 3 + 1] = -9999;
      this.sprayData.push({ vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, scale: 1 });
    }
    const sprayGeo = new THREE.BufferGeometry();
    sprayGeo.setAttribute("position", new THREE.BufferAttribute(this.sprayPositions, 3));
    sprayGeo.setAttribute("aSize", new THREE.BufferAttribute(this.spraySizes, 1));
    sprayGeo.setAttribute("aOpacity", new THREE.BufferAttribute(this.sprayOpacities, 1));
    this.sprayMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(STYLE.snowflake) },
        uScale: { value: window.innerHeight * 0.5 * this.effectivePixelRatio() },
      },
      vertexShader: `
        attribute float aSize;
        attribute float aOpacity;
        uniform float uScale;
        varying float vOpacity;
        void main() {
          vOpacity = aOpacity;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uScale / max(1.0, -mv.z);
        }
      `,
      fragmentShader: SPRAY_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
    });
    this.spray = new THREE.Points(sprayGeo, this.sprayMaterial);
    this.spray.frustumCulled = false;
    this.scene.add(this.spray);

    if (this.profile.postprocess) {
      const plan = resolvePostfxPlan(this.quality, this.rendererInfo, this.forcePostfx);
      this.postfxPasses = postfxPassOrder(plan);
      const target = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
        type: THREE.HalfFloatType,
        samples: 4,
      });
      this.composer = new EffectComposer(this.webgl, target);
      this.composer.setPixelRatio(this.webgl.getPixelRatio());
      this.composer.setSize(window.innerWidth, window.innerHeight);

      // 软件渲染器（swiftshader/llvmpipe）默认跳过 GTAO/Bloom（冒烟超时），
      // --force-postfx / ?forcePostfx=1 可强制覆盖真机 high 后处理路径。
      for (const passName of postfxPassOrder(plan)) {
        if (passName === "render") {
          this.composer.addPass(new RenderPass(this.scene, this.camera));
        } else if (passName === "gtao") {
          const gtao = new GTAOPass(this.scene, this.camera, window.innerWidth, window.innerHeight);
          gtao.updateGtaoMaterial(plan.config.gtao);
          gtao.setSceneClipBox(new THREE.Box3(new THREE.Vector3(-200, -560, -60), new THREE.Vector3(200, 80, 1450)));
          gtao.blendIntensity = plan.config.gtaoBlendIntensity;
          if (plan.excludeBackdropFromGtao) {
            // 天空/远山不写入 GTAO 法线+深度缓冲，防止 AO 在天空与山脊边缘压出暗带。
            this.gtaoBackdropMasked = maskBackdropFromGtao(
              gtao as unknown as Parameters<typeof maskBackdropFromGtao>[0],
              [this.skyDome, this.distantRange, ...this.ridgeMeshes, this.horizonGlow, this.ridgeMistLayer],
            );
          }
          this.composer.addPass(gtao);
        } else if (passName === "bloom") {
          const bloom = new UnrealBloomPass(
            new THREE.Vector2(window.innerWidth, window.innerHeight),
            plan.config.bloom.strength,
            plan.config.bloom.radius,
            plan.config.bloom.threshold,
          );
          this.composer.addPass(bloom);
        } else if (passName === "output") {
          this.composer.addPass(new OutputPass());
        } else if (passName === "grade") {
          const grade = plan.config.grade;
          const gradeShader = {
            uniforms: {
              tDiffuse: { value: null },
              lift: { value: new THREE.Vector3(...grade.lift) },
              gain: { value: new THREE.Vector3(...grade.gain) },
              saturation: { value: grade.saturation },
              contrast: { value: grade.contrast },
              vignette: { value: grade.vignette },
              speedLine: { value: 0 },
              aspect: { value: window.innerWidth / window.innerHeight },
            },
            vertexShader: POSTFX_GRADE_VERTEX_SHADER,
            fragmentShader: POSTFX_GRADE_FRAGMENT_SHADER,
          };
          this.gradePass = new ShaderPass(gradeShader);
          this.composer.addPass(this.gradePass);
        }
      }
    }

    this.applyWeather(this.weatherCurrent);
    window.addEventListener("resize", this.onResize);
  }

  /** 清空滑痕/喷雪并复位喷雪随机序列与跨帧板尾序号，保证重开一局与回放捕获状态隔离。 */
  resetEffects(): void {
    this.trailCursor = 0;
    this.trailDistance = 0;
    this.trailHasLast = false;
    const dummy = this.trailDummy;
    dummy.position.set(0, -9999, 0);
    dummy.quaternion.identity();
    dummy.scale.set(0.0001, 0.0001, 0.0001);
    dummy.updateMatrix();
    for (let i = 0; i < TRAIL_CAPACITY; i++) {
      this.trailBirth[i] = Number.NEGATIVE_INFINITY;
      this.trailStrength[i] = 1;
      this.trailMesh.setMatrixAt(i, dummy.matrix);
      this.trailMesh.setColorAt(i, this.trailTrackColor);
    }
    this.trailMesh.instanceMatrix.needsUpdate = true;
    if (this.trailMesh.instanceColor) this.trailMesh.instanceColor.needsUpdate = true;
    this.sprayRng = mulberry32(SPRAY_RNG_SEED);
    this.sprayCursor = 0;
    this.sprayAccum = 0;
    this.sprayTailSequence = 0;
    for (let i = 0; i < SPRAY_CAPACITY; i++) {
      this.sprayPositions[i * 3] = 0;
      this.sprayPositions[i * 3 + 1] = -9999;
      this.sprayPositions[i * 3 + 2] = 0;
      const particle = this.sprayData[i];
      particle.vx = 0;
      particle.vy = 0;
      particle.vz = 0;
      particle.life = 0;
      particle.maxLife = 1;
      particle.scale = 1;
    }
    this.spraySizes.fill(0);
    this.sprayOpacities.fill(0);
    const attr = this.spray.geometry.getAttribute("position") as THREE.BufferAttribute;
    attr.needsUpdate = true;
    const sizeAttr = this.spray.geometry.getAttribute("aSize") as THREE.BufferAttribute;
    sizeAttr.needsUpdate = true;
    const opacityAttr = this.spray.geometry.getAttribute("aOpacity") as THREE.BufferAttribute;
    opacityAttr.needsUpdate = true;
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
    this.plantSide = -1;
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
    this.applySkyUniforms(tokens);
    for (const mat of this.terrainMaterials) mat.color.set(tokens.snowTint);
    for (const entry of this.snowCapMaterials) {
      entry.material.color.set(snowCapTintHex(entry.base, tokens.snowTint));
    }
    for (let i = 0; i < this.ridgeMeshes.length; i++) {
      this.paintRidgeLayer(this.ridgeMeshes[i], RIDGE_SPECS[i], tokens);
    }
    this.paintDistantRange(this.distantRange, tokens);
    if (this.horizonGlowMaterial) this.paintHorizonGlow(this.horizonGlowMaterial, tokens);
    if (this.ridgeMistMaterial) {
      const mistColor = new THREE.Color(tokens.fogColor).lerp(new THREE.Color(tokens.sunColor), 0.22);
      this.ridgeMistMaterial.color.copy(mistColor);
      const density = clamp(1 - (tokens.fogFar - 100) / 300, 0, 1);
      this.ridgeMistMaterial.opacity = 0.11 + density * 0.22;
    }
    this.snowMaterial.uniforms.uOpacity.value = tokens.snowOpacity;
    this.snowMaterial.uniforms.uSize.value = this.profile.snowSize * tokens.snowSizeScale;
    this.snowMaterial.uniforms.uDensity.value = tokens.snowDensity;
    const particleColor = snowParticleTint(tokens.snowTint, tokens.sunColor, tokens.cloudCover);
    this.snowMaterial.uniforms.uColor.value.set(particleColor);
    this.sprayMaterial.uniforms.uColor.value.set(particleColor);
    const trailPalette = trailWeatherPalette(tokens.snowTint);
    this.trailTrackColor.set(trailPalette.track);
    this.trailSnowColor.set(trailPalette.snow);
  }

  private updateWeather(dt: number): void {
    if (this.weatherT >= 1) return;
    this.weatherT = Math.min(1, this.weatherT + dt / WEATHER_TRANSITION_SECONDS);
    const eased = this.weatherT * this.weatherT * (3 - 2 * this.weatherT);
    lerpWeather(this.weatherFrom, this.weatherTo, eased, this.weatherCurrent);
    this.applyWeather(this.weatherCurrent);
  }

  /** 把天气 token 写入天空 Shader uniform（专家意见3 三-1：连续渐变/太阳光晕/薄云/空气透视）。 */
  private applySkyUniforms(tokens: WeatherTokens): void {
    const u = this.skyMaterial.uniforms;
    const zenith = new THREE.Color(tokens.skyZenith);
    const horizon = new THREE.Color(tokens.skyHorizon);
    const nadir = new THREE.Color(tokens.skyNadir);
    const sunColor = new THREE.Color(tokens.sunColor);
    const fogColor = new THREE.Color(tokens.fogColor);
    u.uZenith.value.copy(zenith);
    u.uHorizon.value.copy(horizon);
    u.uNadir.value.copy(nadir);
    u.uSunColor.value.copy(sunColor);
    const sun = sunOffsetForWeather(tokens.sunHeightScale);
    u.uSunDir.value.set(sun.x, sun.y, sun.z).normalize();
    // 薄云：受光面取雪白与太阳暖色的混合，背光面取雾色与天顶色的混合（黄昏偏暖、暴雪偏灰）。
    const cloudLit = fogColor.clone().lerp(new THREE.Color(STYLE.ridgeSnowCrest), 0.78).lerp(sunColor, 0.18);
    const cloudShade = fogColor.clone().lerp(zenith, 0.28);
    u.uCloudColor.value.copy(cloudLit);
    u.uCloudShade.value.copy(cloudShade);
    u.uCloudCover.value = clamp(tokens.cloudCover, 0, 1);
    // 太阳越低（黄昏/清晨）光晕越暖越强；暴雪阴天减弱。
    u.uSunStrength.value = clamp(0.55 + (1 - tokens.sunHeightScale) * 0.55, 0.35, 1.1) * (1 - tokens.cloudCover * 0.35);
    u.uFogColor.value.copy(fogColor);
  }

  /** 捕获/快照时把阴影 target 与 needsUpdate 一并 snap 到当前姿态。 */
  private snapShadow(state: SkiState): void {
    if (!this.profile.shadows) return;
    this.sunTarget.set(state.x, state.y, state.z + 6);
    this.sun.target.position.copy(this.sunTarget);
    const offset = sunOffsetForWeather(this.weatherCurrent.sunHeightScale);
    this.sun.position.set(this.sunTarget.x + offset.x, this.sunTarget.y + offset.y, this.sunTarget.z + offset.z);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
    this.sun.shadow.needsUpdate = true;
  }

  private buildSkyDome(): THREE.Mesh {
    // 专家意见3 三-1：天空改为 ShaderMaterial，按视线方向在片元里计算连续渐变/太阳光晕/高空薄云，
    // 不再用 24×16 顶点色球体（顶点插值会造成水平色带），也去掉了低多边形云团网格。
    const geo = new THREE.SphereGeometry(1, 48, 32);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uZenith: { value: new THREE.Color(this.weatherCurrent.skyZenith) },
        uHorizon: { value: new THREE.Color(this.weatherCurrent.skyHorizon) },
        uNadir: { value: new THREE.Color(this.weatherCurrent.skyNadir) },
        uSunDir: { value: new THREE.Vector3(-0.44, 0.88, -0.31).normalize() },
        uSunColor: { value: new THREE.Color(this.weatherCurrent.sunColor) },
        uCloudColor: { value: new THREE.Color(STYLE.ridgeSnowCrest) },
        uCloudShade: { value: new THREE.Color(this.weatherCurrent.skyHorizon) },
        uCloudCover: { value: this.weatherCurrent.cloudCover },
        uSunStrength: { value: 0.8 },
        uFogColor: { value: new THREE.Color(this.weatherCurrent.fogColor) },
        uTime: { value: 0 },
      },
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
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

  /** 远景二维程序化山体网格（专家意见3 三-2）：顶点色由 paintDistantRange 按天气重算。 */
  private buildDistantRange(): THREE.Mesh {
    const data = distantMountainGeometry();
    const colors = new Float32Array(data.columns * data.rows * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      fog: false,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    applyDistantMountainDetailShader(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = "distant-range";
    mesh.renderOrder = -960;
    mesh.frustumCulled = false;
    this.paintDistantRange(mesh, this.weatherCurrent);
    return mesh;
  }

  /**
   * 按天气 token 为远景山体着色（专家意见3 三-2）：
   * 坡度/海拔决定积雪与裸岩，太阳方向决定受光与冷蓝背光，再按空气透视融入地平线雾色。
   */
  private paintDistantRange(mesh: THREE.Mesh, tokens: WeatherTokens): void {
    const position = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const colorAttr = mesh.geometry.getAttribute("color") as THREE.BufferAttribute;
    const fog = new THREE.Color(tokens.fogColor);
    const horizon = new THREE.Color(tokens.skyHorizon);
    const sun = new THREE.Color(tokens.sunColor);
    const snowLit = new THREE.Color(STYLE.ridgeSnowCrest)
      .lerp(new THREE.Color(tokens.snowTint), 0.22)
      .lerp(sun, 0.08);
    const snowShade = new THREE.Color("#7b99bb").lerp(horizon, 0.12);
    const rockLit = new THREE.Color(STYLE.terrainRockTint).lerp(sun, 0.1);
    const rockShade = new THREE.Color("#3d536b").lerp(fog, 0.12);
    const litColor = new THREE.Color();
    const shadeColor = new THREE.Color();
    const color = new THREE.Color();
    const weatherHaze = backdropWeatherHaze(tokens.cloudCover, 900);
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      const shade = distantMountainShade(x, z, tokens.sunHeightScale);
      litColor.copy(snowLit).lerp(rockLit, shade.rock * 0.88);
      shadeColor.copy(snowShade).lerp(rockShade, shade.rock * 0.82);
      // 受光面偏雪白、背光面偏冷蓝；太阳越低斜（黄昏/清晨），明暗对比越明显。
      // 压低受光饱和度并扩大明暗映射区间，让面朝太阳以外的陡坡明显落入冷蓝阴影。
      const lit = clamp((shade.light - 0.25) / 0.62, 0, 1);
      color.copy(shadeColor).lerp(litColor, 0.14 + 0.86 * lit);
      // 高海拔山脊提亮积雪，陡坡裸岩压暗。
      color.lerp(snowLit, shade.snow * shade.altitude * 0.12);
      // 空气透视：越靠后/越低越融入雾与地平线色，与天空 Shader 连续过渡（保留山体明暗层次）。
      const depthHaze = clamp((z - DISTANT_RANGE.minZ) / (DISTANT_RANGE.maxZ - DISTANT_RANGE.minZ), 0, 1);
      const haze = clamp(0.05 + depthHaze * 0.08 + (1 - shade.altitude) * 0.1 + (y < 20 ? (20 - y) / 200 : 0), 0, 0.3);
      color.lerp(fog, haze);
      if (weatherHaze > 0) color.lerp(fog, weatherHaze);
      colorAttr.setXYZ(i, color.r, color.g, color.b);
    }
    colorAttr.needsUpdate = true;
  }

  /**
   * 立体远景山体（专家意见 #1 + 专家意见2 三-1）：几何由纯函数 ridgeLayerGeometry 生成——
   * 近/中/远景采用不同分段数与前坡行数；近景含局部悬崖带，中景为单层岩带，远景保持四行简化；
   * 裸岩按噪声分布，受光/背光面按当前天气太阳方向计算。颜色由 paintRidgeLayer 按天气重算。
   */
  private buildRidgeLayer(spec: RidgeSpec): THREE.Mesh {
    const data = ridgeLayerGeometry(spec);
    const colors = new Float32Array(data.columns * data.rows * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      fog: false,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    applyRidgeDetailShader(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `ridge-${spec.z}`;
    mesh.renderOrder = spec.renderOrder;
    mesh.frustumCulled = false;
    this.paintRidgeLayer(mesh, spec, this.weatherCurrent);
    return mesh;
  }

  /**
   * 按天气 token 重算某层山体顶点色：雾底 + 噪声分布的裸岩坡面 + 受光雪脊 + 背光阴影。
   * 明暗面取自当前天气太阳方向（sunOffsetForWeather），近景对比最强；
   * 太阳随天气降低高度时，山体受光面方向与地形方向光保持一致。
   */
  private paintRidgeLayer(mesh: THREE.Mesh, spec: RidgeSpec, tokens: WeatherTokens): void {
    const layout = ridgeRowLayout(spec.detail);
    const rows = layout.length;
    const position = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const colorAttr = mesh.geometry.getAttribute("color") as THREE.BufferAttribute;
    const columns = Math.round(position.count / rows);
    const layerIndex = Math.max(0, RIDGE_SPECS.findIndex((entry) => entry === spec));
    const perspective = ridgeAerialPerspective(layerIndex);
    const fog = new THREE.Color(tokens.fogColor);
    const horizon = new THREE.Color(tokens.skyHorizon);
    const base = new THREE.Color(spec.color).lerp(horizon, perspective.haze);
    const rock = new THREE.Color(STYLE.terrainRockTint).lerp(new THREE.Color(tokens.hemiGround), perspective.shade + 0.07);
    const crest = new THREE.Color(STYLE.ridgeSnowCrest).lerp(new THREE.Color(tokens.sunColor), 0.45 + perspective.crestContrast * 0.17);
    const shade = fog.clone().lerp(new THREE.Color(tokens.hemiGround), perspective.shade);
    const back = fog.clone().lerp(base, 0.3);
    // 山脚裙边/低处雾气：向天空地平线色靠拢，使山体底部与天空 Shader 连续过渡，不再是一条水平雾色带。
    const skirt = fog.clone().lerp(horizon, 0.82);
    // 高海拔山体积雪（远景雪面被大气压淡时向地平线轻混）。
    const bodySnow = new THREE.Color(STYLE.ridgeSnowCrest).lerp(horizon, 0.18 + perspective.haze * 0.4);
    // 阴天/暴雪能见度衰减：整层向雾色融合（晴天天云覆盖 0.18 → 衰减为 0，保持现状观感）。
    const weatherHaze = backdropWeatherHaze(tokens.cloudCover, spec.z);
    const crestRow = Math.max(0, layout.findIndex((row) => row.role === "crest"));
    const color = new THREE.Color();
    for (let c = 0; c < columns; c++) {
      const baseIndex = c * rows;
      const x = position.getX(baseIndex);
      const crestY = position.getY(baseIndex + crestRow);
      const left = Math.max(0, c - 1);
      const right = Math.min(columns - 1, c + 1);
      const dx = position.getX(right * rows) - position.getX(left * rows);
      const slope = dx > 0 ? (position.getY(right * rows + crestRow) - position.getY(left * rows + crestRow)) / dx : 0;
      // 雪线 / 噪声裸岩 / 受光面 / 背光阴影统一由纯函数给出（专家意见2 三-1 第2轮：着色参数可测）。
      const paint = ridgePaintParams(spec, layerIndex, x, crestY, slope, tokens.sunHeightScale);
      const snow = paint.snow;
      const rockMix = paint.rockMix;
      const shadow = paint.shadow;
      for (let r = 0; r < rows; r++) {
        const role = layout[r].role;
        if (role === "base") {
          color.copy(skirt);
        } else if (role === "back") {
          color.copy(back).lerp(shade, 0.25);
        } else if (role === "crest") {
          color.copy(base).lerp(crest, 0.16 + snow * perspective.crestContrast);
          color.lerp(shade, shadow * 0.6);
        } else if (role === "slope") {
          // 低坡：以天空雾色为底，向山体岩石/积雪色过渡，保留噪声裸岩与弱阴影，避免整片纯雾色。
          color.copy(skirt).lerp(rock, 0.16 + 0.34 * rockMix);
          color.lerp(bodySnow, 0.1 + 0.24 * snow);
          color.lerp(shade, shadow * 0.35);
        } else {
          // 悬崖底/崖顶：岩壁为主，局部保留积雪，越高越亮、阴影越深。
          const high = role === "cliffTop" ? 1 : 0;
          color.copy(rock).lerp(shade, shadow * (0.55 + high * 0.25));
          color.lerp(bodySnow, 0.1 + high * 0.12 + (0.18 + high * 0.22) * snow * (1 - rockMix * 0.65));
          color.lerp(crest, 0.08 + high * 0.1);
        }
        if (weatherHaze > 0) color.lerp(fog, weatherHaze);
        colorAttr.setXYZ(baseIndex + r, color.r, color.g, color.b);
      }
    }
    colorAttr.needsUpdate = true;
  }

  /** 山脊顶部薄雾带（专家意见 #1）：扁长低多边形雾团，随天气调色，被近景地形遮挡。 */
  private buildRidgeMistLayer(): THREE.Group {
    const group = new THREE.Group();
    group.name = "ridge-mist";
    group.frustumCulled = false;
    const geo = new THREE.IcosahedronGeometry(1, 1);
    this.ridgeMistMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(STYLE.ridgeSnowCrest),
      transparent: true,
      opacity: 0.16,
      depthTest: true,
      depthWrite: false,
      fog: false,
    });
    for (const puff of ridgeMistSpecs()) {
      const mesh = new THREE.Mesh(geo, this.ridgeMistMaterial);
      mesh.position.set(puff.x, puff.y, puff.z);
      mesh.scale.set(puff.sx, puff.sy, puff.sz);
      mesh.renderOrder = -923;
      mesh.frustumCulled = false;
      group.add(mesh);
    }
    return group;
  }

  /** 地平线暖光带（专家意见3 三-1）：平面几何 + ShaderMaterial 平滑衰减，取代 8×4 顶点色网格。 */
  private buildHorizonGlow(): THREE.Mesh {
    const width = RIDGE_HALF_WIDTH * 2;
    const height = 220;
    const centerY = 70;
    const geo = new THREE.PlaneGeometry(width, height, 1, 1);
    // 平面几何自带偏移：中心位于相机上方 70 m、前方 760 m（视差只平移 mesh，不覆盖该偏移）。
    geo.translate(0, centerY, 760);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(STYLE.horizonGlow) },
        uOpacity: { value: 0.3 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float center = 1.0 - abs(vUv.x * 2.0 - 1.0);
          float vertical = pow(sin(clamp(vUv.y, 0.0, 1.0) * 3.14159265), 1.5);
          float glow = vertical * pow(max(center, 0.0), 2.2) * uOpacity;
          if (glow < 0.002) discard;
          gl_FragColor = vec4(uColor, glow);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = "horizon-glow";
    mesh.renderOrder = -925;
    mesh.frustumCulled = false;
    this.paintHorizonGlow(mat, this.weatherCurrent);
    return mesh;
  }

  /** 按天气重算地平线暖光带颜色与强度：雾底到受光暖色（黄昏偏橙、暴雪偏低对比）。 */
  private paintHorizonGlow(material: THREE.ShaderMaterial, tokens: WeatherTokens): void {
    const glowColor = new THREE.Color(STYLE.horizonGlow).lerp(new THREE.Color(tokens.sunColor), 0.65);
    material.uniforms.uColor.value.copy(glowColor);
    material.uniforms.uOpacity.value = clamp(tokens.horizonGlowStrength * 0.55, 0, 0.6);
  }

  private buildBlobShadow(): THREE.Mesh {
    // 柔边接触阴影：径向渐变贴图作为 map 的 alpha（参考 pinecrest-plow 的接触阴影手法），
    // 取代硬边圆片，落点周围自然过渡到雪面。
    const geo = new THREE.CircleGeometry(1, 40);
    geo.rotateX(-Math.PI / 2);
    const shadowTexture = createSoftRadialTexture(128);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(STYLE.blobShadow),
      map: shadowTexture ?? undefined,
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

  private buildTerrain(): THREE.Mesh {
    const cols = Math.round((TERRAIN_MAX_X - TERRAIN_MIN_X) / TERRAIN_STEP) + 1;
    const rows = Math.round((TERRAIN_MAX_Z - TERRAIN_MIN_Z) / TERRAIN_STEP) + 1;
    const positions = new Float32Array(cols * rows * 3);
    const colors = new Float32Array(cols * rows * 3);
    const uvs = new Float32Array(cols * rows * 2);
    const indices = new Uint32Array((cols - 1) * (rows - 1) * 6);

    const snowLight = new THREE.Color(STYLE.terrainSnowLight);
    const snowShade = new THREE.Color(STYLE.terrainSnowShade);
    const snowBank = new THREE.Color(STYLE.terrainSnowBank);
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
        // 专家意见2 P1 方案 A：顶点色不含固定太阳方向的迎光/背光项，方向性光照由方向光/法线/阴影负责。
        const factors = terrainColorFactors(x, z, n.ny);
        color.copy(snowShade).lerp(snowLight, factors.mix);
        // 大尺度雪包明暗（打破贴图重复）+ 雪道两侧积雪堆积（克制提亮，不做贴地白条）。
        const macro = (terrainMacroNoise(x, z) - 0.5) * 0.12;
        if (macro >= 0) color.lerp(snowLight, macro);
        else color.lerp(snowShade, -macro);
        color.lerp(snowBank, terrainBankFactor(x, z) * 0.1);
        color.lerp(snowLight, factors.groomed * 0.05 + factors.sastrugi * 0.06);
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
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: this.createTerrainRoughnessMap(),
    });
    // 大尺度雪包/两侧雪堆着色（专家意见3 四）：只改材质着色，不改 heightAt 物理高度。
    applyTerrainSnowShader(mat);
    this.terrainMaterials.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = "terrain";
    mesh.receiveShadow = this.profile.shadows;
    return mesh;
  }

  private createTerrainNormalMap(): THREE.DataTexture {
    return createTerrainNormalTexture(512, TERRAIN_TEXTURE_SEED, this.webgl.capabilities.getMaxAnisotropy());
  }

  private createTerrainRoughnessMap(): THREE.DataTexture {
    return createTerrainRoughnessTexture(256, TERRAIN_TEXTURE_SEED ^ 0x51f15e, this.webgl.capabilities.getMaxAnisotropy());
  }

  /** 地形侧向 90 m 裙边（P1-3）：内缘沿用顶点色公式，外缘过渡到雾色，只改渲染网格。 */
  private buildTerrainSkirts(): THREE.Group {
    const group = new THREE.Group();
    group.name = "terrain-skirts";
    const snowLight = new THREE.Color(STYLE.terrainSnowLight);
    const snowShade = new THREE.Color(STYLE.terrainSnowShade);
    const snowBank = new THREE.Color(STYLE.terrainSnowBank);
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
    this.terrainMaterials.push(mat);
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
          // 裙边列间距 15 m 大于压雪带波长，按 1-t 衰减高频顶点色项（内缘 t=0 与地形边缘一致）。
          const factors = terrainColorFactors(x, z, n.ny, 1 - t);
          color.copy(snowShade).lerp(snowLight, factors.mix);
          const macro = (terrainMacroNoise(x, z) - 0.5) * 0.12;
          if (macro >= 0) color.lerp(snowLight, macro);
          else color.lerp(snowShade, -macro);
          color.lerp(snowBank, terrainBankFactor(x, z) * 0.1);
          color.lerp(snowLight, factors.groomed * 0.05 + factors.sastrugi * 0.06);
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

  /** 双板刻滑轨迹实例池（P1-1）：TRAIL_CAPACITY（按 MAX_SPEED/间距/寿命/双板数推导为 1216）段环形复用，10 s 寿命最后 2 s 渐变回雪色。 */
  private buildTrailPool(): THREE.InstancedMesh {
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    // 柔边压雪印章：段间重叠融合成连续雪槽，边缘略有毛边（参考参考项目的程序化 Canvas 贴图手法）。
    const stampTexture = createTrailStampTexture(64);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: stampTexture ?? undefined,
      transparent: true,
      opacity: 0.3,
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
    const specs = trailMarkerSpecs();
    if (specs.length === 0) return;
    const poleGeo = new THREE.BoxGeometry(0.16, 2.2, 0.16);
    const flagGeo = new THREE.BoxGeometry(0.72, 0.42, 0.07);
    // 实例化旗杆/旗面：整条雪道 84 个标记由 2 次 draw call 完成（原 84 个独立 Mesh），
    // 旗杆用 instanceColor 保持红蓝分段交替，旗面统一雪白。
    const poleMat = new THREE.MeshStandardMaterial({ color: new THREE.Color("#ffffff"), roughness: 0.7, flatShading: true });
    const flagMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(STYLE.markerFlag),
      roughness: 0.65,
      flatShading: true,
    });
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, specs.length);
    poles.name = "course-poles";
    const flags = new THREE.InstancedMesh(flagGeo, flagMat, specs.length);
    flags.name = "course-flags";
    const dummy = new THREE.Object3D();
    const poleRed = new THREE.Color(STYLE.markerRed);
    const poleBlue = new THREE.Color(STYLE.markerBlue);
    const color = new THREE.Color();
    specs.forEach((spec, index) => {
      dummy.position.set(spec.x, spec.y + 1.1, spec.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(index, dummy.matrix);
      color.copy(spec.red ? poleRed : poleBlue);
      poles.setColorAt(index, color);
      dummy.position.set(spec.x - spec.side * 0.38, spec.y + 2.0, spec.z);
      dummy.rotation.set(0, spec.side * 0.35, 0);
      dummy.updateMatrix();
      flags.setMatrixAt(index, dummy.matrix);
    });
    poles.instanceMatrix.needsUpdate = true;
    flags.instanceMatrix.needsUpdate = true;
    if (poles.instanceColor) poles.instanceColor.needsUpdate = true;
    poles.castShadow = this.profile.shadows;
    flags.castShadow = this.profile.shadows;
    poles.receiveShadow = this.profile.shadows;
    flags.receiveShadow = this.profile.shadows;
    this.scene.add(poles, flags);
  }

  private addTrees(world: World): void {
    this.buildTreeInstances(world.trees, this.scene);
    this.buildTreeInstances(finishForestSpecs(world.seed), this.finishSceneryRoot);
  }

  private buildTreeInstances(allTrees: Tree[], target: THREE.Object3D): void {
    if (allTrees.length === 0) return;
    const trunkGeo = new THREE.CylinderGeometry(TREE_TRUNK_TOP_RADIUS, TREE_TRUNK_BOTTOM_RADIUS, TREE_TRUNK_HEIGHT, 5);
    trunkGeo.translate(0, TREE_TRUNK_HEIGHT / 2, 0);
    const canopyMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.instanceBase), flatShading: true, roughness: 0.9 });
    const snowCapMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.treeSnowCap), flatShading: true, roughness: 0.82 });
    this.snowCapMaterials.push({ material: snowCapMat, base: STYLE.treeSnowCap });
    const trunkMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.treeTrunk), flatShading: true, roughness: 0.95 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, allTrees.length);

    const canopyDeep = new THREE.Color(STYLE.treeCanopyDeep);
    const canopyDark = new THREE.Color(STYLE.treeCanopyDark);
    const canopyLight = new THREE.Color(STYLE.treeCanopyLight);
    const snowDust = new THREE.Color(STYLE.treeSnowDust);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const tierColor = new THREE.Color();

    interface TreeBucket {
      specs: readonly TreeTierSpec[];
      detailed: boolean;
      trees: Tree[];
    }
    const bucketMap = new Map<string, TreeBucket>();
    for (const tree of allTrees) {
      const variant = treeVariantIndex(tree);
      const lod = treeLodSpecs(TREE_VARIANTS[variant], treeCorridorDistance(tree), this.profile.sceneryDetail);
      if (lod.specs.length === 0) continue;
      const key = `${variant}:${lod.detailed ? "near" : "far"}`;
      let bucket = bucketMap.get(key);
      if (!bucket) {
        bucket = { specs: lod.specs, detailed: lod.detailed, trees: [] };
        bucketMap.set(key, bucket);
      }
      bucket.trees.push(tree);
    }

    // 与 geometry.ts 共用同一宽度/倾斜夹取规则，避免渲染与碰撞包络漂移（专家意见4 三-问题2）。
    const treeWidth = (tree: Tree): number => treeVisualWidth(tree);
    const treeTilt = (tree: Tree): number => treeVisualTilt(tree);

    let trunkIndex = 0;
    for (const tree of allTrees) {
      const s = tree.scale;
      const w = treeWidth(tree);
      const tilt = treeTilt(tree);
      dummy.position.set(tree.x, tree.y, tree.z);
      dummy.rotation.set(tilt * 0.45, 0, tilt);
      dummy.scale.set(s * w, s, s * w);
      dummy.updateMatrix();
      trunks.setMatrixAt(trunkIndex, dummy.matrix);
      trunkIndex += 1;
    }
    trunks.instanceMatrix.needsUpdate = true;
    trunks.castShadow = this.profile.shadows;
    trunks.receiveShadow = this.profile.shadows;
    target.add(trunks);

    bucketMap.forEach((bucket) => {
      const trees = bucket.trees;
      const specs = bucket.specs;
      if (trees.length === 0) return;
      for (const tier of specs) {
        const geo = new THREE.ConeGeometry(tier.radius, tier.height, 6);
        geo.translate(0, tier.base + tier.height / 2, 0);
        const mesh = new THREE.InstancedMesh(geo, canopyMat, trees.length);
        trees.forEach((tree, index) => {
          const s = tree.scale;
          const w = treeWidth(tree);
          const tilt = treeTilt(tree);
          dummy.position.set(tree.x, tree.y, tree.z);
          dummy.rotation.set(tilt * 0.45, tree.tone * Math.PI * 2 + tier.base * 0.21, tilt);
          dummy.scale.set(s * w, s, s * w);
          dummy.updateMatrix();
          mesh.setMatrixAt(index, dummy.matrix);
          color.copy(canopyDeep).lerp(canopyDark, clamp(tree.tone * 1.6, 0, 1));
          color.lerp(canopyLight, 0.2 + 0.45 * tree.tone);
          tierColor.copy(color).lerp(snowDust, clamp(tier.snow + tree.tone * 0.14, 0, 1));
          mesh.setColorAt(index, tierColor);
        });
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.castShadow = this.profile.shadows;
        mesh.receiveShadow = this.profile.shadows;
        target.add(mesh);
      }

      if (this.profile.sceneryDetail) {
        let topTier = specs[0];
        for (const spec of specs) {
          if (spec.base + spec.height > topTier.base + topTier.height) topTier = spec;
        }
        const capGeo = new THREE.ConeGeometry(topTier.radius * 0.62, topTier.height * 0.45, 6);
        const capBase = topTier.base + topTier.height * 0.45;
        capGeo.translate(0, capBase + topTier.height * 0.225, 0);
        const caps = new THREE.InstancedMesh(capGeo, snowCapMat, trees.length);
        trees.forEach((tree, index) => {
          const s = tree.scale;
          const w = treeWidth(tree);
          const tilt = treeTilt(tree);
          dummy.position.set(tree.x, tree.y, tree.z);
          dummy.rotation.set(tilt * 0.45, tree.tone * Math.PI * 2 + 0.52, tilt);
          dummy.scale.set(s * w, s, s * w);
          dummy.updateMatrix();
          caps.setMatrixAt(index, dummy.matrix);
        });
        caps.instanceMatrix.needsUpdate = true;
        caps.castShadow = false;
        caps.receiveShadow = this.profile.shadows;
        target.add(caps);
      }
    });
  }

  private addRocks(world: World): void {
    this.buildRockInstances(world.rocks, this.scene);
    const finishSpecs = finishScenerySpecs(world.seed);
    this.buildRockInstances(finishSpecs.rocks, this.finishSceneryRoot, finishSpecs.mounds);
  }

  private buildRockInstances(baseRocks: Rock[], target: THREE.Object3D, mounds: FinishMound[] = []): void {
    const allRocks = baseRocks;
    if (allRocks.length === 0 && mounds.length === 0) return;
    const geos = [
      new THREE.IcosahedronGeometry(1, 0),
      new THREE.DodecahedronGeometry(1, 0),
      new THREE.IcosahedronGeometry(1, 1),
    ];
    const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.instanceBase), flatShading: true, roughness: 0.95 });
    const capGeo = this.profile.sceneryDetail ? new THREE.IcosahedronGeometry(1, 0) : null;
    const capMat = capGeo
      ? new THREE.MeshStandardMaterial({ color: new THREE.Color(STYLE.rockSnowCap), flatShading: true, roughness: 0.9 })
      : null;
    if (capMat) this.snowCapMaterials.push({ material: capMat, base: STYLE.rockSnowCap });
    const caps = capGeo && capMat ? new THREE.InstancedMesh(capGeo, capMat, allRocks.length) : null;
    const rockDark = new THREE.Color(STYLE.rockDark);
    const rockLight = new THREE.Color(STYLE.rockLight);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const buckets: Rock[][] = geos.map(() => []);
    for (const rock of allRocks) buckets[rockVariantIndex(rock)].push(rock);
    let capIndex = 0;
    buckets.forEach((rocks, variantIndex) => {
      if (rocks.length === 0) return;
      const mesh = new THREE.InstancedMesh(geos[variantIndex], mat, rocks.length);
      const capScale = variantIndex === 1 ? 0.95 : variantIndex === 2 ? 0.58 : 0.78;
      rocks.forEach((rock, index) => {
        const rockGeo = rockGeometry(rock);
        dummy.position.set(rock.x, rockGeo.centerY, rock.z);
        dummy.rotation.set(rock.tone * 2 + variantIndex * 0.7, rock.rot, rock.tone + variantIndex * 0.4);
        dummy.scale.set(
          rock.radius * ROCK_RADIUS_X_FACTOR,
          rock.radius * ROCK_HALF_HEIGHT_FACTOR * rock.scale,
          rock.radius * ROCK_RADIUS_Z_FACTOR,
        );
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
        color.copy(rockDark).lerp(rockLight, rock.tone);
        mesh.setColorAt(index, color);

        if (caps) {
          const coverage = rockSnowCoverage(rock);
          const effectiveCap = capScale * coverage;
          dummy.position.set(rock.x, rockGeo.centerY + rockGeo.halfHeight * (0.5 + effectiveCap * 0.16), rock.z);
          dummy.rotation.set(0, rock.rot + rock.tone, 0);
          dummy.scale.set(
            rock.radius * ROCK_RADIUS_X_FACTOR * effectiveCap,
            rockGeo.halfHeight * (0.2 + 0.18 * coverage),
            rock.radius * ROCK_RADIUS_Z_FACTOR * effectiveCap,
          );
          dummy.updateMatrix();
          caps.setMatrixAt(capIndex, dummy.matrix);
          capIndex += 1;
        }
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.castShadow = this.profile.shadows;
      mesh.receiveShadow = this.profile.shadows;
      target.add(mesh);
    });
    if (caps) {
      caps.instanceMatrix.needsUpdate = true;
      caps.castShadow = false;
      caps.receiveShadow = this.profile.shadows;
      target.add(caps);
    }
    // 终点周围程序化雪堆：低矮雪包/积雪堆，丰富终点环境层次（视觉-only）。
    if (mounds.length > 0) {
      const moundGeo = new THREE.DodecahedronGeometry(1, 0);
      const moundMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(STYLE.terrainSnowBank),
        flatShading: true,
        roughness: 0.88,
      });
      const moundMesh = new THREE.InstancedMesh(moundGeo, moundMat, mounds.length);
      mounds.forEach((mound, index) => {
        dummy.position.set(mound.x, mound.y, mound.z);
        dummy.rotation.set(0, mound.tone * Math.PI * 2, 0);
        dummy.scale.set(mound.rx, mound.ry, mound.rz);
        dummy.updateMatrix();
        moundMesh.setMatrixAt(index, dummy.matrix);
      });
      moundMesh.instanceMatrix.needsUpdate = true;
      moundMesh.castShadow = this.profile.shadows;
      moundMesh.receiveShadow = this.profile.shadows;
      target.add(moundMesh);
    }
  }

  /** 终点门（视觉-only）：两根立柱 + 横梁/横幅，填补终点镜头构图并为终点提供空间锚点。 */
  private addFinishGate(): void {
    const spec = finishGateSpec();
    const group = new THREE.Group();
    group.name = "finish-gate";
    const poleGeo = new THREE.CylinderGeometry(0.22, 0.3, spec.poleHeight, 8);
    const poleMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(STYLE.markerBlue),
      roughness: 0.7,
      flatShading: true,
    });
    const bannerGeo = new THREE.BoxGeometry(spec.halfSpan * 2 + 0.8, spec.bannerTop - spec.bannerBottom, 0.5);
    const bannerTexture = createFinishBannerTexture();
    const bannerMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(bannerTexture ? "#ffffff" : STYLE.markerRed),
      map: bannerTexture ?? undefined,
      roughness: 0.65,
      flatShading: true,
    });
    const trimGeo = new THREE.BoxGeometry(spec.halfSpan * 2 + 1.0, 0.18, 0.6);
    const trimMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(STYLE.markerFlag),
      roughness: 0.6,
      flatShading: true,
    });
    const pennantGeo = new THREE.BoxGeometry(FINISH_PENNANT_WIDTH, FINISH_PENNANT_HEIGHT, FINISH_PENNANT_DEPTH);
    for (const side of [-1, 1]) {
      const x = side * spec.halfSpan;
      const ground = heightAt(x, spec.z);
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(x, ground + spec.poleHeight / 2, spec.z);
      pole.castShadow = this.profile.shadows;
      group.add(pole);
      // 杆顶小旗（棋格与横幅同贴图）：挂在立柱顶段内侧，整体高度不超过立柱高度，避免抬高终点门遮挡上半画面。
      const pennant = new THREE.Mesh(pennantGeo, bannerMat);
      pennant.position.set(x - side * FINISH_PENNANT_INSET, ground + spec.poleHeight - FINISH_PENNANT_DROP, spec.z);
      pennant.rotation.y = side * FINISH_PENNANT_YAW;
      pennant.castShadow = this.profile.shadows;
      group.add(pennant);
    }
    const groundCenter = heightAt(0, spec.z);
    const banner = new THREE.Mesh(bannerGeo, bannerMat);
    banner.position.set(0, groundCenter + (spec.bannerBottom + spec.bannerTop) / 2, spec.z);
    banner.castShadow = this.profile.shadows;
    group.add(banner);
    for (const y of [spec.bannerBottom, spec.bannerTop]) {
      const trim = new THREE.Mesh(trimGeo, trimMat);
      trim.position.set(0, groundCenter + y, spec.z);
      group.add(trim);
    }
    // 终点雪面棋盘格线：按高度场分列贴合地形，让低角度终点机位也有清晰终点标记。
    const lineData = finishLineStripData(spec, heightAt);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute("position", new THREE.BufferAttribute(lineData.positions, 3));
    lineGeo.setAttribute("uv", new THREE.BufferAttribute(lineData.uvs, 2));
    lineGeo.setIndex(new THREE.BufferAttribute(lineData.indices, 1));
    lineGeo.computeVertexNormals();
    const lineTexture = createFinishBannerTexture(FINISH_LINE_CHECKERS, 1);
    const lineMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(lineTexture ? "#ffffff" : STYLE.markerFlag),
      map: lineTexture ?? undefined,
      roughness: 0.82,
      metalness: 0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const finishLine = new THREE.Mesh(lineGeo, lineMat);
    finishLine.name = "finish-line";
    finishLine.receiveShadow = this.profile.shadows;
    group.add(finishLine);
    this.finishSceneryRoot.add(group);
  }

  /** 雪道两侧裸露岩壁与小型雪堆（专家意见 #3）：固定种子布置，仅渲染层，不参与碰撞。 */
  private addExtraScenery(world: World): void {
    const { walls, mounds } = sceneryExtraSpecs(world.seed);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    if (walls.length > 0) {
      const wallGeo = new THREE.DodecahedronGeometry(1, 0);
      const wallMat = new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 0.95 });
      const wallMesh = new THREE.InstancedMesh(wallGeo, wallMat, walls.length);
      wallMesh.name = "rock-walls";
      const rockDark = new THREE.Color(STYLE.rockDark);
      const rockLight = new THREE.Color(STYLE.rockLight);
      walls.forEach((wall, index) => {
        dummy.position.set(wall.x, wall.y + wall.sy * 0.35, wall.z);
        dummy.rotation.set(wall.tone * 0.8, wall.rot, wall.tone * 0.5);
        dummy.scale.set(wall.sx, wall.sy, wall.sz);
        dummy.updateMatrix();
        wallMesh.setMatrixAt(index, dummy.matrix);
        color.copy(rockDark).lerp(rockLight, wall.tone);
        wallMesh.setColorAt(index, color);
      });
      wallMesh.instanceMatrix.needsUpdate = true;
      if (wallMesh.instanceColor) wallMesh.instanceColor.needsUpdate = true;
      wallMesh.castShadow = this.profile.shadows;
      wallMesh.receiveShadow = this.profile.shadows;
      this.scene.add(wallMesh);
    }
    if (mounds.length > 0) {
      const moundGeo = new THREE.IcosahedronGeometry(1, 1);
      const moundMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(STYLE.terrainSnowLight),
        flatShading: true,
        roughness: 0.88,
      });
      this.terrainMaterials.push(moundMat);
      const moundMesh = new THREE.InstancedMesh(moundGeo, moundMat, mounds.length);
      moundMesh.name = "snow-mounds";
      mounds.forEach((mound, index) => {
        dummy.position.set(mound.x, mound.y + mound.sy * 0.25, mound.z);
        dummy.rotation.set(0, mound.rot, 0);
        dummy.scale.set(mound.sx, mound.sy, mound.sz);
        dummy.updateMatrix();
        moundMesh.setMatrixAt(index, dummy.matrix);
      });
      moundMesh.instanceMatrix.needsUpdate = true;
      moundMesh.castShadow = this.profile.shadows;
      moundMesh.receiveShadow = this.profile.shadows;
      this.scene.add(moundMesh);
    }
  }

  /**
   * 程序化跳台（专家意见2 三-3）：箱体甲板 + 橙色饰条/护栏改为压雪成型的雪面曲面，
   * 前段平缓、中段弧形抬升、尾段上翘，两侧为积雪切面与雪脊轮廓，表面沿用雪地材质。
   * 只改渲染几何：跳台触发半径、kick 与跳跃物理不变；跳台沿滚落线（+z）摆放，唇口朝下坡。
   */
  private addRamps(world: World): void {
    const terrainMat = this.terrainMaterials[0];
    const snowMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.9,
      metalness: 0,
      normalMap: terrainMat?.normalMap ?? null,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: terrainMat?.roughnessMap ?? null,
      side: THREE.DoubleSide,
    });
    // 跳台雪面复用与地形一致的宏观雪包/两侧雪堆/压雪粗糙度 Shader，避免跳台与周围雪地质感脱节。
    applyTerrainSnowShader(snowMat);
    this.terrainMaterials.push(snowMat);
    for (const ramp of world.ramps) {
      const data = rampSurfaceData(
        { x: ramp.x, z: ramp.z },
        heightAt,
        {
          width: RAMP_WIDTH,
          length: RAMP_LENGTH,
          kick: ramp.kick,
          rows: RAMP_ROWS,
          rimHeight: RAMP_RIM_HEIGHT,
          rimWidth: RAMP_RIM_WIDTH,
          skirt: RAMP_SKIRT,
        },
      );
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(data.colors, 3));
      geo.setAttribute("uv", new THREE.BufferAttribute(data.uvs, 2));
      geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
      geo.computeVertexNormals();
      const kicker = new THREE.Mesh(geo, snowMat);
      kicker.name = `ramp-${ramp.id}`;
      kicker.castShadow = this.profile.shadows;
      kicker.receiveShadow = this.profile.shadows;
      this.scene.add(kicker);
    }

    // 入口标记（保留）：所有跳台起点两侧旗杆/旗面共用两套 InstancedMesh（原每跳台 4 个独立 Mesh）。
    const entryCount = world.ramps.length * 2;
    if (entryCount > 0) {
      const entryPoleGeo = new THREE.BoxGeometry(0.1, 2.2, 0.1);
      const entryFlagGeo = new THREE.BoxGeometry(0.4, 0.28, 0.05);
      const entryMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(STYLE.markerFlag),
        flatShading: true,
        roughness: 0.6,
      });
      const entryPoles = new THREE.InstancedMesh(entryPoleGeo, entryMat, entryCount);
      entryPoles.name = "ramp-entry-poles";
      const entryFlags = new THREE.InstancedMesh(entryFlagGeo, entryMat, entryCount);
      entryFlags.name = "ramp-entry-flags";
      const dummy = new THREE.Object3D();
      let entryIndex = 0;
      for (const ramp of world.ramps) {
        for (const side of [-1, 1] as const) {
          const localX = side * (RAMP_WIDTH / 2 + 0.2);
          const localZ = -RAMP_LENGTH / 2 - 0.1;
          const wx = ramp.x + localX;
          const wz = ramp.z + localZ;
          const ground = heightAt(wx, wz);
          dummy.position.set(wx, ground + 1.1, wz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          entryPoles.setMatrixAt(entryIndex, dummy.matrix);
          dummy.position.set(wx - side * 0.24, ground + 2.05, wz);
          dummy.rotation.set(0, side * 0.35, 0);
          dummy.updateMatrix();
          entryFlags.setMatrixAt(entryIndex, dummy.matrix);
          entryIndex += 1;
        }
      }
      entryPoles.instanceMatrix.needsUpdate = true;
      entryFlags.instanceMatrix.needsUpdate = true;
      entryPoles.castShadow = this.profile.shadows;
      entryFlags.castShadow = this.profile.shadows;
      entryPoles.receiveShadow = this.profile.shadows;
      entryFlags.receiveShadow = this.profile.shadows;
      this.scene.add(entryPoles, entryFlags);
    }

    // 安全网：所有跳台共用两套 InstancedMesh（立柱/网面），避免每个立柱单独 draw call；贴地采样 heightAt。
    const netLayout = rampSafetyNetLayout();
    if (world.ramps.length > 0 && netLayout.posts.length > 0 && netLayout.panels.length > 0) {
      const postGeo = new THREE.BoxGeometry(RAMP_NET_POST_SIZE, RAMP_NET_POST_HEIGHT, RAMP_NET_POST_SIZE);
      const postMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(STYLE.markerFlag),
        roughness: 0.6,
        flatShading: true,
      });
      const netGeo = new THREE.PlaneGeometry(1, 1);
      const netTexture = createSafetyNetTexture();
      const netMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(netTexture ? "#ffffff" : STYLE.markerRed),
        map: netTexture ?? undefined,
        roughness: 0.86,
        flatShading: true,
        transparent: true,
        opacity: netTexture ? 0.95 : 0.42,
        alphaTest: netTexture ? 0.35 : 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const postMesh = new THREE.InstancedMesh(postGeo, postMat, world.ramps.length * netLayout.posts.length);
      postMesh.name = "ramp-safety-posts";
      const netMesh = new THREE.InstancedMesh(netGeo, netMat, world.ramps.length * netLayout.panels.length);
      netMesh.name = "ramp-safety-nets";
      netMesh.renderOrder = 1;
      const dummy = new THREE.Object3D();
      let postIndex = 0;
      let panelIndex = 0;
      for (const ramp of world.ramps) {
        for (const post of netLayout.posts) {
          const wx = ramp.x + post.x;
          const wz = ramp.z + post.z;
          dummy.position.set(wx, heightAt(wx, wz) + post.height / 2 + 0.05, wz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          postMesh.setMatrixAt(postIndex, dummy.matrix);
          postIndex += 1;
        }
        for (const panel of netLayout.panels) {
          const wx = ramp.x + panel.x;
          const wz = ramp.z + panel.z;
          dummy.position.set(wx, heightAt(wx, wz) + panel.height / 2 + 0.08, wz);
          dummy.rotation.set(0, Math.PI / 2, 0);
          dummy.scale.set(panel.width, panel.height, 1);
          dummy.updateMatrix();
          netMesh.setMatrixAt(panelIndex, dummy.matrix);
          panelIndex += 1;
        }
      }
      postMesh.instanceMatrix.needsUpdate = true;
      netMesh.instanceMatrix.needsUpdate = true;
      postMesh.castShadow = this.profile.shadows;
      postMesh.receiveShadow = this.profile.shadows;
      netMesh.castShadow = false;
      netMesh.receiveShadow = false;
      this.scene.add(postMesh, netMesh);
    }
  }

  private buildSkier(body: THREE.Group): void {
    // 材质：平滑着色 + PBR 对比（织物哑光绒面 / 头盔清漆 / 镜片金属反光 / 雪杖金属），
    // 取代旧版 flatShading 圆柱与方块的"拼接积木"观感。
    const specs = SKIER_MATERIAL_SPECS;
    const skiMat = makeSkierMaterial(specs.ski);
    const jacketMat = makeSkierMaterial(specs.jacket);
    const trimMat = makeSkierMaterial(specs.trim);
    const zipMat = makeSkierMaterial(specs.zip);
    const pantsMat = makeSkierMaterial(specs.pants);
    const kneePadMat = makeSkierMaterial(specs.kneePad);
    const helmetMat = makeSkierMaterial(specs.helmet);
    const goggleMat = makeSkierMaterial(specs.goggleFrame);
    const lensMat = makeSkierMaterial(specs.goggleLens);
    lensMat.emissive = new THREE.Color(STYLE.skierGoggleLens).multiplyScalar(0.22);
    const poleMat = makeSkierMaterial(specs.pole);
    const gripMat = makeSkierMaterial(specs.grip);
    const gloveMat = makeSkierMaterial(specs.glove);
    const bootMat = makeSkierMaterial(specs.boot);
    const packMat = makeSkierMaterial(specs.backpack);
    const hardwareMat = makeSkierMaterial(specs.hardware);

    // 服装纹理与户外反射（专家意见3 五）：极细织物法线/粗糙度；镜片/头盔/雪板/金属件增强环境反射。
    const fabric = createFabricWeaveTextures(2);
    for (const mat of [jacketMat, trimMat, pantsMat, packMat, gloveMat]) {
      mat.normalMap = fabric.normal;
      mat.normalScale = new THREE.Vector2(0.32, 0.32);
      mat.roughnessMap = fabric.roughness;
    }
    lensMat.envMapIntensity = 3.4;
    const lensPhysical = lensMat as THREE.MeshPhysicalMaterial;
    lensPhysical.iridescence = 0.35;
    lensPhysical.iridescenceIOR = 1.35;
    lensPhysical.iridescenceThicknessRange = [140, 380];
    helmetMat.envMapIntensity = 1.9;
    skiMat.envMapIntensity = 1.5;
    hardwareMat.envMapIntensity = 2.1;
    zipMat.envMapIntensity = 1.4;
    poleMat.envMapIntensity = 1.5;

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

    // —— 双板：平滑放样雪板（侧切板腰、连续上翘板头、双条涂装）+ 圆角金属固定器 + 成型雪靴/鞋扣/侧拉片 ——
    const skiGeo = createSkiGeometry();
    const bootGeo = createBootGeometry();
    const binding = skiBindingSpec();
    const buckleGeo = new THREE.CylinderGeometry(0.019, 0.019, 0.235, 10);
    const bootTabGeo = roundedPanelGeometry(0.028, 0.075, 0.15, 0.012, 0.006);
    const toeHousingGeo = roundedPanelGeometry(0.19, 0.062, 0.13, 0.03, 0.014);
    const heelHousingGeo = roundedPanelGeometry(0.19, 0.075, 0.12, 0.03, 0.014);
    const leverGeo = roundedPanelGeometry(0.07, 0.028, 0.11, 0.012, 0.008);
    // 板面装饰（拉长条纹 + 板尾色块）与两侧金属板刃（专家意见3 五-4）。
    const noseDecalGeo = roundedPanelGeometry(0.07, 0.36, 0.005, 0.03, 0.0015);
    const tailDecalGeo = roundedPanelGeometry(0.11, 0.14, 0.005, 0.02, 0.0015);
    const skiTopY = (z: number): number => {
      const section = skiSectionAt(z);
      return SKI_CENTER_Y + section.lift + section.thickness * 0.5;
    };
    const skiEdgeGeos = [createSkiEdgeGeometry(-1), createSkiEdgeGeometry(1)];
    const skiPivots: THREE.Group[] = [];
    for (const side of [-1, 1]) {
      const ski = new THREE.Group();
      ski.position.set(side * 0.3, 0, 0);
      body.add(ski);
      add(ski, skiGeo, skiMat, 0, 0, 0);
      add(ski, skiEdgeGeos[0], hardwareMat, 0, 0, 0);
      add(ski, skiEdgeGeos[1], hardwareMat, 0, 0, 0);
      add(ski, noseDecalGeo, trimMat, 0, skiTopY(0.5) + 0.002, 0.5, -Math.PI / 2, 0, 0);
      add(ski, tailDecalGeo, zipMat, 0, skiTopY(-0.72) + 0.002, -0.72, -Math.PI / 2, 0, 0);
      add(ski, toeHousingGeo, hardwareMat, 0, 0.095, binding.toeZ + 0.055);
      add(ski, heelHousingGeo, hardwareMat, 0, 0.102, binding.heelZ - 0.055);
      add(ski, leverGeo, packMat, 0, binding.leverY, binding.heelZ - 0.105, -0.55, 0, 0);
      add(ski, bootGeo, bootMat, 0, 0.058, -0.02);
      add(ski, buckleGeo, hardwareMat, 0, 0.058 + 0.29, -0.02 + 0.05, 0, 0, Math.PI / 2);
      add(ski, buckleGeo, hardwareMat, 0, 0.058 + 0.39, -0.02 - 0.045, 0, 0, Math.PI / 2);
      for (const tabSide of [-1, 1]) {
        add(ski, bootTabGeo, trimMat, tabSide * 0.104, 0.058 + 0.355, -0.02 - 0.055);
      }
      skiPivots.push(ski);
    }
    this.skiLeft = skiPivots[0];
    this.skiRight = skiPivots[1];

    // —— 腿：平滑旋转体锥形大腿/小腿 + 球形膝关节/护膝，髋部枢轴保留用于收腿/落地缓冲 ——
    const legPivots: THREE.Group[] = [];
    const thighGeo = taperedLimbGeometry(0.156, 0.125, 0.49, 14);
    const shinGeo = taperedLimbGeometry(0.122, 0.095, 0.31, 14);
    const kneeGeo = new THREE.SphereGeometry(0.124, 16, 12);
    const kneePadGeo = new THREE.SphereGeometry(0.1, 16, 12);
    for (const side of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(side * 0.25, 1.05, -0.2);
      body.add(leg);
      add(leg, thighGeo, pantsMat, 0, 0, 0, 0.548, 0, 0);
      add(leg, kneeGeo, pantsMat, side * 0.005, -0.418, 0.255);
      const pad = add(leg, kneePadGeo, kneePadMat, side * 0.005, -0.378, 0.319, 0.548, 0, 0);
      pad.scale.set(0.86, 1.05, 0.55);
      add(leg, shinGeo, pantsMat, side * 0.005, -0.418, 0.255, -0.559, 0, 0);
      // 雪裤外侧接缝（专家意见3 五-2）：沿大腿外侧轮廓的细缝线，随腿一起摆动。
      const pantSeamPoints: THREE.Vector3[] = [];
      for (let i = 0; i <= 6; i++) {
        const t = i / 6;
        const y = -0.06 - 0.36 * t;
        const radius = 0.156 + (0.125 - 0.156) * t + Math.sin(Math.PI * t) * 0.125 * 0.06;
        pantSeamPoints.push(new THREE.Vector3(side * (radius + 0.004), y, 0));
      }
      add(
        leg,
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pantSeamPoints), 12, 0.006, 5),
        kneePadMat,
        0,
        0,
        0,
        0.548,
        0,
        0,
      );
      legPivots.push(leg);
    }
    this.legLeft = legPivots[0];
    this.legRight = legPivots[1];

    // —— 骨盆：圆润椭球 + 腰带环，与上衣下摆自然衔接 ——
    const pelvis = add(body, new THREE.SphereGeometry(0.32, 20, 14), pantsMat, 0, 1.03, -0.17);
    pelvis.scale.set(1, 0.64, 0.76);
    const waistband = add(body, new THREE.TorusGeometry(0.305, 0.032, 8, 24), kneePadMat, 0, 1.12, -0.16, Math.PI / 2, 0, 0);
    waistband.scale.set(1, 0.76, 1);

    // —— 躯干：旋转体雪服（下摆微张/胸口饱满/肩部圆收）+ 胸条/立领/兜帽/拉链 + 背包 ——
    const torso = new THREE.Group();
    torso.position.set(0, 1.32, -0.1);
    body.add(torso);
    add(torso, createTorsoGeometry(), jacketMat, 0, 0, 0);
    add(torso, createTorsoBandGeometry(0.09, 0.18), trimMat, 0, 0, 0);
    const collar = add(torso, new THREE.TorusGeometry(0.155, 0.052, 10, 22), trimMat, 0, 0.462, 0.01, Math.PI / 2, 0, 0);
    collar.scale.set(1, 0.78, 1);
    const hood = add(torso, new THREE.SphereGeometry(0.2, 18, 12), jacketMat, 0, 0.345, -0.185, -0.32, 0, 0);
    hood.scale.set(1.08, 0.62, 0.72);
    const zipPoints: THREE.Vector3[] = [];
    for (let i = 0; i <= 12; i++) {
      const y = -0.44 + (0.88 * i) / 12;
      zipPoints.push(new THREE.Vector3(0, y, torsoRadiusAt(y) * 0.68 + 0.004));
    }
    add(torso, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(zipPoints), 24, 0.011, 6), zipMat, 0, 0, 0);
    // 拉链头（专家意见3 五-2）：领口下方金属拉片。
    const zipPull = add(torso, roundedPanelGeometry(0.03, 0.06, 0.014, 0.006, 0.004), hardwareMat, 0, 0.33, torsoRadiusAt(0.33) * 0.68 + 0.012);
    zipPull.rotation.x = 0.18;

    // 服装结构（专家意见3 五-2）：肩部拼接线（前后各两条）+ 两侧口袋嵌线。
    const torsoSurface = (y: number, angle: number, lift = 0.004): THREE.Vector3 => {
      const r = torsoRadiusAt(y) + lift;
      return new THREE.Vector3(Math.sin(angle) * r, y, Math.cos(angle) * r * 0.68);
    };
    for (const side of [-1, 1]) {
      for (const front of [1, -1]) {
        const points: THREE.Vector3[] = [];
        for (let i = 0; i <= 5; i++) {
          const t = i / 5;
          const y = 0.43 - 0.23 * t;
          const angle = side * (0.5 + 0.85 * t);
          const point = torsoSurface(y, angle, 0.006);
          if (front < 0) point.z = -point.z;
          points.push(point);
        }
        add(torso, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 12, 0.0055, 5), trimMat, 0, 0, 0);
      }
      const pocketAngle = side * 0.78;
      const pocketR = torsoRadiusAt(-0.2) + 0.012;
      add(
        torso,
        roundedPanelGeometry(0.16, 0.035, 0.022, 0.014, 0.006),
        trimMat,
        Math.sin(pocketAngle) * pocketR,
        -0.2,
        Math.cos(pocketAngle) * pocketR * 0.68,
        0,
        pocketAngle,
        0,
      );
    }

    // 背包：圆角主包 + 浅色顶盖 + 外袋/拉链 + 双肩带（Tube 贴合肩胸曲面）。
    // 包体挂在 packGroup（枢轴在肩背）上，压刃/落地时相对雪服轻微跟随（专家意见3 五-5）。
    const pack = new THREE.Group();
    pack.position.set(0, 0.28, -0.15);
    torso.add(pack);
    add(pack, roundedPanelGeometry(0.44, 0.56, 0.22, 0.11, 0.05), packMat, 0, -0.24, -0.205);
    add(pack, roundedPanelGeometry(0.38, 0.16, 0.2, 0.07, 0.035), pantsMat, 0, -0.025, -0.205);
    add(pack, roundedPanelGeometry(0.3, 0.22, 0.075, 0.06, 0.022), kneePadMat, 0, -0.38, -0.32);
    add(pack, roundedPanelGeometry(0.2, 0.02, 0.02, 0.008, 0.005), trimMat, 0, -0.3, -0.358);
    this.packGroup = pack;
    for (const side of [-1, 1]) {
      const strapCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.15, 0.29, -0.32),
        new THREE.Vector3(side * 0.178, 0.41, -0.14),
        new THREE.Vector3(side * 0.19, 0.448, 0.04),
        new THREE.Vector3(side * 0.182, 0.33, 0.2),
        new THREE.Vector3(side * 0.165, 0.14, 0.252),
        new THREE.Vector3(side * 0.185, -0.08, 0.222),
        new THREE.Vector3(side * 0.215, -0.24, 0.1),
      ]);
      add(torso, new THREE.TubeGeometry(strapCurve, 26, 0.026, 7), kneePadMat, 0, 0, 0);
    }
    this.torsoGroup = torso;

    // —— 头颈：清漆头盔 + 顶部撞色脊线 + 环绕式护目镜（弧形镜框/镜片/头带）+ 耳罩/护颈/下巴托 ——
    const head = new THREE.Group();
    head.position.set(0, 0.63, 0.16);
    torso.add(head);
    const helmet = add(head, new THREE.SphereGeometry(0.295, 30, 22), helmetMat, 0, 0, 0);
    helmet.scale.set(1, 0.95, 1.06);
    const crestArc = Math.PI * 0.84;
    const crestGeo = new THREE.TorusGeometry(0.268, 0.022, 8, 28, crestArc);
    crestGeo.rotateZ(Math.PI / 2 - crestArc / 2);
    crestGeo.rotateY(Math.PI / 2);
    add(head, crestGeo, trimMat, 0, 0.012, 0);
    const goggleFrameGeo = new THREE.CylinderGeometry(0.31, 0.31, 0.17, 30, 1, true, -1.12, 2.24);
    const goggleFrameMesh = add(head, goggleFrameGeo, goggleMat, 0, 0.01, 0);
    goggleFrameMesh.scale.set(1, 1, 1.04);
    const goggleLensGeo = new THREE.CylinderGeometry(0.318, 0.318, 0.12, 30, 1, true, -1.0, 2.0);
    const goggleLensMesh = add(head, goggleLensGeo, lensMat, 0, 0.012, 0);
    goggleLensMesh.scale.set(1, 1, 1.04);
    const strapArc = Math.PI * 1.35;
    const strapGeo = new THREE.TorusGeometry(0.296, 0.026, 8, 34, strapArc);
    strapGeo.rotateX(Math.PI / 2);
    strapGeo.rotateY(strapArc / 2 - Math.PI * 1.5);
    add(head, strapGeo, goggleMat, 0, 0.01, 0).scale.set(1, 1, 1.05);
    // 头带后扣：头盔后侧小调节扣，明确护目镜带的收束点。
    add(head, roundedPanelGeometry(0.11, 0.06, 0.028, 0.016, 0.008), goggleMat, 0, 0.01, -0.332);
    add(head, roundedPanelGeometry(0.064, 0.028, 0.012, 0.008, 0.004), trimMat, 0, 0.01, -0.35);
    const clipGeo = roundedPanelGeometry(0.032, 0.075, 0.042, 0.012, 0.008);
    for (const side of [-1, 1]) {
      add(head, clipGeo, trimMat, side * 0.282, 0.01, 0.132, 0, side * 1.12, 0);
      const earPad = add(head, new THREE.SphereGeometry(0.095, 16, 12), goggleMat, side * 0.272, -0.055, -0.005);
      earPad.scale.set(0.42, 1.05, 0.92);
    }
    const gaiter = add(head, new THREE.CylinderGeometry(0.148, 0.19, 0.19, 20), pantsMat, 0, -0.205, 0.015);
    gaiter.scale.set(1, 1, 0.86);
    const chinGuard = add(head, new THREE.SphereGeometry(0.09, 16, 12), goggleMat, 0, -0.15, 0.17);
    chinGuard.scale.set(1.25, 0.62, 0.8);
    this.headGroup = head;

    // —— 手臂：球形肩/肘关节 + 锥形上臂/前臂 + 袖口 + 手套（带拇指）+ 雪杖（握把/雪轮/腕带） ——
    const shoulderGeo = new THREE.SphereGeometry(0.132, 18, 14);
    const upperArmGeo = taperedLimbGeometry(0.112, 0.088, 0.46, 14);
    const elbowGeo = new THREE.SphereGeometry(0.09, 16, 12);
    const forearmGeo = taperedLimbGeometry(0.088, 0.068, 0.41, 14);
    const cuffGeo = new THREE.TorusGeometry(0.072, 0.024, 8, 16);
    const gloveGeo = new THREE.SphereGeometry(0.102, 18, 14);
    const thumbGeo = new THREE.SphereGeometry(0.05, 12, 10);
    const shaftGeo = new THREE.CylinderGeometry(0.016, 0.021, 1.15, 10);
    const gripGeo = taperedLimbGeometry(0.03, 0.026, 0.17, 10);
    const basketGeo = new THREE.TorusGeometry(0.062, 0.013, 6, 16);
    const basketDiscGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.012, 16);
    const poleStrapGeo = new THREE.TorusGeometry(0.04, 0.01, 6, 10);
    const arms: THREE.Group[] = [];
    const forearms: THREE.Group[] = [];
    for (const side of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(side * 0.455, 0.08, 0.1);
      arm.rotation.z = side * 0.28;
      torso.add(arm);
      const shoulder = add(arm, shoulderGeo, jacketMat, 0, 0, 0);
      shoulder.scale.set(1.06, 0.8, 1);
      add(arm, upperArmGeo, jacketMat, 0, 0, 0, 0.42, 0, 0);
      const elbow = { y: -0.46 * Math.cos(0.42), z: 0.46 * Math.sin(0.42) };
      add(arm, elbowGeo, jacketMat, 0, elbow.y, elbow.z);
      const forearm = new THREE.Group();
      forearm.position.set(0, elbow.y, elbow.z);
      forearm.rotation.x = -0.75;
      arm.add(forearm);
      add(forearm, forearmGeo, jacketMat, 0, 0, 0);
      add(forearm, cuffGeo, trimMat, 0, -0.33, 0, Math.PI / 2, 0, 0);
      add(forearm, new THREE.TorusGeometry(0.064, 0.012, 6, 14), zipMat, 0, -0.385, 0, Math.PI / 2, 0, 0);
      const glove = add(forearm, gloveGeo, gloveMat, 0, -0.43, 0.015);
      glove.scale.set(0.86, 0.92, 1.18);
      const thumb = add(forearm, thumbGeo, gloveMat, side * -0.07, -0.4, 0.075, 0.4, 0, 0);
      thumb.scale.set(0.72, 0.85, 1.05);
      const pole = new THREE.Group();
      pole.position.set(0, -0.53, 0.05);
      pole.rotation.x = 1.15;
      forearm.add(pole);
      add(pole, shaftGeo, poleMat, 0, 0, 0);
      add(pole, gripGeo, gripMat, 0, 0.56, 0);
      add(pole, basketGeo, gripMat, 0, -0.4, 0, Math.PI / 2, 0, 0);
      add(pole, basketDiscGeo, gripMat, 0, -0.4, 0);
      add(pole, poleStrapGeo, trimMat, 0.042, 0.41, 0, Math.PI / 2, 0, 0);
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
      this.plantSide = -1;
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
        this.plantSide = polePlantSide(this.prevEdge, state.edge);
      }
      this.plantTimer = Math.max(0, this.plantTimer - safeDt);
      this.prevEdge = state.edge;
    }
    const landingCompression = landingCompressionForTimer(this.landingTimer);
    const pose = poseTargets(state, this.poseTime, landingCompression);
    const follow = riderSecondaryMotion(state.edge, state.grounded, landingCompression);
    const plant = this.plantTimer > 0 ? Math.sin(Math.PI * (1 - this.plantTimer / 0.18)) : 0;
    const landingScale = landingScaleForTimer(this.landingTimer);
    const targetScaleY = Math.min(pose.scaleY, landingScale);
    const armPlant = plant * 0.55;
    const armPlantL = this.plantSide < 0 ? armPlant : 0;
    const armPlantR = this.plantSide > 0 ? armPlant : 0;
    if (snap) {
      this.playerBody.rotation.z = pose.lean;
      this.playerBody.rotation.x = pose.pitch;
      this.playerBody.scale.y = targetScaleY;
      this.skiLeft.rotation.z = pose.skiRoll;
      this.skiRight.rotation.z = pose.skiRoll;
      this.torsoGroup.rotation.x = pose.torsoPitch;
      this.torsoGroup.rotation.z = pose.upperLean;
      this.torsoGroup.rotation.y = follow.jacketRoll;
      this.packGroup.rotation.z = follow.packRoll;
      this.packGroup.rotation.x = follow.packPitch;
      this.headGroup.rotation.x = pose.headPitch;
      this.armLeft.rotation.x = pose.armL - armPlantL;
      this.armRight.rotation.x = pose.armR - armPlantR;
      this.forearmLeft.rotation.x = pose.forearmL - armPlantL * 0.6;
      this.forearmRight.rotation.x = pose.forearmR - armPlantR * 0.6;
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
      this.torsoGroup.rotation.y = damp(this.torsoGroup.rotation.y, follow.jacketRoll, 10, k);
      this.packGroup.rotation.z = damp(this.packGroup.rotation.z, follow.packRoll, 9, k);
      this.packGroup.rotation.x = damp(this.packGroup.rotation.x, follow.packPitch, 9, k);
      this.headGroup.rotation.x = damp(this.headGroup.rotation.x, pose.headPitch, 10, k);
      this.armLeft.rotation.x = damp(this.armLeft.rotation.x, pose.armL - armPlantL, 12, k);
      this.armRight.rotation.x = damp(this.armRight.rotation.x, pose.armR - armPlantR, 12, k);
      this.forearmLeft.rotation.x = damp(this.forearmLeft.rotation.x, pose.forearmL - armPlantL * 0.6, 12, k);
      this.forearmRight.rotation.x = damp(this.forearmRight.rotation.x, pose.forearmR - armPlantR * 0.6, 12, k);
      this.legLeft.rotation.x = damp(this.legLeft.rotation.x, pose.legL, 12, k);
      this.legRight.rotation.x = damp(this.legRight.rotation.x, pose.legR, 12, k);
    }
  }

  private dropTrailSegment(sample: TrailSample, elapsed: number): void {
    const rx = Math.cos(sample.heading);
    const rz = -Math.sin(sample.heading);
    const width = trailWidthForEdge(sample.edge);
    for (const side of [-1, 1]) {
      const x = sample.x + rx * side * TRAIL_OFFSET;
      const z = sample.z + rz * side * TRAIL_OFFSET;
      const y = heightAt(x, z) + 0.035;
      const n = normalAt(x, z, 1);
      const dummy = this.trailDummy;
      dummy.position.set(x, y, z);
      dummy.quaternion.setFromUnitVectors(UP, this.tmpNormal.set(n.nx, n.ny, n.nz).normalize());
      dummy.rotateY(sample.heading + sample.edge * 0.25);
      dummy.scale.set(width, 1, TRAIL_LENGTH);
      dummy.updateMatrix();
      const index = this.trailCursor;
      this.trailCursor = (this.trailCursor + 1) % TRAIL_CAPACITY;
      this.trailMesh.setMatrixAt(index, dummy.matrix);
      this.trailMesh.setColorAt(index, this.trailTrackColor);
      this.trailBirth[index] = elapsed;
      this.trailStrength[index] = trailVisibilityForEdge(sample.edge);
    }
  }

  private updateTrail(state: SkiState, elapsed: number): void {
    const speed = Math.hypot(state.vx, state.vz);
    // 接地且移动即留下两条连续雪痕（直滑也保留，转弯压刃时加宽）。
    const active = state.grounded && speed > 3;
    if (!active) {
      this.trailHasLast = false;
      this.trailDistance = 0;
    } else {
      // 专家意见2 P1：按 TRAIL_SPACING 沿上一帧→当前帧的运动向量插值生成采样点，
      // 低帧率或高速（一帧跨多个间距）时滑痕仍然连续，不重叠、不断裂。
      const step = trailSamplesForStep({
        last: this.trailHasLast
          ? { x: this.trailLastX, z: this.trailLastZ, heading: this.trailLastHeading, edge: this.trailLastEdge }
          : null,
        current: { x: state.x, z: state.z, heading: state.heading, edge: state.edge },
        carry: this.trailDistance,
      });
      for (const sample of step.samples) this.dropTrailSegment(sample, elapsed);
      this.trailDistance = step.carry;
      this.trailLastX = state.x;
      this.trailLastZ = state.z;
      this.trailLastHeading = state.heading;
      this.trailLastEdge = state.edge;
      this.trailHasLast = true;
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
      // 压刃越深强度越高（直滑较淡、刻滑更清晰），并随寿命在最后 2 秒渐变回雪色。
      const effectiveFade = clamp(1 - (1 - fade) * this.trailStrength[i], 0, 1);
      this.trailColor.copy(this.trailTrackColor).lerp(this.trailSnowColor, effectiveFade);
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
    scale = 1,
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
    particle.scale = Number.isFinite(scale) ? scale : 1;
  }

  private updateSpray(state: SkiState, dt: number): void {
    const speed = Math.hypot(state.vx, state.vz);
    const fx = Math.sin(state.heading);
    const fz = Math.cos(state.heading);
    const rx = Math.cos(state.heading);
    const rz = -Math.sin(state.heading);

    if (state.landings > this.sprayLastLandings) {
      this.sprayLastLandings = state.landings;
      const landingEffect = landingEffectSpec(this.sprayPrevAirTime, speed);
      const count = landingEffect.radial;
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
      // 落地雪雾：低矮、向外扩散的短时雪雾。
      const mist = landingEffect.mist;
      for (let i = 0; i < mist; i++) {
        const angle = this.sprayRng() * Math.PI * 2;
        const horizontal = 1.4 + this.sprayRng() * 2.2;
        const up = 0.5 + this.sprayRng() * 0.8;
        const life = 0.5 + this.sprayRng() * 0.4;
        this.emitSpray(
          state.x,
          state.y + 0.08,
          state.z,
          Math.cos(angle) * horizontal + state.vx * 0.12,
          up,
          Math.sin(angle) * horizontal + state.vz * 0.12,
          life,
          1.45,
        );
      }
      // 向后喷射：沿雪板前进反方向喷出的雪粉束，数量/速度/扇宽随滞空与落地速度增强。
      for (let i = 0; i < landingEffect.back; i++) {
        const back = landingEffect.backSpeed + this.sprayRng() * 2.4;
        const lateral = (this.sprayRng() - 0.5) * 1.6 * landingEffect.lateralSpread;
        const life = 0.45 + this.sprayRng() * 0.3;
        this.emitSpray(
          state.x - fx * 0.4 + rx * (this.sprayRng() - 0.5) * 0.5,
          state.y + 0.12,
          state.z - fz * 0.4 + rz * (this.sprayRng() - 0.5) * 0.5,
          -fx * back + rx * lateral + state.vx * 0.3,
          1.2 + this.sprayRng() * 0.9,
          -fz * back + rz * lateral + state.vz * 0.3,
          life,
          0.9,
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
        const cone = sprayFanCone(state.edge, this.sprayRng());
        const back = -(0.4 + this.sprayRng() * 0.4);
        const up = Math.min(3.2, 1.2 + 0.08 * speed) * (0.85 + this.sprayRng() * 0.3);
        const life = 0.35 + this.sprayRng() * 0.35;
        // 跨帧持久序号交替从左右板尾发射，扇形雪粉紧贴两块雪板的侧后方（按帧内 i 交替会在每帧只喷 1 粒时永远只喷右板）。
        const offset = sprayTailOffset(this.sprayTailSequence, state.edge);
        this.sprayTailSequence += 1;
        // 扇形雪粉：在雪板侧后方以锥形扇面喷出，而不是固定单方向圆点。
        this.emitSpray(
          state.x - fx * 0.8 + rx * offset,
          state.y + 0.1,
          state.z - fz * 0.8 + rz * offset,
          fx * back + rx * (cone.lateral + cone.spread) + state.vx * 0.25,
          up,
          fz * back + rz * (cone.lateral + cone.spread) + state.vz * 0.25,
          life,
          0.78,
        );
      }
    } else {
      this.sprayAccum = 0;
    }

    const positions = this.sprayPositions;
    const sizes = this.spraySizes;
    const opacities = this.sprayOpacities;
    for (let i = 0; i < SPRAY_CAPACITY; i++) {
      const particle = this.sprayData[i];
      if (particle.life <= 0) {
        sizes[i] = 0;
        opacities[i] = 0;
        continue;
      }
      particle.life -= dt;
      if (particle.life <= 0) {
        positions[i * 3 + 1] = -9999;
        sizes[i] = 0;
        opacities[i] = 0;
        continue;
      }
      particle.vy -= SPRAY_GRAVITY * dt;
      positions[i * 3] += particle.vx * dt;
      positions[i * 3 + 1] += particle.vy * dt;
      positions[i * 3 + 2] += particle.vz * dt;
      const visual = sprayVisual(particle.life, particle.maxLife, particle.scale);
      sizes[i] = visual.size;
      opacities[i] = visual.opacity;
    }
    const attr = this.spray.geometry.getAttribute("position") as THREE.BufferAttribute;
    attr.needsUpdate = true;
    const sizeAttr = this.spray.geometry.getAttribute("aSize") as THREE.BufferAttribute;
    sizeAttr.needsUpdate = true;
    const opacityAttr = this.spray.geometry.getAttribute("aOpacity") as THREE.BufferAttribute;
    opacityAttr.needsUpdate = true;
    this.sprayPrevAirTime = state.airTime;
  }

  private updateSnow(state: SkiState, dt: number, elapsed: number): void {
    const positions = this.snowPositions;
    for (let i = 0; i < this.snowCount; i++) {
      const flake = this.snowData[i];
      flake.y -= flake.speed * dt;
      flake.x += flake.driftX * dt;
      flake.z += flake.driftZ * dt;
      if (flake.x > 50) flake.x -= 100;
      else if (flake.x < -50) flake.x += 100;
      if (flake.z > 50) flake.z -= 100;
      else if (flake.z < -50) flake.z += 100;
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
    const offset = sunOffsetForWeather(this.weatherCurrent.sunHeightScale);
    this.sun.position.set(this.sunTarget.x + offset.x, this.sunTarget.y + offset.y, this.sunTarget.z + offset.z);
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
    // 径向渐变中心实、边缘虚：略提高不透明度以保持与旧硬边阴影相当的落地感。
    material.opacity = Math.min(0.7, this.profile.blobShadowOpacity * 1.2 * factor);
  }

  private updateCamera(state: SkiState, dt: number): void {
    const speed = Math.hypot(state.vx, state.vz);
    const camX = state.x - 1.9;
    const camZ = state.z - 10.5;
    const baseHeight = heightAt(camX, camZ) + 2.2;
    const framing = finishCameraFraming(state.z);
    const startFraming = startCameraFraming(state.z);
    const desiredY = Math.max(
      state.y + 5.6 + speed * 0.045 - framing.cameraDrop - startFraming.cameraDrop,
      baseHeight,
    );
    const safeDt = clamp(dt, 0.001, 0.05);

    if (state.landings > this.lastLandings) {
      this.lastLandings = state.landings;
      if (this.cameraReady) {
        this.camDip = cameraDipForAirTime(this.prevAirTime);
      }
    }

    this.tmpDesired.set(camX, desiredY, camZ);
    this.tmpLook.set(
      state.x + state.vx * 0.14,
      state.y + 1.2 - framing.lookDrop - startFraming.lookDrop,
      state.z + 8 + Math.min(speed * 0.12, 5) + framing.lookForward + startFraming.lookForward,
    );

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
    // 终点专用森林/岩石/雪堆/终点门只在靠近终点（约 300 m 内）显示，起点与中段保持基线画面。
    this.finishSceneryRoot.visible = state.z > FINISH_Z - 300;
    const ridgeT = clamp((state.z - (FINISH_Z - 270)) / 140, 0, 1);
    const ridgeFinish = ridgeT * ridgeT * (3 - 2 * ridgeT);
    for (const mesh of this.ridgeMeshes) {
      const uniform = (mesh.material as THREE.Material).userData?.ridgeFinishUniform as { value: number } | undefined;
      if (uniform) uniform.value = ridgeFinish;
    }
    this.updateWeather(dt);
    this.skyMaterial.uniforms.uTime.value = elapsed;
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
      this.gradePass.uniforms.speedLine.value = clamp((speed - 20) / 24, 0, 1) * POSTFX_CONFIG.grade.speedLineMax;
      this.gradePass.uniforms.aspect.value = this.camera.aspect;
    }
  }

  /** 天空穹顶完全跟随相机；远山/地平线按比例跟随，产生相机下降/横移时的视差。 */
  private updateBackdropParallax(): void {
    const cam = this.camera.position;
    this.skyDome.position.copy(cam);
    const backdropX = cam.x * BACKDROP_PARALLAX_X;
    const backdropZ = cam.z * BACKDROP_PARALLAX_Z;
    for (let i = 0; i < this.ridgeMeshes.length; i++) {
      const factor = ridgeParallaxFactor(i);
      this.ridgeMeshes[i].position.set(cam.x * factor.x, cam.y * factor.y, cam.z * factor.z);
    }
    const distantFactor = ridgeParallaxFactor(2);
    this.distantRange.position.set(
      cam.x * distantFactor.x,
      cam.y * distantFactor.y,
      cam.z * distantFactor.z,
    );
    this.horizonGlow.position.set(backdropX, cam.y, backdropZ);
    this.ridgeMistLayer.position.set(backdropX, cam.y, backdropZ);
  }

  private draw(): void {
    this.updateBackdropParallax();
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
      forcePostfx: this.forcePostfx,
      postfxPasses: [...this.postfxPasses],
      gtaoBackdropMasked: this.gtaoBackdropMasked,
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

  /**
   * 确定性滑行回放截图（专家意见 #5）：先按 deterministicReplayPoses 累积滑痕/喷雪，
   * 再以同一捕获链路输出最终姿态 PNG，用于验收动态特效而非单姿态快照。
   */
  captureReplay(
    state: SkiState,
    options: { duration?: number; width?: number; height?: number; step?: number } = {},
  ): SnowCaptureResult {
    const poses = deterministicReplayPoses(options.duration ?? 5, options.step ?? 1 / 60);
    if (poses.length === 0) {
      return this.captureFrame(state, { width: options.width, height: options.height });
    }
    const endElapsed = Math.max(this.lastElapsed, 1);
    const startElapsed = endElapsed - poses[poses.length - 1].t - 0.5;
    const replayState: SkiState = { ...state };
    // 每次回放从干净的特效状态与固定随机序列开始，重复调用结果一致。
    this.resetEffects();
    this.sprayLastLandings = replayState.landings;
    this.sprayPrevAirTime = 0;
    let prevT = Number.NEGATIVE_INFINITY;
    for (const pose of poses) {
      const groundY = heightAt(pose.x, pose.z);
      replayState.x = pose.x;
      replayState.z = pose.z;
      replayState.y = groundY;
      replayState.heading = pose.heading;
      replayState.edge = pose.edge;
      replayState.weight = pose.weight;
      replayState.grounded = true;
      replayState.vx = Math.sin(pose.heading) * pose.speed;
      replayState.vz = Math.cos(pose.heading) * pose.speed;
      const elapsed = startElapsed + pose.t;
      const dt = prevT === Number.NEGATIVE_INFINITY ? 1 / 60 : Math.max(1 / 240, pose.t - prevT);
      prevT = pose.t;
      this.updateTrail(replayState, elapsed);
      this.updateSpray(replayState, dt);
    }
    this.lastElapsed = endElapsed;
    const finalPose = poses[poses.length - 1];
    this.snapCamera(replayState);
    return this.captureFrame(replayState, {
      x: finalPose.x,
      z: finalPose.z,
      heading: finalPose.heading,
      edge: finalPose.edge,
      weight: finalPose.weight,
      grounded: true,
      speed: finalPose.speed,
      width: options.width,
      height: options.height,
    });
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
