export type QualityTier = "low" | "med" | "high";

export type QualitySource = "explicit" | "software" | "device";

export interface QualityResolution {
  tier: QualityTier;
  source: QualitySource;
}

export type QualityMatchMedia = (query: string) => { matches: boolean };

export interface QualityResolveInput {
  requested?: string | null;
  rendererInfo?: string | null;
  matchMedia?: QualityMatchMedia | null;
  viewportShortEdge?: number;
}

export interface QualityProfile {
  tier: QualityTier;
  /** 设备像素比上限；med/high 为 2，low 兜底为 1。 */
  dprCap: number;
  pmrem: boolean;
  shadows: boolean;
  shadowMapSize: number;
  /** 阴影正交相机覆盖边长（米），初始 90 m。 */
  shadowRange: number;
  blobShadowOpacity: number;
  postprocess: boolean;
  skyDome: boolean;
  sceneryDetail: boolean;
  snowCount: number;
  snowSize: number;
}

export const QUALITY_TIERS: readonly QualityTier[] = ["low", "med", "high"];

export const QUALITY_PROFILES: Record<QualityTier, QualityProfile> = {
  low: {
    tier: "low",
    dprCap: 1,
    pmrem: false,
    shadows: false,
    shadowMapSize: 0,
    shadowRange: 90,
    blobShadowOpacity: 0.42,
    postprocess: false,
    skyDome: true,
    sceneryDetail: false,
    snowCount: 340,
    snowSize: 0.15,
  },
  med: {
    tier: "med",
    dprCap: 2,
    pmrem: true,
    shadows: true,
    shadowMapSize: 2048,
    shadowRange: 90,
    blobShadowOpacity: 0.28,
    postprocess: false,
    skyDome: true,
    sceneryDetail: true,
    snowCount: 520,
    snowSize: 0.17,
  },
  high: {
    tier: "high",
    dprCap: 2,
    pmrem: true,
    shadows: true,
    shadowMapSize: 2048,
    shadowRange: 90,
    blobShadowOpacity: 0.25,
    postprocess: true,
    skyDome: true,
    sceneryDetail: true,
    snowCount: 900,
    snowSize: 0.18,
  },
};

export function qualityProfile(tier: QualityTier): QualityProfile {
  return QUALITY_PROFILES[tier];
}

/** 显式 ?quality= 只接受 low / med / high；非法值视为未指定。 */
export function parseQuality(value: string | null | undefined): QualityTier | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized === "low" || normalized === "med" || normalized === "high" ? normalized : null;
}

export function readQualityParam(search: string | null | undefined): string | null {
  if (typeof search !== "string" || search.length === 0) return null;
  try {
    return new URLSearchParams(search).get("quality");
  } catch {
    return null;
  }
}

/** ?dpr= 排查用覆盖：仅接受 0.5–3 的有限正数，其余视为未指定。 */
export function parseDpr(value: string | null | undefined): number | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0.5 || parsed > 3) return null;
  return parsed;
}

export function readDprParam(search: string | null | undefined): number | null {
  if (typeof search !== "string" || search.length === 0) return null;
  try {
    return parseDpr(new URLSearchParams(search).get("dpr"));
  } catch {
    return null;
  }
}

export const ADAPTIVE_DPR_MIN = 0.75;
export const ADAPTIVE_DPR_DOWN_P95_MS = 22;
export const ADAPTIVE_DPR_UP_P95_MS = 14;
export const ADAPTIVE_DPR_WINDOW_FRAMES = 120;
export const ADAPTIVE_DPR_UP_FRAMES = 300;

export interface AdaptiveDprResult {
  scale: number;
  upFrames: number;
}

/**
 * 每帧基于最近 120 帧窗口调用一次的自适应分辨率决策（纯函数）：
 * p95 > 22 ms 时 scale *= 0.85（下限 0.75）；连续 300 帧 p95 < 14 ms 后 scale += 0.05（上限 1）。
 */
export function adaptiveDprWindow(scale: number, p95Ms: number, upFrames: number): AdaptiveDprResult {
  if (p95Ms > ADAPTIVE_DPR_DOWN_P95_MS) {
    return { scale: Math.max(ADAPTIVE_DPR_MIN, scale * 0.85), upFrames: 0 };
  }
  if (p95Ms < ADAPTIVE_DPR_UP_P95_MS) {
    const nextUp = upFrames + 1;
    if (nextUp >= ADAPTIVE_DPR_UP_FRAMES) {
      return { scale: Math.min(1, scale + 0.05), upFrames: 0 };
    }
    return { scale, upFrames: nextUp };
  }
  return { scale, upFrames: 0 };
}

/** 软件渲染器字符串自动降档；信息缺失/为空/异常一律视为非软件。 */
export function isSoftwareRenderer(rendererInfo: string | null | undefined): boolean {
  if (typeof rendererInfo !== "string" || rendererInfo.length === 0) return false;
  try {
    return /swiftshader|llvmpipe|software/i.test(rendererInfo);
  } catch {
    return false;
  }
}

/**
 * 设备默认档：只看 (pointer: coarse) 与视口短边 < 720px；
 * 不看 maxTouchPoints，也不读取 ?touch=1；matchMedia 缺失或探测异常按 med。
 * 粗指针/窄屏落到 low，其余为 med；high 永不自动进入。
 */
export function deviceDefaultTier(
  matchMedia: QualityMatchMedia | null | undefined,
  viewportShortEdge?: number,
): QualityTier {
  if (typeof matchMedia !== "function") return "med";
  let coarse = false;
  try {
    coarse = matchMedia("(pointer: coarse)").matches === true;
  } catch {
    return "med";
  }
  const shortEdge = typeof viewportShortEdge === "number" && Number.isFinite(viewportShortEdge);
  return coarse || (shortEdge && viewportShortEdge < 720) ? "low" : "med";
}

/** 优先级：显式 ?quality > 软件渲染器自动降档 > 设备默认。 */
export function resolveQuality(input: QualityResolveInput): QualityResolution {
  const explicit = parseQuality(input.requested);
  if (explicit !== null) return { tier: explicit, source: "explicit" };
  if (isSoftwareRenderer(input.rendererInfo)) return { tier: "low", source: "software" };
  return { tier: deviceDefaultTier(input.matchMedia, input.viewportShortEdge), source: "device" };
}

/** 临时创建 WebGL 上下文探测渲染器字符串；任何失败返回 null（视为非软件）。 */
export function probeRendererInfo(): string | null {
  try {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") || canvas.getContext("webgl")) as
      | WebGLRenderingContext
      | WebGL2RenderingContext
      | null;
    if (!gl) return null;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const raw = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const info = typeof raw === "string" ? raw : null;
    try {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      // 释放探测上下文失败不影响判定。
    }
    return info;
  } catch {
    return null;
  }
}

/** 浏览器入口：读取 location.search、设备信号与临时 WebGL 渲染器字符串。 */
export function detectQuality(search?: string): QualityResolution {
  let query = search;
  let matchMedia: QualityMatchMedia | null = null;
  let shortEdge = Number.POSITIVE_INFINITY;
  try {
    if (typeof window !== "undefined") {
      if (query === undefined) query = window.location?.search ?? "";
      if (typeof window.matchMedia === "function") matchMedia = window.matchMedia.bind(window);
      const w = Number(window.innerWidth);
      const h = Number(window.innerHeight);
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) shortEdge = Math.min(w, h);
    }
  } catch {
    // 探测异常按非软件、设备默认处理。
  }
  const requested = readQualityParam(query ?? "");
  const explicit = parseQuality(requested);
  const rendererInfo = explicit === null ? probeRendererInfo() : null;
  return resolveQuality({ requested, rendererInfo, matchMedia, viewportShortEdge: shortEdge });
}
