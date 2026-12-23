import test from "node:test";
import assert from "node:assert/strict";
import {
  baseHeight,
  corridorHalfWidth,
  detailHeight,
  heightAt,
  normalAt,
  sampleProfile,
  sideHeight,
  slopeDegAt,
  snowBankWindFactor,
  snowPackHeight,
} from "../src/sim/heightfield.ts";
import { FINISH_Z, PLATFORM_END } from "../src/config.ts";

test("出发平台平坦且主降坡单调下降", () => {
  for (let z = -5; z <= PLATFORM_END; z += 2.5) {
    assert.equal(baseHeight(z), 0);
    assert.equal(heightAt(0, z), 0);
    assert.equal(heightAt(25, z), 0);
  }
  let prev = baseHeight(PLATFORM_END);
  for (let z = PLATFORM_END + 5; z <= FINISH_Z + 60; z += 5) {
    const current = baseHeight(z);
    assert.ok(current < prev, `baseHeight 应在 z=${z} 继续下降`);
    prev = current;
  }
});

test("走廊内平均坡度在 15°–32° 且无逆坡", () => {
  let sum = 0;
  let count = 0;
  for (let z = PLATFORM_END; z <= FINISH_Z; z += 2) {
    const hw = corridorHalfWidth(z);
    for (const fraction of [-1, -0.5, 0, 0.5, 1]) {
      const x = hw * fraction;
      sum += slopeDegAt(x, z);
      count += 1;
      if (z + 1 <= FINISH_Z) {
        const drop = heightAt(x, z) - heightAt(x, z + 1);
        assert.ok(drop > 0.05, `z=${z} x=${x.toFixed(1)} 出现逆坡或过缓 (drop=${drop})`);
      }
    }
  }
  const average = sum / count;
  assert.ok(average >= 15 && average <= 32, `平均坡度 ${average.toFixed(2)}° 超出范围`);
});

test("侧坡与细节幅度有界；走廊宽度线性变化", () => {
  let maxSide = 0;
  let maxDetail = 0;
  for (let z = PLATFORM_END; z <= FINISH_Z; z += 7) {
    const hw = corridorHalfWidth(z);
    for (let i = 0; i <= 20; i++) {
      const x = -hw + (2 * hw * i) / 20;
      maxSide = Math.max(maxSide, Math.abs(sideHeight(x, z)));
      maxDetail = Math.max(maxDetail, Math.abs(detailHeight(x, z)));
    }
  }
  assert.ok(maxSide <= 4, `side 最大幅度 ${maxSide}`);
  assert.ok(maxDetail <= 0.4, `detail 最大幅度 ${maxDetail}`);
  assert.equal(corridorHalfWidth(0), 40);
  assert.ok(Math.abs(corridorHalfWidth(FINISH_Z) - 70) < 1e-9);
  assert.equal(corridorHalfWidth(0), corridorHalfWidth(-20));
  assert.equal(corridorHalfWidth(FINISH_Z), corridorHalfWidth(FINISH_Z + 100));
});

test("法线单位化、剖面采样一致且高度确定", () => {
  for (let z = 0; z <= FINISH_Z; z += 60) {
    for (const x of [-30, 0, 25]) {
      const n = normalAt(x, z);
      const len = Math.hypot(n.nx, n.ny, n.nz);
      assert.ok(Math.abs(len - 1) < 1e-9);
      assert.ok(n.ny > 0);
      if (z >= PLATFORM_END) {
        assert.ok(n.nz > 0, "下坡方向为 +z，法线 z 分量为正");
      }
    }
  }
  assert.ok(Math.abs(normalAt(10, 10).nz) < 1e-12);
  const profile = sampleProfile(0, PLATFORM_END, FINISH_Z, 40);
  assert.equal(profile.length, 41);
  assert.equal(profile[0].y, heightAt(0, PLATFORM_END));
  for (const sample of profile) {
    assert.equal(sample.y, heightAt(0, sample.z));
    assert.ok(sample.slopeDeg > 0);
  }
  assert.equal(heightAt(12.5, 345.25), heightAt(12.5, 345.25));
});

test("雪道横向起伏与两侧雪堆进入物理高度场，渲染与 heightAt/normalAt 保持一致（专家意见4 二-4）", () => {
  const z = 415;
  const hw = corridorHalfWidth(z);
  const center = snowPackHeight(0, z);
  assert.ok(Math.abs(center) <= 0.45, "雪道中心仅保留柔和低频雪包，不应隆起成障碍");
  assert.ok(snowPackHeight(hw * 0.95, z) > center + 0.4, "雪道边缘应有明显积雪抬升");
  assert.ok(snowPackHeight(hw * 1.6, z) < snowPackHeight(hw * 0.95, z), "越过雪道外缘积雪堆应回落");
  assert.ok(Math.abs(snowPackHeight(hw * 0.7, z) - snowPackHeight(-hw * 0.7, z)) < 1e-12, "横向起伏应左右对称");
  assert.ok(Number.isFinite(snowPackHeight(Number.NaN, Number.NaN)));
  // 雪堆外缘沿 z 有风吹小雪脊调制（专家意见4 二-4），幅度受控且可重复。
  let windMin = Number.POSITIVE_INFINITY;
  let windMax = Number.NEGATIVE_INFINITY;
  for (let zz = 100; zz <= 800; zz += 15) {
    const factor = snowBankWindFactor(zz);
    assert.ok(factor >= 0.76 - 1e-9 && factor <= 1 + 1e-9, `风吹雪脊系数应在 [0.76,1]，实际 ${factor}`);
    windMin = Math.min(windMin, factor);
    windMax = Math.max(windMax, factor);
  }
  assert.ok(windMax - windMin > 0.2, "沿雪道方向应有风吹雪脊的高低起伏");
  assert.equal(snowBankWindFactor(415), snowBankWindFactor(415));
  assert.ok(Number.isFinite(snowBankWindFactor(Number.NaN)));
  for (let zz = 95; zz <= 830; zz += 35) {
    const half = corridorHalfWidth(zz);
    for (const t of [0, 0.4, 0.75, 0.95, 1.2, 2]) {
      assert.ok(Math.abs(snowPackHeight(half * t, zz)) <= 0.96, "雪包/雪堆幅度应有界，保持滑雪手感");
    }
  }
  // heightAt 在 z>PLATFORM_END+40 时 shapingScale=1，应完整包含雪堆项，保证渲染网格与物理一致。
  const expected = baseHeight(z) + sideHeight(hw * 0.95, z) + detailHeight(hw * 0.95, z) + snowPackHeight(hw * 0.95, z);
  assert.ok(Math.abs(heightAt(hw * 0.95, z) - expected) < 1e-9, "渲染地形使用的高度应与雪堆一致");
  assert.ok(Math.abs(heightAt(0, z) - (baseHeight(z) + sideHeight(0, z) + detailHeight(0, z) + center)) < 1e-9);
  const n = normalAt(hw * 0.95, z);
  assert.ok(Math.abs(Math.hypot(n.nx, n.ny, n.nz) - 1) < 1e-9);
  assert.ok(n.ny > 0);
  // 出发平台仍完全平坦（不破坏起点手感与原测试约定）。
  for (const zz of [-5, 20, PLATFORM_END]) {
    assert.equal(heightAt(0, zz), 0);
    assert.equal(heightAt(25, zz), 0);
  }
});
