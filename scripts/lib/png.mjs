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

/**
 * 纯函数：比较两张同尺寸截图（按 RGB 通道，忽略 alpha）。
 * 返回 { meanAbsDiff (0–255), changedRatio (任一通道差 > pixelThreshold 的像素占比), maxDiff, pixels }。
 */
export function comparePngImages(a, b, pixelThreshold = 24) {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`尺寸不一致：${a.width}x${a.height} vs ${b.width}x${b.height}`);
  }
  const pixels = a.width * a.height;
  let diffSum = 0;
  let changed = 0;
  let maxDiff = 0;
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
  }
  return {
    pixels,
    meanAbsDiff: diffSum / (pixels * 3),
    changedRatio: changed / pixels,
    maxDiff,
  };
}
