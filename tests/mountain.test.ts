import test from "node:test";
import assert from "node:assert/strict";
import { generateWorld, mulberry32 } from "../src/world/mountain.ts";
import { corridorHalfWidth, heightAt } from "../src/sim/heightfield.ts";
import { createSkiState, horizontalSpeed, stepSki } from "../src/sim/ski.ts";
import { FIXED_DT } from "../src/config.ts";

test("同种子高度场与实体布置完全一致", () => {
  const a = generateWorld(20261219);
  const b = generateWorld(20261219);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(a.ramps.length, 4);
  assert.ok(a.trees.length > 100);
  assert.ok(a.rocks.length > 40);
  for (let z = 0; z <= 900; z += 45) {
    for (const x of [-50, 0, 38]) {
      assert.equal(heightAt(x, z), heightAt(x, z));
    }
  }
  for (const ramp of a.ramps) {
    assert.ok(Math.abs(ramp.x) < corridorHalfWidth(ramp.z));
    assert.equal(ramp.y, heightAt(ramp.x, ramp.z));
    assert.ok(Number.isFinite(ramp.kick + ramp.speedFactor + ramp.rot));
  }
});

test("不同种子产生不同实体布置但高度场公式不变", () => {
  const a = generateWorld(7);
  const b = generateWorld(8);
  assert.notEqual(JSON.stringify(a), JSON.stringify(b));
  assert.equal(heightAt(10, 200), heightAt(10, 200));
  for (const obj of [...a.trees, ...a.rocks]) {
    assert.ok(Number.isFinite(obj.x + obj.y + obj.z));
  }
});

test("树木岩石碰撞会阻挡并减速", () => {
  const flat = (): number => 0;
  const rock = { x: 0, y: 0, z: 26, radius: 1.5, scale: 1, rot: 0, tone: 0.5 };
  const world = { seed: 1, trees: [], rocks: [rock], ramps: [] };
  const state = createSkiState(flat);
  state.vz = 9;
  for (let i = 0; i < Math.round(1.2 / FIXED_DT); i++) {
    stepSki(state, { edge: 0, weight: 0, brake: false, jump: false, tuck: false }, FIXED_DT, { terrain: flat, world });
  }
  assert.ok(state.z < 25.5, `碰撞后不应穿过岩石，实际 z=${state.z}`);
  assert.ok(horizontalSpeed(state) < 9);
  assert.ok(Number.isFinite(state.x + state.z));
});

test("mulberry32 确定且范围在 [0,1)", () => {
  const a = mulberry32(99);
  const b = mulberry32(99);
  for (let i = 0; i < 100; i++) {
    const value = a();
    assert.equal(value, b());
    assert.ok(value >= 0 && value < 1);
  }
});
