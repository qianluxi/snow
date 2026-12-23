import type { QualityTier } from "./quality.ts";

/**
 * 观感 token 集中表。
 *
 * 颜色统一使用 sRGB hex（#rrggbb）并在注释标注；Three.js 在 ColorManagement 开启时
 * 会把 sRGB hex 转到线性工作空间。渲染器不再使用 setHSL 计算树/石颜色。
 *
 * N1 色空间统一方案（已采用）：天空穹顶是 mesh，雾与天空共用同一组 sRGB token；
 * med/low 直出由 WebGLRenderer 应用 NeutralToneMapping + sRGB 输出，high 由
 * EffectComposer 的 OutputPass 应用同一 tone mapping + sRGB 输出。两条路径对雾与
 * 天空都经过同一色调映射链路，因此不再区分“直出显示空间雾色”与“composer 线性雾色”。
 */

export const STYLE = {
  // 天空与雾（sRGB hex）；地平线以下与雾同色，保证雾化地形与天空接缝连续
  skyZenith: "#4f86c6",
  skyHorizon: "#b8d7ee",
  skyNadir: "#b8d7ee",
  fogColor: "#b8d7ee",
  // 地形（sRGB hex；P1 截图校准：降低雪面高光饱和、加深暗部层次）
  terrainSnowLight: "#eef6fc",
  terrainSnowShade: "#b9d5e9",
  terrainSnowCool: "#8fb8dc",
  /** 雪道两侧积雪堆积的高光色（专家意见3 四：雪道边缘略高、中间平整）。 */
  terrainSnowBank: "#f8fcff",
  terrainRockTint: "#6f879f",
  // 树（sRGB hex；P1 截图校准：由原 setHSL 换算的浅色端点压深，增强雪地对比）
  treeCanopyDark: "#41694e",
  treeCanopyLight: "#6fa085",
  treeCanopyDeep: "#2f533d",
  treeSnowDust: "#e8f3fb",
  treeSnowCap: "#f4fbff",
  treeTrunk: "#58412f",
  // 岩石（sRGB hex；P1 截图校准：压深灰度以区分雪面）
  rockDark: "#7f8b99",
  rockLight: "#b7c2cc",
  rockSnowCap: "#eef6fc",
  // 雪道标记 / 跳台（sRGB hex）
  markerRed: "#ff6b4a",
  markerBlue: "#2a7fff",
  markerFlag: "#f4fbff",
  rampDeck: "#ffc04d",
  rampStripe: "#ff5a36",
  rampRail: "#7a4a1c",
  // 远景山脊 / 地平线暖光 / 雪痕（sRGB hex）
  ridgeNear: "#7d9fbe",
  ridgeMid: "#98b8d4",
  ridgeFar: "#b3cfe4",
  ridgeSnowCrest: "#edf6fd",
  horizonGlow: "#f2efe2",
  snowTrack: "#8fb0cc",
  // 骑手（sRGB hex）
  skierSki: "#162233",
  skierSkiTip: "#3b5a7a",
  skierJacket: "#ff5a36",
  skierJacketTrim: "#ffe3b0",
  skierJacketZip: "#d9e4ef",
  skierPants: "#24456d",
  skierKneePad: "#33465c",
  skierHelmet: "#ffd166",
  skierGoggle: "#1d2a3a",
  skierGoggleLens: "#7fd8ff",
  skierPole: "#c9d3de",
  skierPoleGrip: "#1b2838",
  skierGlove: "#1b2838",
  skierBoot: "#33465c",
  skierBackpack: "#1f3a57",
  // 雪粒 / 接触阴影（sRGB hex）
  snowflake: "#ffffff",
  blobShadow: "#0b1a2a",
  // 中性实例底色（sRGB hex）
  instanceBase: "#ffffff",
} as const;

export interface LightTokens {
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  sunColor: string;
  sunIntensity: number;
  fillColor: string;
  fillIntensity: number;
  fogColor: string;
  fogNear: number;
  fogFar: number;
}

/**
 * med/high 使用 PMREM 环境光时的灯光/雾 token（sRGB hex）。
 * P1 截图校准：压低环境/半球光占比，让太阳方向光与阴影形成雪面明暗层次，
 * 同时把雾起止收近（60/340）让中远景融入地平线雾色。
 */
export const ENV_LIGHT_TOKENS: LightTokens = {
  hemiSky: "#eaf4ff",
  hemiGround: "#6b8299",
  hemiIntensity: 0.85,
  sunColor: "#fff4e2",
  sunIntensity: 2.0,
  fillColor: "#9fc4e8",
  fillIntensity: 0.25,
  fogColor: STYLE.fogColor,
  fogNear: 60,
  fogFar: 340,
};

/** high 档 PMREM 环境强度（P1 截图校准：降低以保留阴影对比）。 */
export const ENV_MAP_INTENSITY = 0.25;

/**
 * low 档跳过 PMREM 时使用的 hemi / sun / 雾值。
 * 这些 token 在无环境贴图时补偿间接光，并作为低档雾与天空接缝的统一颜色来源；
 * 总照度与 ENV 档接近，保证 low 与 med 明暗一致（P1 截图校准）。
 */
export const LOW_LIGHT_TOKENS: LightTokens = {
  hemiSky: "#f2f9ff",
  hemiGround: "#5b7189",
  hemiIntensity: 2.10,
  sunColor: "#fff7ea",
  sunIntensity: 2.30,
  fillColor: "#9fc4e8",
  fillIntensity: 1.50,
  fogColor: "#b8d7ee",
  fogNear: 60,
  fogFar: 340,
};

/** low 档相对带 PMREM 档的间接光补偿量（专家意见4 五：所有时间段都需补偿，而非仅白天）。 */
export const LOW_TIER_LIGHT_BOOST = {
  hemiIntensity: LOW_LIGHT_TOKENS.hemiIntensity - ENV_LIGHT_TOKENS.hemiIntensity,
  sunIntensity: LOW_LIGHT_TOKENS.sunIntensity - ENV_LIGHT_TOKENS.sunIntensity,
  fillIntensity: LOW_LIGHT_TOKENS.fillIntensity - ENV_LIGHT_TOKENS.fillIntensity,
} as const;

/** 色调映射与曝光（三档一致，保证 med↔high 雾/天空连续）。 */
export const TONE_TOKENS = {
  exposure: 1.0,
} as const;

/** 时间系统（专家意见3 七）：决定太阳高度/色温、天空与雾的基调。 */
export type TimeOfDay = "day" | "dawn" | "dusk";

/** 天气系统（专家意见3 七）：决定云量、能见度与降雪强度，与时间独立组合。 */
export type SkyWeather = "clear" | "flurries" | "storm";

/** 旧版 URL 预设（?weather=day|dusk|dawn|snow），映射到 time × weather 组合以保持兼容。 */
export type WeatherPreset = "day" | "dusk" | "dawn" | "snow";

export interface WeatherTokens extends LightTokens {
  skyZenith: string;
  skyHorizon: string;
  skyNadir: string;
  /** 雪面材质乘法色调（sRGB hex）：让不同天气下的雪面不再始终是纯白。 */
  snowTint: string;
  snowOpacity: number;
  snowSizeScale: number;
  /** 可见雪粒比例（0–1，专家意见 #6 / 意见3 七：晴天几乎没有雪粒，暴雪最密）。 */
  snowDensity: number;
  /** 太阳高度缩放（1=白天；黄昏/清晨更低斜，产生暖色边缘与更长阴影；暴雪偏平缓）。 */
  sunHeightScale: number;
  /** 高空薄云覆盖度（0–1，专家意见3 三-1：天空 Shader 使用）。 */
  cloudCover: number;
  /** 地平线暖光带强度（0–1，随清晨/黄昏增强、阴天减弱）。 */
  horizonGlowStrength: number;
}

/** 时间预设：只含时间段决定的基调（灯光/雾/天空/太阳高度/暖光带）。 */
export interface TimeTokens extends LightTokens {
  skyZenith: string;
  skyHorizon: string;
  skyNadir: string;
  snowTint: string;
  sunHeightScale: number;
  horizonGlowStrength: number;
}

/**
 * 三个时间段的基调（sRGB hex）。
 * day 沿用现有 ENV token；dawn/dusk 保持既有暖色方案，并加入地平线暖光带强度。
 */
export const TIME_PRESETS: Record<TimeOfDay, TimeTokens> = {
  day: {
    skyZenith: STYLE.skyZenith,
    skyHorizon: STYLE.skyHorizon,
    skyNadir: STYLE.skyNadir,
    hemiSky: ENV_LIGHT_TOKENS.hemiSky,
    hemiGround: ENV_LIGHT_TOKENS.hemiGround,
    hemiIntensity: ENV_LIGHT_TOKENS.hemiIntensity,
    sunColor: ENV_LIGHT_TOKENS.sunColor,
    sunIntensity: ENV_LIGHT_TOKENS.sunIntensity,
    fillColor: ENV_LIGHT_TOKENS.fillColor,
    fillIntensity: ENV_LIGHT_TOKENS.fillIntensity,
    fogColor: ENV_LIGHT_TOKENS.fogColor,
    fogNear: ENV_LIGHT_TOKENS.fogNear,
    fogFar: ENV_LIGHT_TOKENS.fogFar,
    snowTint: "#ffffff",
    sunHeightScale: 1,
    horizonGlowStrength: 0.32,
  },
  dawn: {
    skyZenith: "#5d86b8",
    skyHorizon: "#f4dcc9",
    skyNadir: "#f4dcc9",
    hemiSky: "#eef3ff",
    hemiGround: "#6a7c92",
    hemiIntensity: 1,
    sunColor: "#ffd2a8",
    sunIntensity: 1.8,
    fillColor: "#a9c6e6",
    fillIntensity: 0.4,
    fogColor: "#c9d9ef",
    fogNear: 55,
    fogFar: 320,
    snowTint: "#ffe7d6",
    sunHeightScale: 0.62,
    horizonGlowStrength: 0.78,
  },
  dusk: {
    skyZenith: "#35578c",
    skyHorizon: "#f4c7a3",
    skyNadir: "#f4c7a3",
    hemiSky: "#ffe6d2",
    hemiGround: "#5d5a6b",
    hemiIntensity: 0.95,
    sunColor: "#ffb27a",
    sunIntensity: 1.7,
    fillColor: "#c9a6b8",
    fillIntensity: 0.35,
    fogColor: "#d9c2c2",
    fogNear: 55,
    fogFar: 300,
    snowTint: "#ffe0c7",
    sunHeightScale: 0.45,
    horizonGlowStrength: 0.95,
  },
};

/** 天气修正量：叠加在时间基调之上（专家意见3 七）。 */
export interface SkyWeatherModifiers {
  snowDensity: number;
  snowOpacity: number;
  snowSizeScale: number;
  /** 覆盖时间预设的雾起止（暴雪收紧能见度）；省略时按时间基调 × fogFarScale。 */
  fogNear?: number;
  fogFar?: number;
  fogFarScale: number;
  sunIntensityScale: number;
  hemiIntensityScale: number;
  fillIntensityScale: number;
  cloudCover: number;
  /** 阴天程度 0–1：天空/雾/雪面色向冷灰阴天色混合，太阳与对比度下降。 */
  overcast: number;
}

export const SKY_WEATHER_PRESETS: Record<SkyWeather, SkyWeatherModifiers> = {
  clear: {
    snowDensity: 0.06,
    snowOpacity: 0.55,
    snowSizeScale: 0.85,
    fogFarScale: 1,
    sunIntensityScale: 1,
    hemiIntensityScale: 1,
    fillIntensityScale: 1,
    cloudCover: 0.18,
    overcast: 0,
  },
  flurries: {
    snowDensity: 0.42,
    snowOpacity: 0.8,
    snowSizeScale: 1,
    fogNear: 50,
    fogFar: 300,
    fogFarScale: 1,
    sunIntensityScale: 0.9,
    hemiIntensityScale: 1.05,
    fillIntensityScale: 1.15,
    cloudCover: 0.5,
    overcast: 0.14,
  },
  storm: {
    snowDensity: 1,
    snowOpacity: 0.95,
    snowSizeScale: 1.25,
    fogNear: 30,
    fogFar: 190,
    fogFarScale: 1,
    sunIntensityScale: 0.65,
    hemiIntensityScale: 1.25,
    fillIntensityScale: 1.6,
    cloudCover: 0.88,
    overcast: 0.5,
  },
};

/** 阴天混合目标（sRGB hex）：暴雪/阴天时天空与雾向冷灰过渡。 */
export const OVERCAST_TOKENS = {
  skyZenith: "#8d9fb3",
  skyHorizon: "#c6d1dc",
  skyNadir: "#c6d1dc",
  snowTint: "#e4ebf2",
} as const;

function mixHex(a: string, b: string, t: number): string {
  const pa = parseHex(a);
  const pb = parseHex(b);
  if (!pa || !pb) return a;
  const k = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  const mix = pa.map((channel, index) => Math.round(channel + (pb[index] - channel) * k));
  return `#${mix.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function parseHex(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return null;
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/**
 * 纯函数：组合时间 × 天气 × 画质档 → 完整天气 token（专家意见3 七）。
 * - low 档跳过 PMREM 时，白天用 LOW_LIGHT_TOKENS 补偿间接光（保持 low/med 明暗一致）；
 * - 天气修正灯光强度/雾距/雪粒/云量，并按 overcast 把天空/雾/雪面色混向阴天色。
 */
export function composeWeatherTokens(time: TimeOfDay, weather: SkyWeather, quality: QualityTier): WeatherTokens {
  const base = TIME_PRESETS[time] ?? TIME_PRESETS.day;
  const mod = SKY_WEATHER_PRESETS[weather] ?? SKY_WEATHER_PRESETS.clear;
  const lowTier = quality === "low";
  // 专家意见4 五：low 档跳过 PMREM，所有时间段都补偿间接光；白天沿用既定 LOW_LIGHT_TOKENS，
  // 清晨/黄昏保留时间色调但叠加相同强度的 hemi/sun/fill 补偿，避免 low 档明显偏暗。
  const lights: LightTokens =
    lowTier && time === "day"
      ? {
          hemiSky: LOW_LIGHT_TOKENS.hemiSky,
          hemiGround: LOW_LIGHT_TOKENS.hemiGround,
          hemiIntensity: LOW_LIGHT_TOKENS.hemiIntensity,
          sunColor: LOW_LIGHT_TOKENS.sunColor,
          sunIntensity: LOW_LIGHT_TOKENS.sunIntensity,
          fillColor: LOW_LIGHT_TOKENS.fillColor,
          fillIntensity: LOW_LIGHT_TOKENS.fillIntensity,
          fogColor: LOW_LIGHT_TOKENS.fogColor,
          fogNear: base.fogNear,
          fogFar: base.fogFar,
        }
      : lowTier
        ? {
            hemiSky: base.hemiSky,
            hemiGround: base.hemiGround,
            hemiIntensity: base.hemiIntensity + LOW_TIER_LIGHT_BOOST.hemiIntensity,
            sunColor: base.sunColor,
            sunIntensity: base.sunIntensity + LOW_TIER_LIGHT_BOOST.sunIntensity,
            fillColor: base.fillColor,
            fillIntensity: base.fillIntensity + LOW_TIER_LIGHT_BOOST.fillIntensity,
            fogColor: base.fogColor,
            fogNear: base.fogNear,
            fogFar: base.fogFar,
          }
        : {
            hemiSky: base.hemiSky,
            hemiGround: base.hemiGround,
            hemiIntensity: base.hemiIntensity,
            sunColor: base.sunColor,
            sunIntensity: base.sunIntensity,
            fillColor: base.fillColor,
            fillIntensity: base.fillIntensity,
            fogColor: base.fogColor,
            fogNear: base.fogNear,
            fogFar: base.fogFar,
          };
  const k = Math.min(1, Math.max(0, mod.overcast));
  return {
    ...lights,
    hemiIntensity: lights.hemiIntensity * mod.hemiIntensityScale,
    sunIntensity: lights.sunIntensity * mod.sunIntensityScale,
    fillIntensity: lights.fillIntensity * mod.fillIntensityScale,
    sunColor: base.sunColor,
    skyZenith: mixHex(base.skyZenith, OVERCAST_TOKENS.skyZenith, k),
    skyHorizon: mixHex(base.skyHorizon, OVERCAST_TOKENS.skyHorizon, k),
    skyNadir: mixHex(base.skyNadir, OVERCAST_TOKENS.skyNadir, k),
    fogColor: mixHex(base.fogColor, OVERCAST_TOKENS.skyHorizon, k),
    fogNear: mod.fogNear ?? base.fogNear,
    fogFar: mod.fogFar ?? base.fogFar * mod.fogFarScale,
    snowTint: mixHex(base.snowTint, OVERCAST_TOKENS.snowTint, k),
    snowOpacity: mod.snowOpacity,
    snowSizeScale: mod.snowSizeScale,
    snowDensity: mod.snowDensity,
    sunHeightScale: base.sunHeightScale,
    cloudCover: mod.cloudCover,
    horizonGlowStrength: base.horizonGlowStrength * (1 - k * 0.6),
  };
}

/** 旧版预设 → 时间 × 天气 的兼容映射（?weather=snow 等价于白天 + 暴雪）。 */
const LEGACY_WEATHER_MAP: Record<WeatherPreset, { time: TimeOfDay; weather: SkyWeather }> = {
  day: { time: "day", weather: "clear" },
  dusk: { time: "dusk", weather: "clear" },
  dawn: { time: "dawn", weather: "clear" },
  snow: { time: "day", weather: "storm" },
};

/** 兼容入口：旧版四预设解析（新代码优先用 composeWeatherTokens）。 */
export function resolveWeatherTokens(preset: WeatherPreset, quality: QualityTier): WeatherTokens {
  const combo = LEGACY_WEATHER_MAP[preset] ?? LEGACY_WEATHER_MAP.day;
  return composeWeatherTokens(combo.time, combo.weather, quality);
}

/** 旧版静态预设表（中档基准值），保留导出供旧测试/工具读取。 */
export const SKY_PRESETS: Record<WeatherPreset, WeatherTokens> = {
  day: composeWeatherTokens("day", "clear", "med"),
  dusk: composeWeatherTokens("dusk", "clear", "med"),
  dawn: composeWeatherTokens("dawn", "clear", "med"),
  snow: composeWeatherTokens("day", "storm", "med"),
};

export function isTimePreset(value: string | null | undefined): value is TimeOfDay {
  return value === "day" || value === "dawn" || value === "dusk";
}

export function isSkyWeather(value: string | null | undefined): value is SkyWeather {
  return value === "clear" || value === "flurries" || value === "storm";
}

export function isWeatherPreset(value: string | null | undefined): value is WeatherPreset {
  return value === "day" || value === "dusk" || value === "dawn" || value === "snow";
}

export interface SkySelection {
  time: TimeOfDay;
  weather: SkyWeather;
}

/**
 * 纯函数：解析 URL 查询中的时间与天气（专家意见3 七）。
 * 支持 ?time=day|dawn|dusk&weather=clear|flurries|storm，
 * 并兼容旧式 ?weather=day|dusk|dawn（仅时间）与 ?weather=snow（=白天+暴雪）。
 */
export function resolveSkySelection(query: { time?: string | null; weather?: string | null }): SkySelection {
  const rawTime = typeof query.time === "string" ? query.time.trim().toLowerCase() : "";
  const rawWeather = typeof query.weather === "string" ? query.weather.trim().toLowerCase() : "";
  let time: TimeOfDay = "day";
  if (isTimePreset(rawTime)) time = rawTime;
  else if (isTimePreset(rawWeather)) time = rawWeather;
  let weather: SkyWeather = "clear";
  if (isSkyWeather(rawWeather)) weather = rawWeather;
  else if (rawWeather === "snow") weather = "storm";
  return { time, weather };
}
