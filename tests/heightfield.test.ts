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
