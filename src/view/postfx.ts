import { isSoftwareRenderer, type QualityTier } from "../quality.ts";

/**
 * high 档后处理配置（专家意见4 后处理链路）：GTAO 只作用于近景几何，
 * 天空/远山不参与 AO；Bloom 在色调映射前的线性 HDR 空间做高光溢出；
 * 调色/暗角/速度线移到 OutputPass 之后，以显示空间 0–1 亮度为基准，
 * 避免在未色调映射的线性缓冲里围绕 0.5 做对比度造成暗部负值、深蓝黑天空与山体暗带。
 */
export type RgbTuple = readonly [number, number, number];

export interface PostfxGradeParams {
  lift: RgbTuple;
  gain: RgbTuple;
  saturation: number;
  contrast: number;
  vignette: number;
  speedLineMax: number;
}

export interface PostfxGtaoParams {
  radius: number;
  samples: number;
  thickness: number;
  distanceExponent: number;
  distanceFallOff: number;
}

export interface PostfxBloomParams {
  strength: number;
  radius: number;
  threshold: number;
}

export interface PostfxConfig {
  /** GTAO 强度（原 0.85 在平坦雪面/山体边缘压暗形成暗带，降到 0.55）。 */
  gtaoBlendIntensity: number;
  gtao: PostfxGtaoParams;
  bloom: PostfxBloomParams;
  grade: PostfxGradeParams;
  /** 天空、远景山体、地平线光带不写入 GTAO 的深度/法线缓冲。 */
  excludeBackdropFromGtao: boolean;
  /** 调色必须在 OutputPass（tone mapping + sRGB 编码）之后执行。 */
  gradeAfterOutput: boolean;
  exposure: number;
}

export const POSTFX_CONFIG: PostfxConfig = {
  gtaoBlendIntensity: 0.55,
  gtao: {
    radius: 0.35,
    samples: 16,
    thickness: 1,
    distanceExponent: 1,
    distanceFallOff: 1,
  },
  bloom: {
    strength: 0.18,
    radius: 0.35,
    threshold: 1.05,
  },
  grade: {
    lift: [0.995, 1.0, 1.005],
    gain: [1.015, 1.0, 0.99],
    saturation: 1.04,
    contrast: 1.03,
    vignette: 0.14,
    speedLineMax: 0.12,
  },
  excludeBackdropFromGtao: true,
  gradeAfterOutput: true,
  exposure: 1.0,
};

export interface PostfxPlan {
  enabled: boolean;
  gtao: boolean;
  bloom: boolean;
  gradeAfterOutput: boolean;
  excludeBackdropFromGtao: boolean;
  config: PostfxConfig;
}

/**
 * 纯函数：解析 high 档后处理链。软件渲染器默认跳过 GTAO/Bloom，
 * 但 forcePostfx=true 时强制走完整路径，供命令行快照/回归覆盖真机代码分支。
 */
export function resolvePostfxPlan(
  tier: QualityTier,
  rendererInfo: string | null | undefined,
  forcePostfx = false,
  config: PostfxConfig = POSTFX_CONFIG,
): PostfxPlan {
  const enabled = tier === "high";
  const software = isSoftwareRenderer(rendererInfo);
  const heavyPasses = enabled && (!software || forcePostfx === true);
  return {
    enabled,
    gtao: heavyPasses,
    bloom: heavyPasses,
    gradeAfterOutput: enabled && config.gradeAfterOutput,
    excludeBackdropFromGtao: enabled && config.excludeBackdropFromGtao,
    config,
  };
}

/** 纯函数：后处理 pass 顺序；调色必须在 OutputPass 之后。 */
export function postfxPassOrder(plan: PostfxPlan): string[] {
  if (!plan.enabled) return [];
  const order = ["render"];
  if (plan.gtao) order.push("gtao");
  if (plan.bloom) order.push("bloom");
  order.push("output");
  if (plan.gradeAfterOutput) order.push("grade");
  return order;
}

export const POSTFX_GRADE_VERTEX_SHADER = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * 显示空间调色着色器：输入为 OutputPass 之后的 sRGB 编码值（0–1），
 * 对比度围绕显示中灰 0.5，任何通道不会被压成负值（max 0），不会出现深蓝黑天空。
 */
export const POSTFX_GRADE_FRAGMENT_SHADER = `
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
    vec3 color = tex.rgb * gain + (lift - 1.0);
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
    gl_FragColor = vec4(clamp(color, vec3(0.0), vec3(1.0)), tex.a);
  }
`;

function clampUnit(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** 旧实现（线性 HDR 空间、围绕 0.5 对比度）的数值模拟，仅用于回归对比测试。 */
export function gradeLinearHdrLegacy(rgb: RgbTuple, grade: PostfxGradeParams = POSTFX_CONFIG.grade): RgbTuple {
  const lifted = rgb.map((channel, index) => channel * grade.gain[index] + grade.lift[index] - 1);
  const luma = 0.2126 * lifted[0] + 0.7152 * lifted[1] + 0.0722 * lifted[2];
  const saturated = lifted.map((channel) => luma + (channel - luma) * grade.saturation);
  return [
    clampUnit((saturated[0] - 0.5) * grade.contrast + 0.5),
    clampUnit((saturated[1] - 0.5) * grade.contrast + 0.5),
    clampUnit((saturated[2] - 0.5) * grade.contrast + 0.5),
  ];
}

/** 新实现（显示空间 0–1，OutputPass 之后）的数值模拟。 */
export function gradeDisplaySpace(rgb: RgbTuple, grade: PostfxGradeParams = POSTFX_CONFIG.grade): RgbTuple {
  const lifted = rgb.map((channel, index) => channel * grade.gain[index] + (grade.lift[index] - 1));
  const luma = 0.2126 * lifted[0] + 0.7152 * lifted[1] + 0.0722 * lifted[2];
  const saturated = lifted.map((channel) => luma + (channel - luma) * grade.saturation);
  return [
    clampUnit((saturated[0] - 0.5) * grade.contrast + 0.5),
    clampUnit((saturated[1] - 0.5) * grade.contrast + 0.5),
    clampUnit((saturated[2] - 0.5) * grade.contrast + 0.5),
  ];
}

/** 纯函数：GTAO 深度/法线覆盖阶段临时隐藏天空/远山，避免远景被 AO 压暗。 */
export type GtaoOverrideFn = (
  renderer: unknown,
  overrideMaterial: unknown,
  renderTarget: unknown,
  clearColor?: unknown,
  clearAlpha?: number,
) => void;

export interface GtaoOverrideLike {
  _renderOverride?: GtaoOverrideFn;
}

export function maskBackdropFromGtao(
  gtao: GtaoOverrideLike,
  backdrop: readonly { visible: boolean }[],
): boolean {
  const original = gtao._renderOverride;
  if (typeof original !== "function" || backdrop.length === 0) return false;
  gtao._renderOverride = function maskedRenderOverride(
    this: GtaoOverrideLike,
    renderer: unknown,
    overrideMaterial: unknown,
    renderTarget: unknown,
    clearColor?: unknown,
    clearAlpha?: number,
  ): void {
    const states = backdrop.map((object) => object.visible);
    for (const object of backdrop) object.visible = false;
    try {
      original.call(this, renderer, overrideMaterial, renderTarget, clearColor, clearAlpha);
    } finally {
      for (let index = 0; index < backdrop.length; index++) backdrop[index].visible = states[index];
    }
  };
  return true;
}
