import test from "node:test";
import assert from "node:assert/strict";
import {
  ADAPTIVE_DPR_MIN,
  QUALITY_PROFILES,
  QUALITY_TIERS,
  adaptiveDprWindow,
  detectQuality,
  deviceDefaultTier,
  isSoftwareRenderer,
  parseDpr,
  parseQuality,
  qualityProfile,
  readDprParam,
  readQualityParam,
  resolveQuality,
  type QualityMatchMedia,
} from "../src/quality.ts";
import { ENV_LIGHT_TOKENS, LOW_LIGHT_TOKENS, STYLE } from "../src/style.ts";

const fineWide: QualityMatchMedia = () => ({ matches: false });
const coarse: QualityMatchMedia = (query) => ({ matches: query === "(pointer: coarse)" });

test("显式 ?quality 优先级最高：覆盖软件渲染器与设备信号，high 可显式进入", () => {
  for (const tier of QUALITY_TIERS) {
    const result = resolveQuality({
      requested: tier,
      rendererInfo: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))",
      matchMedia: coarse,
      viewportShortEdge: 360,
    });
    assert.deepEqual(result, { tier, source: "explicit" });
  }
  assert.deepEqual(parseQuality(" HIGH "), "high");
  assert.equal(parseQuality("ultra"), null);
  assert.equal(parseQuality(""), null);
  assert.equal(parseQuality(null), null);
});

test("非法/缺省显式值回落：软件渲染器自动降为 low（source=software）", () => {
  for (const info of [
    "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
    "llvmpipe (LLVM 15.0.7, 256 bits)",
    "Microsoft Basic Render Driver (software)",
    "SWIFTSHADER",
  ]) {
    assert.equal(isSoftwareRenderer(info), true, info);
    assert.deepEqual(resolveQuality({ requested: "ultra", rendererInfo: info, matchMedia: fineWide, viewportShortEdge: 1280 }), {
      tier: "low",
      source: "software",
    });
  }
  assert.deepEqual(resolveQuality({ requested: "  ", rendererInfo: "llvmpipe", matchMedia: fineWide }), {
    tier: "low",
    source: "software",
  });
});

test("renderer 信息缺失/空串/硬件字符串视为非软件，走设备默认", () => {
  for (const info of [null, undefined, "", "ANGLE (NVIDIA GeForce RTX 4070 Direct3D11)", "Apple M3"]) {
    assert.equal(isSoftwareRenderer(info), false, String(info));
    assert.deepEqual(resolveQuality({ rendererInfo: info, matchMedia: fineWide, viewportShortEdge: 1280 }), {
      tier: "med",
      source: "device",
    });
  }
});

test("设备默认：粗指针 → low；精细指针宽屏 → med；high 永不自动进入", () => {
  assert.equal(deviceDefaultTier(coarse, 1280), "low");
  assert.equal(deviceDefaultTier(fineWide, 1280), "med");
  assert.deepEqual(resolveQuality({ rendererInfo: "ANGLE (Apple M3)", matchMedia: coarse, viewportShortEdge: 900 }), {
    tier: "low",
    source: "device",
  });
  for (const info of [null, "ANGLE (NVIDIA GeForce RTX 4070)"]) {
    const result = resolveQuality({ rendererInfo: info, matchMedia: fineWide, viewportShortEdge: 800 });
    assert.notEqual(result.tier, "high");
  }
});

test("视口短边阈值：<720 为 low，=720 为 med", () => {
  assert.equal(deviceDefaultTier(fineWide, 719), "low");
  assert.equal(deviceDefaultTier(fineWide, 360), "low");
  assert.equal(deviceDefaultTier(fineWide, 720), "med");
  assert.equal(deviceDefaultTier(fineWide, 1280), "med");
  assert.equal(deviceDefaultTier(fineWide, Number.POSITIVE_INFINITY), "med");
  assert.equal(deviceDefaultTier(fineWide), "med");
});

test("matchMedia 缺失或抛错按 med（即使视口短边很小）", () => {
  assert.equal(deviceDefaultTier(null, 360), "med");
  assert.equal(deviceDefaultTier(undefined, 360), "med");
  const throwing: QualityMatchMedia = () => {
    throw new Error("matchMedia unavailable");
  };
  assert.equal(deviceDefaultTier(throwing, 360), "med");
  assert.deepEqual(resolveQuality({ matchMedia: null, viewportShortEdge: 360, rendererInfo: null }), {
    tier: "med",
    source: "device",
  });
});

test("?touch=1 不参与定档；quality 只看 quality 参数", () => {
  assert.equal(readQualityParam("?touch=1"), null);
  assert.equal(readQualityParam("?touch=1&quality=low"), "low");
  assert.equal(readQualityParam("?seed=1"), null);
  assert.deepEqual(resolveQuality({ requested: readQualityParam("?touch=1"), matchMedia: fineWide, viewportShortEdge: 1280 }), {
    tier: "med",
    source: "device",
  });
  assert.deepEqual(resolveQuality({ requested: readQualityParam("?touch=1&quality=high"), matchMedia: fineWide }), {
    tier: "high",
    source: "explicit",
  });
});

test("detectQuality 读取 query 与 window 信号（显式/缺失 matchMedia）", () => {
  const originalWindow = globalThis.window;
  try {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: { location: { search: "?quality=low&touch=1" }, innerWidth: 1280, innerHeight: 800, matchMedia: fineWide },
    });
    assert.deepEqual(detectQuality(), { tier: "low", source: "explicit" });

    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: { location: { search: "" }, innerWidth: 360, innerHeight: 640 },
    });
    assert.deepEqual(detectQuality(), { tier: "med", source: "device" });
  } finally {
    Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: originalWindow });
  }
});

test("三档配置：med 无后处理 DPR 上限 2；low 跳过 PMREM；阴影 90m/2048；high 后处理", () => {
  const low = qualityProfile("low");
  const med = qualityProfile("med");
  const high = qualityProfile("high");
  assert.equal(QUALITY_PROFILES.med, med);
  assert.equal(med.dprCap, 2);
  assert.equal(high.dprCap, 2);
  assert.equal(med.postprocess, false);
  assert.equal(med.pmrem, true);
  assert.equal(med.shadows, true);
  assert.equal(med.shadowRange, 90);
  assert.equal(med.shadowMapSize, 2048);
  assert.equal(med.blobShadowOpacity > 0, true);
  assert.equal(low.pmrem, false);
  assert.equal(low.shadows, false);
  assert.equal(low.postprocess, false);
  assert.equal(low.dprCap, 1);
  assert.equal(high.postprocess, true);
  assert.equal(high.pmrem, true);
  assert.equal(high.shadowRange, 90);
  assert.equal(high.shadowMapSize, 2048);
  assert.equal(high.snowCount > med.snowCount && med.snowCount > low.snowCount, true);
  assert.equal(high.snowSize >= med.snowSize && med.snowSize >= low.snowSize, true);
});

test("style.ts 颜色 token 均为 sRGB hex；low 跳过 PMREM 的灯光/雾 token 齐备", () => {
  const hex = /^#[0-9a-f]{6}$/i;
  for (const [name, value] of Object.entries(STYLE)) {
    assert.match(value, hex, `STYLE.${name} 应为 sRGB hex`);
  }
  for (const tokens of [ENV_LIGHT_TOKENS, LOW_LIGHT_TOKENS]) {
    assert.match(tokens.hemiSky, hex);
    assert.match(tokens.hemiGround, hex);
    assert.match(tokens.sunColor, hex);
    assert.match(tokens.fillColor, hex);
    assert.match(tokens.fogColor, hex);
    assert.ok(Number.isFinite(tokens.hemiIntensity) && tokens.hemiIntensity > 0);
    assert.ok(Number.isFinite(tokens.sunIntensity) && tokens.sunIntensity > 0);
    assert.ok(Number.isFinite(tokens.fillIntensity) && tokens.fillIntensity >= 0);
    assert.ok(tokens.fogNear > 0 && tokens.fogFar > tokens.fogNear);
  }
  assert.equal(LOW_LIGHT_TOKENS.fogColor, STYLE.skyHorizon);
  assert.equal(ENV_LIGHT_TOKENS.fogColor, STYLE.skyHorizon);
});

test("?dpr= 覆盖解析：仅接受 0.5–3 的有限正数", () => {
  assert.equal(parseDpr("1.5"), 1.5);
  assert.equal(parseDpr("0.5"), 0.5);
  assert.equal(parseDpr("3"), 3);
  assert.equal(parseDpr("0.4"), null);
  assert.equal(parseDpr("3.5"), null);
  assert.equal(parseDpr("abc"), null);
  assert.equal(parseDpr(""), null);
  assert.equal(parseDpr(null), null);
  assert.equal(readDprParam("?dpr=1.25&quality=low"), 1.25);
  assert.equal(readDprParam("?quality=low"), null);
  assert.equal(readDprParam(""), null);
});

test("自适应分辨率：p95>22ms 降 15%（下限 0.75），连续 300 帧 <14ms 升 0.05（上限 1）", () => {
  assert.deepEqual(adaptiveDprWindow(1, 25, 0), { scale: 0.85, upFrames: 0 });
  assert.deepEqual(adaptiveDprWindow(0.85, 30, 120), { scale: ADAPTIVE_DPR_MIN, upFrames: 0 });
  assert.deepEqual(adaptiveDprWindow(0.75, 30, 0), { scale: ADAPTIVE_DPR_MIN, upFrames: 0 });
  assert.deepEqual(adaptiveDprWindow(0.8, 12, 10), { scale: 0.8, upFrames: 11 });
  const recovered = adaptiveDprWindow(0.8, 12, 299);
  assert.ok(Math.abs(recovered.scale - 0.85) < 1e-9);
  assert.equal(recovered.upFrames, 0);
  assert.deepEqual(adaptiveDprWindow(1, 12, 299), { scale: 1, upFrames: 0 });
  assert.deepEqual(adaptiveDprWindow(0.8, 18, 200), { scale: 0.8, upFrames: 0 });
});
