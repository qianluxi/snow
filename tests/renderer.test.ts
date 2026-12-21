import test from "node:test";
import assert from "node:assert/strict";
import {
  cameraDipForAirTime,
  cameraRollTarget,
  createTerrainHeightField,
  landingScaleForTimer,
  landingSprayCount,
  leanTarget,
  polePlantDue,
  poseTargets,
  resolveWeatherTokens,
  sprayEmissionRate,
  terrainColorFactors,
  terrainNormalBytes,
  terrainRoughnessBytes,
  trailWidthForEdge,
} from "../src/view/renderer.ts";
import { ENV_LIGHT_TOKENS, LOW_LIGHT_TOKENS, SKY_PRESETS, STYLE, isWeatherPreset } from "../src/style.ts";

test("leanTarget：e=0 回正，e>0（右转）绕 z 轴正向旋转，e<0 反号", () => {
  assert.equal(leanTarget(0), 0);
  assert.ok(leanTarget(1) > 0, `e=+1 leanTarget 应 > 0，实际 ${leanTarget(1)}`);
  assert.ok(leanTarget(-1) < 0, `e=-1 leanTarget 应 < 0，实际 ${leanTarget(-1)}`);
  assert.ok(Math.abs(leanTarget(1) + leanTarget(-1)) < 1e-12, "左右倾角应反对称");
  assert.ok(Math.abs(leanTarget(1) - 0.28) < 1e-12);
  assert.ok(leanTarget(0.5) > leanTarget(0.25), "倾角随 |edge| 单调增大");
});

test("poseTargets：直立/压刃/重心/腾空姿态参数符合方案", () => {
  const upright = poseTargets({ edge: 0, weight: 0, grounded: true }, 0);
  assert.equal(upright.lean, 0);
  assert.ok(Math.abs(upright.pitch - 0.06) < 1e-12);
  assert.ok(Math.abs(upright.scaleY - 1) < 1e-12);
  assert.ok(Math.abs(upright.skiRoll) < 1e-12);
  assert.ok(Math.abs(upright.upperLean) < 1e-12);
  assert.ok(Math.abs(upright.torsoPitch - 0.15) < 1e-12);

  const right = poseTargets({ edge: 1, weight: 0, grounded: true }, 0);
  assert.ok(Math.abs(right.lean - 0.42) < 1e-12);
  assert.ok(Math.abs(right.skiRoll - 0.42) < 1e-12);
  assert.ok(Math.abs(right.upperLean + 0.15) < 1e-12);
  assert.ok(Math.abs(right.scaleY - 0.96) < 1e-12);

  const left = poseTargets({ edge: -1, weight: 0, grounded: true }, 0);
  assert.ok(Math.abs(left.lean + 0.42) < 1e-12);
  assert.ok(Math.abs(left.skiRoll + 0.42) < 1e-12);
  assert.ok(Math.abs(left.upperLean - 0.15) < 1e-12);

  const crouched = poseTargets({ edge: 0, weight: 1, grounded: true }, 0);
  assert.ok(Math.abs(crouched.scaleY - 0.9) < 1e-12);
  assert.ok(Math.abs(crouched.pitch - 0.16) < 1e-12);
  assert.ok(Math.abs(crouched.torsoPitch - 0.4) < 1e-12);

  const air = poseTargets({ edge: 0.5, weight: 1, grounded: false }, 0);
  assert.ok(Math.abs(air.scaleY - 1.03) < 1e-12);
  assert.ok(Math.abs(air.pitch + 0.15) < 1e-12);
  assert.ok(Math.abs(air.torsoPitch + 0.25) < 1e-12);
});

test("polePlantDue：仅接地且 edge 过零 ±0.05、间隔 ≥0.4 s 触发", () => {
  assert.equal(polePlantDue(0.3, 0.04, true, 5, -10), true);
  assert.equal(polePlantDue(-0.3, -0.04, true, 5, -10), true);
  assert.equal(polePlantDue(0.12, -0.08, true, 5, -10), true, "单帧跨过零附近窗口也应触发");
  assert.equal(polePlantDue(-0.12, 0.08, true, 5, -10), true, "反向跨过零附近窗口也应触发");
  assert.equal(polePlantDue(0.3, 0.04, true, 5.1, 5), false);
  assert.equal(polePlantDue(0.3, 0.2, true, 5, -10), false);
  assert.equal(polePlantDue(0.04, 0.0, true, 5, -10), false);
  assert.equal(polePlantDue(0.3, 0.0, false, 5, -10), false);
  assert.equal(polePlantDue(0.0, 0.0, true, 5, -10), false);
});

test("terrainColorFactors：多频雪包与迎光项都在 [0,1] 且产生方向差异", () => {
  let minMix = Infinity;
  let maxMix = -Infinity;
  for (let i = 0; i < 200; i++) {
    const x = -150 + i * 1.5;
    const z = 60 + i * 3;
    const f = terrainColorFactors(x, z, 0, 1, 0);
    for (const value of [f.steep, f.ripple, f.facing, f.mix]) {
      assert.ok(Number.isFinite(value));
      assert.ok(value >= 0 && value <= 1);
    }
    minMix = Math.min(minMix, f.mix);
    maxMix = Math.max(maxMix, f.mix);
  }
  assert.ok(maxMix - minMix > 0.15, `雪面明暗混合范围应足够大，实际 ${minMix}..${maxMix}`);

  const sun = { x: -70, y: 140, z: -50 };
  const len = Math.hypot(sun.x, sun.y, sun.z);
  const lit = terrainColorFactors(10, 100, sun.x / len, sun.y / len, sun.z / len);
  const shade = terrainColorFactors(10, 100, -sun.x / len, -sun.y / len, -sun.z / len);
  assert.ok(lit.facing > shade.facing);
  assert.ok(lit.mix > shade.mix, "迎光面应比背光面更亮");
});

test("程序化雪面贴图：高度场确定、法线/粗糙度字节范围合法", () => {
  const size = 64;
  const a = createTerrainHeightField(size, 0x123456);
  const b = createTerrainHeightField(size, 0x123456);
  assert.equal(a.length, size * size);
  assert.deepEqual(Array.from(a.subarray(0, 32)), Array.from(b.subarray(0, 32)));
  for (const value of a) {
    assert.ok(Number.isFinite(value));
    assert.ok(value >= -0.1 && value <= 1.1, `高度值越界: ${value}`);
  }

  const normal = terrainNormalBytes(a, size, 18);
  assert.equal(normal.length, size * size * 4);
  for (let i = 0; i < normal.length; i += 4) {
    assert.equal(normal[i + 3], 255);
    assert.ok(normal[i + 2] > 127, "法线 z 分量应指向表面外侧");
  }

  const rough = terrainRoughnessBytes(size, 0x654321);
  assert.equal(rough.length, size * size * 4);
  for (let i = 0; i < rough.length; i += 4) {
    assert.equal(rough[i], rough[i + 1]);
    assert.equal(rough[i], rough[i + 2]);
    assert.ok(rough[i] >= Math.round(0.78 * 255) && rough[i] <= Math.round(0.96 * 255));
  }
});

test("特效/相机/落地纯函数：雪痕宽度、喷雪发射率与爆发、滚转、下沉、落地压缩", () => {
  assert.ok(Math.abs(trailWidthForEdge(0) - 0.1) < 1e-12);
  assert.ok(Math.abs(trailWidthForEdge(1) - 0.24) < 1e-12);
  assert.ok(Math.abs(trailWidthForEdge(-1) - 0.24) < 1e-12);
  assert.ok(Math.abs(trailWidthForEdge(5) - 0.24) < 1e-12, "edge 越界应夹取");

  assert.equal(sprayEmissionRate(0, 1, 1), 0);
  assert.ok(Math.abs(sprayEmissionRate(10, 1, 0) - 9) < 1e-12);
  assert.ok(Math.abs(sprayEmissionRate(30, 1, 1) - 34.5) < 1e-12);
  assert.equal(sprayEmissionRate(1000, 1, 1), 150, "发射率上限 150");
  assert.equal(sprayEmissionRate(20, -1, -1), 18, "负 weight 不计入，|edge| 生效");

  assert.equal(landingSprayCount(0.2), 14);
  assert.equal(landingSprayCount(0.21), 28);

  assert.ok(Math.abs(cameraRollTarget(1, true) + 0.045) < 1e-12);
  assert.ok(Math.abs(cameraRollTarget(1, false) + 0.02) < 1e-12);
  assert.ok(Math.abs(cameraRollTarget(-1, true) - 0.045) < 1e-12);
  assert.equal(cameraRollTarget(0, true), 0);

  assert.ok(Math.abs(cameraDipForAirTime(0) - 0.08) < 1e-12);
  assert.ok(Math.abs(cameraDipForAirTime(1) - 0.2) < 1e-12);
  assert.equal(cameraDipForAirTime(5), 0.22);
  assert.ok(Math.abs(cameraDipForAirTime(-1) - 0.08) < 1e-12);

  assert.equal(landingScaleForTimer(0), 1);
  assert.equal(landingScaleForTimer(-0.1), 1);
  assert.ok(Math.abs(landingScaleForTimer(0.25) - 0.86) < 1e-12);
  assert.ok(Math.abs(landingScaleForTimer(0.125) - 0.93) < 1e-12);
  assert.ok(Math.abs(landingScaleForTimer(0.5) - 0.86) < 1e-12, "超出恢复时长的输入按起始压缩夹取");
});

test("天气预设：day 低/中档 token 解析正确，四组预设颜色/雾距/雪粒参数合法", () => {
  const hex = /^#[0-9a-f]{6}$/i;
  assert.equal(isWeatherPreset("day"), true);
  assert.equal(isWeatherPreset("dusk"), true);
  assert.equal(isWeatherPreset("dawn"), true);
  assert.equal(isWeatherPreset("snow"), true);
  assert.equal(isWeatherPreset("rain"), false);
  assert.equal(isWeatherPreset(null), false);

  for (const preset of ["day", "dusk", "dawn", "snow"] as const) {
    const tokens = SKY_PRESETS[preset];
    for (const key of ["skyZenith", "skyHorizon", "skyNadir", "hemiSky", "hemiGround", "sunColor", "fillColor", "fogColor"] as const) {
      assert.match(tokens[key], hex, `${preset}.${key} 应为 sRGB hex`);
    }
    assert.ok(tokens.hemiIntensity > 0 && tokens.sunIntensity > 0 && tokens.fillIntensity >= 0);
    assert.ok(tokens.fogNear > 0 && tokens.fogFar > tokens.fogNear);
    assert.ok(tokens.snowOpacity > 0 && tokens.snowOpacity <= 1);
    assert.ok(tokens.snowSizeScale > 0);
  }

  const dayLow = resolveWeatherTokens("day", "low");
  assert.equal(dayLow.hemiIntensity, LOW_LIGHT_TOKENS.hemiIntensity);
  assert.equal(dayLow.sunIntensity, LOW_LIGHT_TOKENS.sunIntensity);
  assert.equal(dayLow.fillIntensity, LOW_LIGHT_TOKENS.fillIntensity);
  assert.equal(dayLow.hemiSky, LOW_LIGHT_TOKENS.hemiSky);
  const dayMed = resolveWeatherTokens("day", "med");
  assert.equal(dayMed.hemiIntensity, ENV_LIGHT_TOKENS.hemiIntensity);
  assert.equal(dayMed.fogColor, STYLE.skyHorizon);
  assert.equal(dayMed.snowOpacity, 0.72);

  const snow = resolveWeatherTokens("snow", "low");
  assert.equal(snow.fogNear, 30);
  assert.equal(snow.fogFar, 190);
  assert.equal(snow.sunIntensity, 1.3);
  assert.equal(snow.hemiIntensity, 1.1);
  assert.equal(snow.snowOpacity, 0.95);
  assert.equal(snow.snowSizeScale, 1.25);

  const dusk = resolveWeatherTokens("dusk", "high");
  assert.equal(dusk.fogFar, 300);
  assert.equal(dusk.sunIntensity, 1.7);
  const dawn = resolveWeatherTokens("dawn", "high");
  assert.equal(dawn.sunIntensity, 1.8);
});
