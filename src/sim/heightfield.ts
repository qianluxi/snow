import {
  CORRIDOR_BOTTOM_HALF_WIDTH,
  CORRIDOR_TOP_HALF_WIDTH,
  FINISH_Z,
  MAIN_SLOPE_LENGTH,
  PLATFORM_END,
  SLOPE_END_DEG,
  SLOPE_START_DEG,
} from "../config.ts";

export interface Normal {
  nx: number;
  ny: number;
  nz: number;
}

export interface ProfileSample {
  z: number;
  y: number;
  slopeDeg: number;
}

const DEG = Math.PI / 180;
const THETA_START = SLOPE_START_DEG * DEG;
const THETA_END = SLOPE_END_DEG * DEG;
const THETA_RATE = (THETA_END - THETA_START) / MAIN_SLOPE_LENGTH;
const MAIN_END = PLATFORM_END + MAIN_SLOPE_LENGTH;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 唯一主降坡：z 越大越低，解析可导且单调下降。 */
export function baseHeight(z: number): number {
  if (z <= PLATFORM_END) return 0;
  if (z <= MAIN_END) {
    const s = z - PLATFORM_END;
    // integral_0^s tan(theta0 + k*u) du = (1/k) * ln(cos(theta0) / cos(theta0 + k*s))
    return -(1 / THETA_RATE) * Math.log(Math.cos(THETA_START) / Math.cos(THETA_START + THETA_RATE * s));
  }
  const endHeight = -(1 / THETA_RATE) * Math.log(Math.cos(THETA_START) / Math.cos(THETA_END));
  return endHeight - Math.tan(THETA_END) * (z - MAIN_END);
}

/** 幅度有界的侧坡/雪包/半管感塑形，主坡段不会产生逆坡。 */
export function sideHeight(x: number, z: number): number {
  return (
    0.8 * Math.sin(0.021 * x + 0.007 * z) +
    0.8 * Math.sin(0.011 * z - 0.013 * x) +
    0.5 * Math.sin(0.03 * z + 0.005 * x) +
    1.9 * Math.tanh(x / 70) * Math.sin(z / 450 + 0.6)
  );
}

/** 低频细节，幅度 ±0.4 m。 */
export function detailHeight(x: number, z: number): number {
  return (
    0.22 * Math.sin(0.09 * x + 0.035 * z) +
    0.12 * Math.sin(0.05 * z - 0.1 * x) +
    0.06 * Math.sin(0.13 * x + 0.09 * z)
  );
}

/** 出发平台在 z ≤ 30 完全平坦，30–70 让侧向塑形平滑淡入，避免起点附近出现隆起。 */
function shapingScale(z: number): number {
  return smoothstep(PLATFORM_END, PLATFORM_END + 40, z);
}

/** 纯函数：雪堆外缘风吹雪脊系数（0.76–1.0），沿 z 形成小型起伏，左右对称。 */
export function snowBankWindFactor(z: number): number {
  const zz = Number.isFinite(z) ? z : 0;
  return 0.88 + 0.12 * Math.sin(zz * 0.17 + 0.7);
}

/**
 * 雪道横向起伏与大尺度雪包（专家意见4 二-4 / 三-问题3）：
 * 雪道中央相对平整；靠近边缘（t≈0.55–0.95）抬升成两侧积雪堆，越过边缘回落；
 * 叠加低频大尺度雪包（振幅 ≤ 0.4 m）与两侧雪堆（≤ 0.55 m），雪堆外缘带风吹小雪脊调制。
 * 直接进入 heightAt()，因此渲染地形、normalAt()/slopeDegAt() 与滑雪物理共用同一高度场。
 */
export function snowPackHeight(x: number, z: number): number {
  const safeX = Number.isFinite(x) ? x : 0;
  const safeZ = Number.isFinite(z) ? z : 0;
  const hw = corridorHalfWidth(safeZ);
  if (!(hw > 0)) return 0;
  const t = Math.abs(safeX) / hw;
  const ax = Math.abs(safeX);
  const bank =
    smoothstep(0.55, 0.95, t) * (1 - smoothstep(1.02, 1.55, t)) * 0.55 * snowBankWindFactor(safeZ);
  // 低频雪包沿用基线幅度：材质层叠加细微风吹雪纹即可丰富雪面，避免物理高度场大改影响手感/基线。
  const macro =
    0.24 * Math.sin(safeZ * 0.016 + ax * 0.006) + 0.16 * Math.sin(safeZ * 0.027 - ax * 0.011 + 1.3);
  return bank + macro;
}

export function heightAt(x: number, z: number): number {
  return baseHeight(z) + shapingScale(z) * (sideHeight(x, z) + detailHeight(x, z) + snowPackHeight(x, z));
}

export function corridorHalfWidth(z: number): number {
  const t = clamp(z / FINISH_Z, 0, 1);
  return CORRIDOR_TOP_HALF_WIDTH + (CORRIDOR_BOTTOM_HALF_WIDTH - CORRIDOR_TOP_HALF_WIDTH) * t;
}

export function heightGradient(x: number, z: number, eps = 0.25): { dhdx: number; dhdz: number } {
  const dhdx = (heightAt(x + eps, z) - heightAt(x - eps, z)) / (2 * eps);
  const dhdz = (heightAt(x, z + eps) - heightAt(x, z - eps)) / (2 * eps);
  return { dhdx, dhdz };
}

export function normalAt(x: number, z: number, eps = 0.25): Normal {
  const { dhdx, dhdz } = heightGradient(x, z, eps);
  const len = Math.hypot(-dhdx, 1, -dhdz);
  return { nx: -dhdx / len, ny: 1 / len, nz: -dhdz / len };
}

/** 沿 +z 滚落方向的局部坡度角（度）；正值为下坡。 */
export function slopeDegAt(x: number, z: number, eps = 0.5): number {
  const dhdz = (heightAt(x, z + eps) - heightAt(x, z - eps)) / (2 * eps);
  return Math.atan(-dhdz) / DEG;
}

export function sampleProfile(x: number, zStart: number, zEnd: number, steps: number): ProfileSample[] {
  const samples: ProfileSample[] = [];
  if (steps <= 0) return samples;
  for (let i = 0; i <= steps; i++) {
    const z = zStart + ((zEnd - zStart) * i) / steps;
    samples.push({ z, y: heightAt(x, z), slopeDeg: slopeDegAt(x, z) });
  }
  return samples;
}
