import { inflateSync } from "node:zlib";

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * 纯函数：解码 8 位、非隔行、RGB/RGBA 的 PNG（Chromium canvas toDataURL 输出格式）。
 * 返回 { width, height, channels, data }，data 为按行排列的原始通道字节。
 */
export function decodePng(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length < 8 || PNG_SIGNATURE.some((byte, i) => buf[i] !== byte)) {
    throw new Error("PNG 签名无效");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > buf.length) throw new Error("PNG 数据块越界");
    if (type === "IHDR") {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      interlace = buf[dataStart + 12];
    } else if (type === "IDAT") {
      idat.push(buf.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) {
    throw new Error(`不支持的 PNG 格式：bitDepth=${bitDepth} colorType=${colorType} interlace=${interlace}`);
  }
  if (!(width > 0 && height > 0)) throw new Error("PNG 尺寸无效");
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(idat));
  if (raw.length < (stride + 1) * height) throw new Error("PNG 像素数据不足");
  const out = new Uint8Array(stride * height);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const rowStartOut = y * stride;
    const row = out.subarray(rowStartOut, rowStartOut + stride);
    for (let x = 0; x < stride; x++) {
      const byte = raw[rowStart + x];
      const a = x >= channels ? row[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let value;
      if (filter === 0) value = byte;
      else if (filter === 1) value = byte + a;
      else if (filter === 2) value = byte + b;
      else if (filter === 3) value = byte + ((a + b) >> 1);
      else if (filter === 4) value = byte + paeth(a, b, c);
      else throw new Error(`未知 PNG 行滤波类型 ${filter}`);
      row[x] = value & 0xff;
    }
    prev = row;
  }
  return { width, height, channels, data: out };
}

/** 区域划分（归一化坐标，专家意见4 四：天空/远山、雪坡、骑手、森林/障碍物独立检测）。 */
export const REGION_DEFS = Object.freeze({
  skyMountains: Object.freeze([{ x0: 0, y0: 0, x1: 1, y1: 0.36 }]),
  slope: Object.freeze([{ x0: 0.08, y0: 0.36, x1: 0.92, y1: 0.8 }]),
  rider: Object.freeze([{ x0: 0.3, y0: 0.55, x1: 0.7, y1: 0.98 }]),
  forest: Object.freeze([
    { x0: 0, y0: 0.22, x1: 0.32, y1: 0.78 },
    { x0: 0.68, y0: 0.22, x1: 1, y1: 0.78 },
  ]),
});

function lumaAt(image, pixelIndex) {
  const base = pixelIndex * image.channels;
  const r = image.data[base];
  const g = image.data[base + 1];
  const b = image.data[base + 2];
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function ssimFromSums(n, sumA, sumB, sumA2, sumB2, sumAB) {
  if (n <= 0) return 1;
  const meanA = sumA / n;
  const meanB = sumB / n;
  const varA = Math.max(0, sumA2 / n - meanA * meanA);
  const varB = Math.max(0, sumB2 / n - meanB * meanB);
  const cov = sumAB / n - meanA * meanB;
  const c1 = 6.5025;
  const c2 = 58.5225;
  return ((2 * meanA * meanB + c1) * (2 * cov + c2)) / ((meanA * meanA + meanB * meanB + c1) * (varA + varB + c2));
}

/**
 * 纯函数：全局结构相似性 SSIM（0–1，按亮度均值/方差/协方差计算，专家意见4 四）。
 */
export function computeSsim(a, b) {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`尺寸不一致：${a.width}x${a.height} vs ${b.width}x${b.height}`);
  }
  const pixels = a.width * a.height;
  let sumA = 0;
  let sumB = 0;
  let sumA2 = 0;
  let sumB2 = 0;
  let sumAB = 0;
  for (let p = 0; p < pixels; p++) {
    const la = lumaAt(a, p);
    const lb = lumaAt(b, p);
    sumA += la;
    sumB += lb;
    sumA2 += la * la;
    sumB2 += lb * lb;
    sumAB += la * lb;
  }
  return ssimFromSums(pixels, sumA, sumB, sumA2, sumB2, sumAB);
}

/** 纯函数：在给定归一化矩形集内计算像素差与 SSIM。 */
function regionMetrics(a, b, rects, pixelThreshold) {
  const width = a.width;
  const height = a.height;
  const stepA = a.channels;
  const stepB = b.channels;
  let pixels = 0;
  let diffSum = 0;
  let changed = 0;
  let maxDiff = 0;
  let sumA = 0;
  let sumB = 0;
  let sumA2 = 0;
  let sumB2 = 0;
  let sumAB = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let inside = false;
      for (const rect of rects) {
        const px = (x + 0.5) / width;
        const py = (y + 0.5) / height;
        if (px >= rect.x0 && px <= rect.x1 && py >= rect.y0 && py <= rect.y1) {
          inside = true;
          break;
        }
      }
      if (!inside) continue;
      const p = y * width + x;
      const ia = p * stepA;
      const ib = p * stepB;
      const dr = Math.abs(a.data[ia] - b.data[ib]);
      const dg = Math.abs(a.data[ia + 1] - b.data[ib + 1]);
      const db = Math.abs(a.data[ia + 2] - b.data[ib + 2]);
      const max = Math.max(dr, dg, db);
      diffSum += dr + dg + db;
      if (max > pixelThreshold) changed += 1;
      if (max > maxDiff) maxDiff = max;
      const la = lumaAt(a, p);
      const lb = lumaAt(b, p);
      sumA += la;
      sumB += lb;
      sumA2 += la * la;
      sumB2 += lb * lb;
      sumAB += la * lb;
      pixels += 1;
    }
  }
  return {
    pixels,
    meanAbsDiff: pixels > 0 ? diffSum / (pixels * 3) : 0,
    changedRatio: pixels > 0 ? changed / pixels : 0,
    maxDiff,
    ssim: ssimFromSums(pixels, sumA, sumB, sumA2, sumB2, sumAB),
  };
}

/**
 * 纯函数：按区域比较两张同尺寸截图（专家意见4 四：至少区分天空/远山、雪坡、骑手、森林）。
 * 返回 { skyMountains, slope, rider, forest }，每区含 meanAbsDiff/changedRatio/maxDiff/ssim/pixels。
 */
export function comparePngRegions(a, b, pixelThreshold = 24) {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`尺寸不一致：${a.width}x${a.height} vs ${b.width}x${b.height}`);
  }
  const out = {};
  for (const [name, rects] of Object.entries(REGION_DEFS)) {
    out[name] = regionMetrics(a, b, rects, pixelThreshold);
  }
  return out;
}

/**
 * 纯函数：综合全局均值/变化比例/SSIM 与四区域指标，给出单张截图验收结论（专家意见4 四）。
 * 即使局部区域变化未拉高全图平均差，区域均值或区域 SSIM 超限也会判失败。
 */
export function evaluateImageComparison(a, b, options = {}) {
  const pick = (value, fallback) => (typeof value === "number" && !Number.isNaN(value) ? value : fallback);
  const maxMean = pick(options.maxMean, 6);
  const maxChanged = pick(options.maxChanged, 0.2);
  const pixelThreshold = pick(options.pixelThreshold, 24);
  const maxRegionMean = pick(options.maxRegionMean, 8);
  const maxRegionChanged = pick(options.maxRegionChanged, 0.35);
  const minSsim = pick(options.minSsim, 0.9);
  const diff = comparePngImages(a, b, pixelThreshold);
  const regions = comparePngRegions(a, b, pixelThreshold);
  const failedRegions = Object.entries(regions)
    .filter(
      ([, metrics]) =>
        metrics.pixels > 0 &&
        (metrics.meanAbsDiff > maxRegionMean ||
          metrics.changedRatio > maxRegionChanged ||
          metrics.ssim < minSsim),
    )
    .map(([name]) => name);
  const ssimPass = diff.ssim >= minSsim;
  const pass = diff.meanAbsDiff <= maxMean && diff.changedRatio <= maxChanged && ssimPass && failedRegions.length === 0;
  return { ...diff, regions, failedRegions, ssimPass, pass };
}

/**
 * 纯函数：比较两张同尺寸截图（按 RGB 通道，忽略 alpha）。
 * 返回 { meanAbsDiff (0–255), changedRatio (任一通道差 > pixelThreshold 的像素占比), maxDiff, ssim, pixels }。
 */
export function comparePngImages(a, b, pixelThreshold = 24) {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`尺寸不一致：${a.width}x${a.height} vs ${b.width}x${b.height}`);
  }
  const pixels = a.width * a.height;
  let diffSum = 0;
  let changed = 0;
  let maxDiff = 0;
  let sumA = 0;
  let sumB = 0;
  let sumA2 = 0;
  let sumB2 = 0;
  let sumAB = 0;
  const stepA = a.channels;
  const stepB = b.channels;
  for (let p = 0; p < pixels; p++) {
    const ia = p * stepA;
    const ib = p * stepB;
    const dr = Math.abs(a.data[ia] - b.data[ib]);
    const dg = Math.abs(a.data[ia + 1] - b.data[ib + 1]);
    const db = Math.abs(a.data[ia + 2] - b.data[ib + 2]);
    diffSum += dr + dg + db;
    const max = Math.max(dr, dg, db);
    if (max > pixelThreshold) changed += 1;
    if (max > maxDiff) maxDiff = max;
    const la = lumaAt(a, p);
    const lb = lumaAt(b, p);
    sumA += la;
    sumB += lb;
    sumA2 += la * la;
    sumB2 += lb * lb;
    sumAB += la * lb;
  }
  return {
    pixels,
    meanAbsDiff: diffSum / (pixels * 3),
    changedRatio: changed / pixels,
    maxDiff,
    ssim: ssimFromSums(pixels, sumA, sumB, sumA2, sumB2, sumAB),
  };
}
