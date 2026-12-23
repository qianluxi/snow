import test from "node:test";
import assert from "node:assert/strict";

test("视觉差异：区域指标与 SSIM 可识别局部结构变化（专家意见4 四）", async () => {
  const png = (await import(new URL("../scripts/lib/png.mjs", import.meta.url).href)) as {
    REGION_DEFS: Record<string, unknown>;
    comparePngImages: (
      a: { width: number; height: number; channels: number; data: Uint8Array },
      b: { width: number; height: number; channels: number; data: Uint8Array },
      threshold?: number,
    ) => { meanAbsDiff: number; changedRatio: number; maxDiff: number; ssim: number };
    comparePngRegions: (
      a: { width: number; height: number; channels: number; data: Uint8Array },
      b: { width: number; height: number; channels: number; data: Uint8Array },
      threshold?: number,
    ) => Record<string, { meanAbsDiff: number; changedRatio: number; maxDiff: number; ssim: number; pixels: number }>;
    computeSsim: (
      a: { width: number; height: number; channels: number; data: Uint8Array },
      b: { width: number; height: number; channels: number; data: Uint8Array },
    ) => number;
    evaluateImageComparison: (
      a: { width: number; height: number; channels: number; data: Uint8Array },
      b: { width: number; height: number; channels: number; data: Uint8Array },
      options?: {
        maxMean?: number;
        maxChanged?: number;
        pixelThreshold?: number;
        maxRegionMean?: number;
        maxRegionChanged?: number;
        minSsim?: number;
      },
    ) => {
      pass: boolean;
      failedRegions: string[];
      ssimPass: boolean;
      meanAbsDiff: number;
      changedRatio: number;
      ssim: number;
    };
  };
  const width = 8;
  const height = 8;
  const channels = 4;
  type Image = { width: number; height: number; channels: number; data: Uint8Array };
  const make = (rgb: (x: number, y: number) => [number, number, number]): Image => {
    const data = new Uint8Array(width * height * channels);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [r, g, b] = rgb(x, y);
        const base = (y * width + x) * channels;
        data[base] = r;
        data[base + 1] = g;
        data[base + 2] = b;
        data[base + 3] = 255;
      }
    }
    return { width, height, channels, data };
  };

  const base = make(() => [120, 140, 160]);
  const same = make(() => [120, 140, 160]);
  const diff = png.comparePngImages(base, same);
  assert.equal(diff.meanAbsDiff, 0);
  assert.equal(diff.changedRatio, 0);
  assert.ok(Math.abs(diff.ssim - 1) < 1e-9);
  assert.ok(Math.abs(png.computeSsim(base, same) - 1) < 1e-9);

  const skyChanged = make((_x, y) => (y < 3 ? [200, 40, 40] : [120, 140, 160]));
  const changedDiff = png.comparePngImages(base, skyChanged);
  assert.ok(changedDiff.meanAbsDiff > 10);
  assert.ok(changedDiff.ssim < 0.99, "局部天空变化应被 SSIM 识别");
  const regions = png.comparePngRegions(base, skyChanged);
  for (const name of Object.keys(png.REGION_DEFS)) assert.ok(regions[name].pixels > 0, `区域 ${name} 应覆盖像素`);
  assert.ok(regions.skyMountains.meanAbsDiff > 10, "天空/远山区域应检测到明显差异");
  assert.ok(regions.skyMountains.ssim < 0.99, "天空/远山区域 SSIM 应下降");
  assert.equal(regions.slope.meanAbsDiff, 0, "未变化的雪坡区域应保持 0 差异");
  assert.ok(regions.forest.meanAbsDiff > 0, "森林区域重叠部分应检测到变化");
  assert.equal(regions.rider.meanAbsDiff, 0, "未变化的骑手区域应保持 0 差异");
  const riderChanged = make((x, y) => (x >= 3 && x < 5 && y >= 4 ? [200, 40, 40] : [120, 140, 160]));
  const riderRegions = png.comparePngRegions(base, riderChanged);
  assert.ok(riderRegions.rider.meanAbsDiff > 0, "骑手区域应独立检测到变化");
  assert.equal(riderRegions.skyMountains.meanAbsDiff, 0, "天空/远山区域不应受骑手变化影响");

  const badSize = { ...same, width: 4, data: new Uint8Array(4 * height * channels) };
  assert.throws(() => png.comparePngImages(base, badSize), /尺寸不一致/);
  assert.throws(() => png.comparePngRegions(base, badSize), /尺寸不一致/);

  // 局部区域明显变化但全图均值很小时，区域规则必须单独判失败（专家意见4 四）。
  const tiny = make(() => [5, 5, 5]);
  const localPatch = make((x, y) => (x === 0 && y === 0 ? [255, 255, 255] : [5, 5, 5]));
  const regionStrict = png.evaluateImageComparison(tiny, localPatch, {
    maxMean: 6,
    maxChanged: 0.2,
    pixelThreshold: 24,
    maxRegionMean: 5,
    minSsim: 0,
  });
  assert.ok(regionStrict.meanAbsDiff < 6, "全局平均差应仍低于 6/255");
  assert.equal(regionStrict.pass, false, "局部区域变化必须由区域指标拦截");
  assert.ok(regionStrict.failedRegions.includes("skyMountains"), `应命中天空/远山区域：${regionStrict.failedRegions}`);
  const regionLoose = png.evaluateImageComparison(tiny, localPatch, {
    maxMean: 6,
    maxChanged: 0.2,
    pixelThreshold: 24,
    maxRegionMean: 12,
    minSsim: 0,
  });
  assert.equal(regionLoose.pass, true, "放宽区域阈值后同一差异应可通过");
  const ssimStrict = png.evaluateImageComparison(tiny, localPatch, { minSsim: 0.999 });
  assert.equal(ssimStrict.ssimPass, false, "结构相似性阈值应能单独拦截");
  // Infinity 阈值用于黄金基线等“只取指标不设门禁”的场景，不应被回退成默认 6/8 阈值。
  const unlimited = png.evaluateImageComparison(tiny, localPatch, {
    maxMean: Number.POSITIVE_INFINITY,
    maxChanged: 1,
    maxRegionMean: Number.POSITIVE_INFINITY,
    minSsim: 0,
    pixelThreshold: 24,
  });
  assert.equal(unlimited.pass, true, "Infinity 阈值应保持不限制，而不是回退默认阈值");
  assert.equal(unlimited.failedRegions.length, 0);
  // 区域变化像素比例超限也应独立拦截（即使区域均值/SSIM/全图指标都在宽松阈值内）。
  const skyAllChanged = make((_x, y) => (y < 3 ? [150, 170, 190] : [120, 140, 160]));
  const regionChangedFail = png.evaluateImageComparison(base, skyAllChanged, {
    maxMean: 100,
    maxChanged: 1,
    pixelThreshold: 24,
    maxRegionMean: 100,
    maxRegionChanged: 0.35,
    minSsim: 0,
  });
  assert.equal(regionChangedFail.pass, false);
  assert.ok(regionChangedFail.failedRegions.includes("skyMountains"));
  const regionChangedPass = png.evaluateImageComparison(base, skyAllChanged, {
    maxMean: 100,
    maxChanged: 1,
    pixelThreshold: 24,
    maxRegionMean: 100,
    maxRegionChanged: 1,
    minSsim: 0,
  });
  assert.equal(regionChangedPass.pass, true);
});

test("构建元数据校验：源码哈希确定且可检测过期构建（专家意见4 四）", async () => {
  const cdp = (await import(new URL("../scripts/lib/cdp.mjs", import.meta.url).href)) as {
    sourceHash: () => string;
    distAssetsHash: () => string | null;
    verifyBuildMeta: () => {
      ok: boolean;
      reason?: string;
      meta?: { sourceHash?: string; assetHash?: string; gitCommit?: string };
    };
  };
  const first = cdp.sourceHash();
  const second = cdp.sourceHash();
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(first, second, "源码哈希应确定可复现");
  const assetFirst = cdp.distAssetsHash();
  const assetSecond = cdp.distAssetsHash();
  if (assetFirst !== null) {
    assert.match(assetFirst, /^[0-9a-f]{64}$/);
    assert.equal(assetFirst, assetSecond, "dist 资源哈希应确定可复现");
  }
  const check = cdp.verifyBuildMeta();
  assert.equal(typeof check.ok, "boolean");
  if (check.ok) {
    assert.equal(check.meta?.sourceHash, first);
    assert.equal(check.meta?.assetHash, assetFirst);
  } else {
    assert.equal(typeof check.reason, "string");
  }
});
