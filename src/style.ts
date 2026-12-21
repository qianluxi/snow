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

/** 色调映射与曝光（三档一致，保证 med↔high 雾/天空连续）。 */
export const TONE_TOKENS = {
  exposure: 1.0,
} as const;

export type WeatherPreset = "day" | "dusk" | "dawn" | "snow";

export interface WeatherTokens extends LightTokens {
  skyZenith: string;
  skyHorizon: string;
  skyNadir: string;
  /** 雪面材质乘法色调（sRGB hex）：让不同天气下的雪面不再始终是纯白。 */
  snowTint: string;
  snowOpacity: number;
  snowSizeScale: number;
  /** 可见雪粒比例（0–1，专家意见 #6：暴雪更密集，晴天更稀疏）。 */
  snowDensity: number;
  /** 太阳高度缩放（1=白天；黄昏/清晨更低斜，产生暖色边缘与更长阴影；暴雪偏平缓）。 */
  sunHeightScale: number;
}

/**
 * 时段/天气预设（sRGB hex）。day 沿用现有 ENV token；其余为起调建议值。
 * 切换时由 Renderer 在 1.5 s 内插值天空/雾/灯光与雪粒外观。
 */
export const SKY_PRESETS: Record<WeatherPreset, WeatherTokens> = {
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
    snowOpacity: 0.72,
    snowSizeScale: 1,
    snowDensity: 0.72,
    sunHeightScale: 1,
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
    snowOpacity: 0.72,
    snowSizeScale: 1,
    snowDensity: 0.8,
    sunHeightScale: 0.45,
  },
  dawn: {
    skyZenith: "#5d86b8",
    skyHorizon: "#f4dcc9",
    skyNadir: "#f4dcc9",
    hemiSky: "#eef3ff",
    hemiGround: "#6a7c92",
    hemiIntensity: 1.0,
    sunColor: "#ffd2a8",
    sunIntensity: 1.8,
    fillColor: "#a9c6e6",
    fillIntensity: 0.4,
    fogColor: "#c9d9ef",
    fogNear: 55,
    fogFar: 320,
    snowTint: "#ffe7d6",
    snowOpacity: 0.72,
    snowSizeScale: 1,
    snowDensity: 0.84,
    sunHeightScale: 0.62,
  },
  snow: {
    skyZenith: "#7f98b2",
    skyHorizon: "#cfdbe6",
    skyNadir: "#cfdbe6",
    hemiSky: "#e8f0f8",
    hemiGround: "#748494",
    hemiIntensity: 1.1,
    sunColor: "#f2f6fb",
    sunIntensity: 1.3,
    fillColor: "#b8cadc",
    fillIntensity: 0.45,
    fogColor: "#cfdbe6",
    fogNear: 30,
    fogFar: 190,
    snowTint: "#dfe7f0",
    snowOpacity: 0.95,
    snowSizeScale: 1.25,
    snowDensity: 1,
    sunHeightScale: 0.85,
  },
};

export function isWeatherPreset(value: string | null | undefined): value is WeatherPreset {
  return value === "day" || value === "dusk" || value === "dawn" || value === "snow";
}
