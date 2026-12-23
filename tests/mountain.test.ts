import test from "node:test";
import assert from "node:assert/strict";
import {
  TREE_MID_DISTANCE,
  TREE_NEAR_DISTANCE,
  TREE_ZONE_COUNTS,
  forestBandAt,
  forestDensityAt,
  generateWorld,
  mulberry32,
  treeZoneFor,
} from "../src/world/mountain.ts";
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

test("森林分区密度：总数 600、近侧松树群+中景森林带+山脚远景齐备（专家意见3 三-3）", () => {
  const world = generateWorld(20261219);
  const total = TREE_ZONE_COUNTS.edge + TREE_ZONE_COUNTS.near + TREE_ZONE_COUNTS.mid + TREE_ZONE_COUNTS.far;
  assert.equal(total, 600);
  assert.ok(world.trees.length >= 500 && world.trees.length <= 600, `树木总数应在 500–600，实际 ${world.trees.length}`);
  assert.ok(world.trees.length > 190, "应多于旧实现的 190 棵");

  const zones = { edge: 0, near: 0, mid: 0, far: 0 };
  for (const tree of world.trees) zones[treeZoneFor(tree)] += 1;
  assert.ok(zones.edge >= 10, `雪道边缘树应保留，实际 ${zones.edge}`);
  assert.ok(zones.near >= 120, `近侧应形成密集松树群，实际 ${zones.near}`);
  assert.ok(zones.mid >= 160, `中景应形成森林带，实际 ${zones.mid}`);
  assert.ok(zones.far >= 90, `远景应填补山脚，实际 ${zones.far}`);
  // 形态变化：每棵树有宽度与倾斜差异，且取值在约定范围内。
  const widths = world.trees.map((tree) => tree.width ?? 1);
  const tilts = world.trees.map((tree) => tree.tilt ?? 0);
  for (const tree of world.trees) {
    assert.ok(Number.isFinite(tree.width) && (tree.width as number) >= 0.82 - 1e-9 && (tree.width as number) <= 1.14 + 1e-9);
    assert.ok(Number.isFinite(tree.tilt) && Math.abs(tree.tilt as number) <= 0.11 + 1e-9);
  }
  assert.ok(Math.max(...widths) - Math.min(...widths) > 0.2, "树冠宽度应有明显变化");
  assert.ok(Math.max(...tilts) - Math.min(...tilts) > 0.15, "树体倾斜应有明显变化");
  assert.ok(new Set(widths.map((w) => w.toFixed(2))).size >= 20, "宽度应有多种离散取值");

  // 雪道外侧不得出现紧贴雪道中线的树；近景树轮廓更大。
  for (const tree of world.trees) {
    const distance = Math.abs(tree.x) - corridorHalfWidth(tree.z);
    if (treeZoneFor(tree) !== "edge") {
      assert.ok(distance >= 2.8 - 1e-9, `雪道外侧树应距雪道 ≥2.8 m，实际 ${distance}`);
    } else {
      assert.ok(distance < 0 && Math.abs(tree.x) >= corridorHalfWidth(tree.z) * 0.86 - 1e-9);
    }
    if (distance <= TREE_NEAR_DISTANCE) assert.ok(tree.scale >= 1.15 - 1e-9, "近景树应有更大轮廓");
    if (distance > TREE_MID_DISTANCE) assert.ok(tree.scale <= 1.95 + 1e-9);
  }

  // 分区密度差异明显（避免平均撒点）：近景带单位面积树木数应远高于远景带。
  const nearArea = 2 * (TREE_NEAR_DISTANCE - 2.8) * 710;
  const farArea = 2 * 70 * 905;
  const nearDensity = zones.near / nearArea;
  const farDensity = zones.far / farArea;
  assert.ok(nearDensity > farDensity * 2, `近景密度应明显高于远景：${nearDensity} vs ${farDensity}`);

  // 分区函数本身：雪道内为 edge，边界夹取安全。
  assert.equal(treeZoneFor({ x: 0, z: 300 }), "edge");
  assert.equal(treeZoneFor({ x: Number.NaN, z: Number.NaN }), "edge");
  assert.equal(JSON.stringify(generateWorld(20261219)), JSON.stringify(world), "同种子应完全一致");
});

test("森林分布：密集/稀疏/裸岩差异与近侧/山脚连续林线（专家意见4 二-3）", () => {
  assert.ok(Number.isFinite(forestDensityAt(Number.NaN, Number.NaN)));
  const bands = { dense: 0, sparse: 0, bare: 0 };
  for (let z = -20; z <= 880; z += 20) {
    for (let x = -140; x <= 140; x += 20) {
      const value = forestDensityAt(x, z);
      assert.ok(value >= 0 && value <= 1);
      bands[forestBandAt(x, z)] += 1;
    }
  }
  assert.ok(bands.dense > 0 && bands.sparse > 0 && bands.bare > 0, "应同时存在密集林地、稀疏林地与裸岩区");

  const world = generateWorld(20261219);
  const worldBands = { dense: 0, sparse: 0, bare: 0 };
  for (const tree of world.trees) worldBands[forestBandAt(tree.x, tree.z)] += 1;
  assert.ok(worldBands.dense > 80 && worldBands.sparse > 80 && worldBands.bare > 80, `林带差异应覆盖全场：${JSON.stringify(worldBands)}`);

  const gap = (zone: "near" | "far", side: number): number => {
    const zs = world.trees
      .filter((tree) => treeZoneFor(tree) === zone && Math.sign(tree.x) === side)
      .map((tree) => tree.z)
      .sort((a, b) => a - b);
    let maxGap = 0;
    for (let i = 1; i < zs.length; i++) maxGap = Math.max(maxGap, zs[i] - zs[i - 1]);
    return maxGap;
  };
  for (const side of [-1, 1]) {
    assert.ok(gap("near", side) <= 60, `近侧森林带应连续（side=${side} gap=${gap("near", side)}）`);
    assert.ok(gap("far", side) <= 85, `远景山脚林线应连续（side=${side} gap=${gap("far", side)}）`);
  }
  // 近侧群落 54 个、远景林线群落 46 个应保持总量 600 不增加。
  assert.equal(world.trees.length, 600);
  assert.equal(world.trees.filter((tree) => treeZoneFor(tree) === "far").length, 130);
  // 裸岩区也有树丛紧贴，但群落更紧：同一带内树位置确定且无越界。
  for (const tree of world.trees) {
    assert.ok(Number.isFinite(tree.x + tree.y + tree.z + tree.scale));
    assert.ok(Math.abs(tree.x) > corridorHalfWidth(tree.z) * 0.8);
  }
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
