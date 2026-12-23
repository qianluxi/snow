import { readFileSync } from "node:fs";
import { decodePng } from "./png.mjs";

const lumaAt = (image, x, y) => {
  const i = (y * image.width + x) * image.channels;
  return 0.299 * image.data[i] + 0.587 * image.data[i + 1] + 0.114 * image.data[i + 2];
};

/**
 * 纯函数：上半画面（0–60%）低梯度平滑像素占比，用于量化“空旷天空”比例。
 * 天空平滑渐变/薄云梯度 < 3/255，地形、林线、终点门与远山细节会把指标拉低。
 */
export function emptyUpperRatio(image, { maxGradientSum = 3, yMax = 0.6 } = {}) {
  const { width, height, channels, data } = image;
  const limit = Math.max(1, Math.floor(height * yMax) - 1);
  let n = 0;
  let smooth = 0;
  for (let y = 1; y < limit; y++) {
    for (let x = 1; x < width - 1; x++) {
      const base = (y * width + x) * channels;
      // 排除明显非天空（如红/暖色终点门、暗色前景），只统计偏蓝亮区的平滑像素。
      if (data[base + 2] < data[base] - 5) continue;
      const c = lumaAt(image, x, y);
      const gradient =
        Math.abs(lumaAt(image, x + 1, y) - c) +
        Math.abs(lumaAt(image, x - 1, y) - c) +
        Math.abs(lumaAt(image, x, y + 1) - c) +
        Math.abs(lumaAt(image, x, y - 1) - c);
      n += 1;
      if (gradient < maxGradientSum) smooth += 1;
    }
  }
  return n > 0 ? smooth / n : 0;
}

/**
 * 终点门在终点机位的已知屏幕区域（归一化坐标，保守覆盖立柱/横幅投影）：
 * 门位于 z=FINISH_Z+6、x=±4.2 m、高约 3 m，在 z830 机位落在画面中央下部 y≈0.60–0.72。
 * mountainEdge 只统计真实山体/森林边缘，遮掉已知门区域，避免门边缘被误计为远山结构。
 */
export const FINISH_GATE_SCREEN_MASK = Object.freeze({ x0: 0.34, y0: 0.56, x1: 0.66, y1: 0.76 });

/**
 * 纯函数：给定归一化区域的平均水平梯度（0–255），作为远山/山体边缘能量指标。
 * 判定逻辑：逐像素统计上半画面（默认 y=0.12–0.50）水平相邻亮度差；默认跳过
 * FINISH_GATE_SCREEN_MASK 内已知终点门屏幕区域（仅几何 mask，不放宽其余阈值）。
 */
export function edgeEnergy(
  image,
  rect = { x0: 0.1, y0: 0.12, x1: 0.9, y1: 0.5 },
  { maskRects = [FINISH_GATE_SCREEN_MASK] } = {},
) {
  const { width, height } = image;
  const x0 = Math.max(1, Math.floor(width * rect.x0));
  const x1 = Math.min(width - 2, Math.floor(width * rect.x1));
  const y0 = Math.max(0, Math.floor(height * rect.y0));
  const y1 = Math.min(height - 1, Math.floor(height * rect.y1));
  const masks = Array.isArray(maskRects) ? maskRects : [];
  let sum = 0;
  let count = 0;
  for (let y = y0; y <= y1; y++) {
    const ny = (y + 0.5) / height;
    for (let x = x0; x <= x1; x++) {
      const nx = (x + 0.5) / width;
      if (masks.some((mask) => nx >= mask.x0 && nx <= mask.x1 && ny >= mask.y0 && ny <= mask.y1)) continue;
      sum += Math.abs(lumaAt(image, x + 1, y) - lumaAt(image, x, y));
      count += 1;
    }
  }
  return count > 0 ? sum / count : 0;
}

/** 纯函数：给定归一化区域亮度标准差（雪面变化系数指标）。 */
export function snowStd(image, rect = { x0: 0.15, y0: 0.45, x1: 0.85, y1: 0.82 }) {
  const { width, height } = image;
  const x0 = Math.max(0, Math.floor(width * rect.x0));
  const x1 = Math.min(width, Math.floor(width * rect.x1));
  const y0 = Math.max(0, Math.floor(height * rect.y0));
  const y1 = Math.min(height, Math.floor(height * rect.y1));
  let n = 0;
  let sum = 0;
  let sum2 = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const l = lumaAt(image, x, y);
      n += 1;
      sum += l;
      sum2 += l * l;
    }
  }
  if (n === 0) return 0;
  const mean = sum / n;
  return Math.sqrt(Math.max(0, sum2 / n - mean * mean));
}

const isForestGreen = (image, x, y) => {
  const i = (y * image.width + x) * image.channels;
  const r = image.data[i];
  const g = image.data[i + 1];
  const b = image.data[i + 2];
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  return luma < 150 && g > r + 4 && g > b + 2;
};

/** 纯函数：深绿松林像素占比（侧边带，避开中央骑手/雪道）。 */
export function forestGreenRatio(image) {
  const { width, height } = image;
  let green = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x / width > 0.33 && x / width < 0.67) continue;
      if (isForestGreen(image, x, y)) green += 1;
    }
  }
  return green / (width * height);
}

/** 纯函数：侧边带中出现松林像素的纵向行覆盖率（0–1，越大表示林线越连续）。 */
export function forestRowCoverage(image) {
  const { width, height } = image;
  const rowHit = new Uint8Array(height);
  let hitRows = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x / width > 0.15 && x / width < 0.85) continue;
      if (isForestGreen(image, x, y)) {
        rowHit[y] = 1;
        break;
      }
    }
    if (rowHit[y]) hitRows += 1;
  }
  return hitRows / height;
}

/** 纯函数：汇总一张截图的美术验收指标。 */
export function analyzeImage(image) {
  return {
    emptyUpper: emptyUpperRatio(image),
    mountainEdge: edgeEnergy(image),
    snowStd: snowStd(image),
    forestGreen: forestGreenRatio(image),
    forestRowCoverage: forestRowCoverage(image),
  };
}

export function analyzeFile(file) {
  return analyzeImage(decodePng(readFileSync(file)));
}
