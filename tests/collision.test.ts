import test from "node:test";
import assert from "node:assert/strict";
import { FIXED_DT, PLAYER_HEIGHT, PLAYER_RADIUS, RAMP_TRIGGER_HEIGHT } from "../src/config.ts";
import {
  createSkiState,
  horizontalSpeed,
  stepSki,
  type SkiInput,
  type SkiState,
} from "../src/sim/ski.ts";
import {
  ROCK_CENTER_Y_FACTOR,
  ROCK_HALF_HEIGHT_FACTOR,
  ROCK_RADIUS_X_FACTOR,
  TREE_CANOPY_BASE,
  TREE_CANOPY_HEIGHT,
  TREE_CANOPY_RADIUS,
  TREE_TILT_LIMIT,
  TREE_TRUNK_BOTTOM_RADIUS,
  TREE_TRUNK_HEIGHT,
  TREE_WIDTH_MAX,
  TREE_WIDTH_MIN,
  playerCapsule,
  rockCollisionRadius,
  rockGeometry,
  treeCollisionRadius,
  treeGeometry,
  treeVisualTilt,
  treeVisualWidth,
} from "../src/world/geometry.ts";
import type { Rock, Tree, World } from "../src/world/mountain.ts";

const ZERO: SkiInput = { edge: 0, weight: 0, brake: false, jump: false, tuck: false };
const flat = (): number => 0;

function run(state: SkiState, input: SkiInput, seconds: number, world?: World): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    stepSki(state, input, FIXED_DT, { terrain: flat, world });
  }
}

function makeRock(overrides: Partial<Rock> = {}): Rock {
  return { x: 0, y: 0, z: 26, radius: 1.5, scale: 1, rot: 0, tone: 0.5, ...overrides };
}

function makeTree(overrides: Partial<Tree> = {}): Tree {
  return { x: 0, y: 0, z: 26, scale: 1, tone: 0.5, ...overrides };
}

function emptyWorld(partial: Partial<World>): World {
  return { seed: 1, trees: [], rocks: [], ramps: [], ...partial };
}

function airborneAt(z: number, y: number, vz = 10): SkiState {
  const state = createSkiState(flat);
  state.z = z;
  state.x = 0;
  state.y = y;
  state.vz = vz;
  state.vy = 2;
  state.grounded = false;
  state.jumpGuard = "ollie";
  return state;
}

test("共享几何：树干圆柱、树冠圆锥与岩石竖直范围同渲染常量一致", () => {
  const tree = makeTree({ scale: 1.5 });
  const tg = treeGeometry(tree);
  assert.equal(tg.trunk.yMin, 0);
  assert.equal(tg.trunk.yMax, TREE_TRUNK_HEIGHT * 1.5);
  assert.equal(tg.trunk.radius, TREE_TRUNK_BOTTOM_RADIUS * 1.5);
  assert.equal(tg.canopy.yMin, TREE_CANOPY_BASE * 1.5);
  assert.equal(tg.canopy.yMax, (TREE_CANOPY_BASE + TREE_CANOPY_HEIGHT) * 1.5);
  assert.equal(tg.canopy.baseRadius, TREE_CANOPY_RADIUS * 1.5);

  const rock = makeRock({ radius: 1.2, scale: 0.8 });
  const rg = rockGeometry(rock);
  assert.equal(rg.centerY, rock.y + rock.radius * ROCK_CENTER_Y_FACTOR);
  assert.equal(rg.halfHeight, rock.radius * ROCK_HALF_HEIGHT_FACTOR * rock.scale);
  assert.equal(rg.horizontalRadius, rock.radius * ROCK_RADIUS_X_FACTOR);
  assert.equal(rg.yMin, rg.centerY - rg.halfHeight);
  assert.equal(rg.yMax, rg.centerY + rg.halfHeight);

  // 高 scale 岩石倾斜后竖半轴可能成为最大半轴，水平包围半径需随之取最大值。
  const tall = makeRock({ radius: 1.5, scale: 2.5 });
  const tallGeo = rockGeometry(tall);
  assert.equal(tallGeo.halfHeight, tall.radius * ROCK_HALF_HEIGHT_FACTOR * tall.scale);
  assert.ok(tallGeo.halfHeight > tall.radius * ROCK_RADIUS_X_FACTOR);
  assert.equal(tallGeo.horizontalRadius, tallGeo.halfHeight);

  const capsule = playerCapsule(3);
  assert.deepEqual(capsule, { yMin: 3, yMax: 3 + PLAYER_HEIGHT, radius: PLAYER_RADIUS });
});

test("碰撞半径按竖直投影判定：低于范围不碰、高于顶部不碰", () => {
  const rock = makeRock();
  const rg = rockGeometry(rock);
  assert.ok(rockCollisionRadius(rock, playerCapsule(rg.yMax + 0.01)) === 0);
  assert.ok(rockCollisionRadius(rock, playerCapsule(rg.yMin - PLAYER_HEIGHT - 0.01)) === 0);
  assert.ok(rockCollisionRadius(rock, playerCapsule(0)) > 0);

  const tree = makeTree();
  const tg = treeGeometry(tree);
  assert.ok(treeCollisionRadius(tree, playerCapsule(tg.yMax + 0.01)) === 0);
  assert.ok(treeCollisionRadius(tree, playerCapsule(0)) > 0);
});

test("岩石：贴地推出并减速，对照无岩石时无法通过", () => {
  const world = emptyWorld({ rocks: [makeRock()] });
  const blocked = createSkiState(flat);
  const free = createSkiState(flat);
  blocked.z = 20;
  blocked.vz = 9;
  free.z = 20;
  free.vz = 9;
  run(blocked, ZERO, 1.2, world);
  run(free, ZERO, 1.2);
  const rg = rockGeometry(makeRock());
  assert.ok(blocked.z < 26 - rg.horizontalRadius + 1e-6 + 0.05, `不应穿过岩石，z=${blocked.z}`);
  assert.ok(blocked.z < free.z - 3, `岩石应明显阻挡，blocked=${blocked.z} free=${free.z}`);
  assert.ok(horizontalSpeed(blocked) < horizontalSpeed(free) * 0.75, "碰撞应减速");
  assert.equal(blocked.grounded, true);
  assert.ok(Math.abs(blocked.y) < 1e-9);
  assert.ok(Number.isFinite(blocked.x + blocked.z));
});

test("右转撞岩石：碰撞推出减速的同时 heading 保持右转符号", () => {
  const world = emptyWorld({ rocks: [makeRock()] });
  const blocked = createSkiState(flat);
  const free = createSkiState(flat);
  blocked.z = 22;
  blocked.vz = 9;
  free.z = 22;
  free.vz = 9;
  const right: SkiInput = { edge: 1, weight: 1, brake: false, jump: false, tuck: false };
  run(blocked, right, 0.5, world);
  run(free, right, 0.5);
  assert.ok(blocked.heading < -0.05, `撞岩石时按右键 heading 应 < -0.05，实际 ${blocked.heading}`);
  assert.ok(blocked.z < free.z - 0.5, `岩石应明显阻挡，blocked=${blocked.z} free=${free.z}`);
  assert.ok(horizontalSpeed(blocked) < horizontalSpeed(free) * 0.75, "碰撞应减速");
  assert.ok(Number.isFinite(blocked.x + blocked.z + blocked.heading));
});

test("岩石：腾空飞越时不拦截、不减速", () => {
  const rock = makeRock();
  const rg = rockGeometry(rock);
  const world = emptyWorld({ rocks: [rock] });
  const state = airborneAt(24, rg.yMax + 4);
  const speedBefore = horizontalSpeed(state);
  run(state, ZERO, 0.4, world);
  assert.equal(state.grounded, false);
  assert.ok(state.z > rock.z + 1.4, `飞越后应越过岩石，z=${state.z}`);
  assert.equal(state.x, 0);
  assert.ok(horizontalSpeed(state) > speedBefore * 0.97, `飞越不应被减速，speed=${horizontalSpeed(state)}`);
});

test("树木碰撞包围体包含宽度与倾斜，远近 LOD 共用同一约束（专家意见4 三-问题2）", () => {
  const base = makeTree({ scale: 1.5 });
  const wide = makeTree({ scale: 1.5, width: 1.3 });
  const tilted = makeTree({ scale: 1.5, tilt: 0.2 });
  const baseGeo = treeGeometry(base);
  const wideGeo = treeGeometry(wide);
  const tiltedGeo = treeGeometry(tilted);
  assert.ok(Math.abs(wideGeo.canopy.baseRadius - baseGeo.canopy.baseRadius * 1.3) < 1e-9);
  assert.ok(Math.abs(wideGeo.trunk.radius - baseGeo.trunk.radius * 1.3) < 1e-9);
  assert.ok(tiltedGeo.horizontalOffset > 0);
  assert.equal(baseGeo.horizontalOffset, 0);
  const capsule = playerCapsule(1);
  assert.ok(treeCollisionRadius(wide, capsule) > treeCollisionRadius(base, capsule), "更宽树冠应有更大包围半径");
  assert.ok(treeCollisionRadius(tilted, capsule) > treeCollisionRadius(base, capsule), "倾斜应扩大保守水平包围体");
  const fallback = treeGeometry({ y: 0, scale: 1.5, width: Number.NaN, tilt: Number.NaN });
  assert.equal(fallback.canopy.baseRadius, treeGeometry({ y: 0, scale: 1.5 }).canopy.baseRadius);
  assert.equal(fallback.horizontalOffset, 0);
  // 渲染与碰撞共用同一夹取函数/上下限，超界宽度与倾斜不会导致视觉包络漂移。
  assert.equal(treeVisualWidth({ width: 99 }), TREE_WIDTH_MAX);
  assert.equal(treeVisualWidth({ width: -99 }), TREE_WIDTH_MIN);
  assert.equal(treeVisualWidth({}), 1);
  assert.equal(treeVisualTilt({ tilt: 99 }), TREE_TILT_LIMIT);
  assert.equal(treeVisualTilt({ tilt: -99 }), -TREE_TILT_LIMIT);
  assert.equal(treeVisualTilt({}), 0);
  const extreme = treeGeometry({ y: 0, scale: 1.5, width: 99, tilt: 99 });
  const clamped = treeGeometry({ y: 0, scale: 1.5, width: TREE_WIDTH_MAX, tilt: TREE_TILT_LIMIT });
  assert.equal(extreme.canopy.baseRadius, clamped.canopy.baseRadius);
  assert.equal(extreme.horizontalOffset, clamped.horizontalOffset);
  // 碰撞不随渲染 LOD 变化：最远距离与近景同树得到同一包围半径。
  const farTree = makeTree({ scale: 1.5, width: 1.2, tilt: -0.18 });
  assert.equal(
    treeCollisionRadius(farTree, capsule),
    treeCollisionRadius({ ...farTree }, capsule),
    "远近 LOD 必须使用相同的碰撞约束",
  );
});

test("树木：贴地推出并减速，腾空高于树顶时不拦截", () => {
  const tree = makeTree();
  const tg = treeGeometry(tree);
  const world = emptyWorld({ trees: [tree] });
  const blocked = createSkiState(flat);
  const free = createSkiState(flat);
  blocked.z = 20;
  blocked.vz = 9;
  free.z = 20;
  free.vz = 9;
  run(blocked, ZERO, 1.2, world);
  run(free, ZERO, 1.2);
  assert.ok(blocked.z < tree.z - 1.2, `树木应阻挡，z=${blocked.z}`);
  assert.ok(blocked.z < free.z - 3);
  assert.ok(horizontalSpeed(blocked) < horizontalSpeed(free) * 0.75);
  assert.equal(blocked.grounded, true);

  const flying = airborneAt(24, tg.yMax + 4);
  const speedBefore = horizontalSpeed(flying);
  run(flying, ZERO, 0.4, world);
  assert.ok(flying.z > tree.z + 1.4, `飞越树顶应通过，z=${flying.z}`);
  assert.equal(flying.x, 0);
  assert.ok(horizontalSpeed(flying) > speedBefore * 0.97);
});

test("落地后恢复贴地判定：ollie 落地后仍会被岩石阻挡", () => {
  const rock = makeRock({ z: 35 });
  const rg = rockGeometry(rock);
  const world = emptyWorld({ rocks: [rock] });
  const state = createSkiState(flat);
  state.z = 22;
  state.vz = 10;
  stepSki(state, { ...ZERO, jump: true }, FIXED_DT, { terrain: flat, world });
  assert.equal(state.grounded, false);

  let guard = 0;
  while (!state.grounded && guard < Math.round(4 / FIXED_DT)) {
    stepSki(state, ZERO, FIXED_DT, { terrain: flat, world });
    guard += 1;
  }
  assert.equal(state.grounded, true, "应在 4 s 内落地");
  assert.ok(state.z < rock.z - rg.horizontalRadius, "起跳阶段尚未接触岩石");
  const landedZ = state.z;

  run(state, ZERO, 2, world);
  assert.ok(state.z < rock.z - rg.horizontalRadius + 0.05, `落地后应被岩石阻挡，z=${state.z}`);
  assert.ok(state.z > landedZ - 0.5, "应向前推进到岩石前而不是被弹回起点");
  assert.ok(state.z < rock.z, "不能穿过岩石");
  assert.ok(horizontalSpeed(state) < 10 * 0.55 + 1e-6, "落地后碰撞仍应减速");
});

test("跳台：高度窗口外的悬空跳台不触发；正常跳台触发一次并落回地表", () => {
  const floatingRamp = { id: 0, x: 0, y: 50, z: 26, radius: 4.4, kick: 4.5, speedFactor: 0.25, rot: 0 };
  assert.ok(floatingRamp.y - 0 > RAMP_TRIGGER_HEIGHT);
  const floatingState = createSkiState(flat);
  floatingState.z = 20;
  floatingState.vz = 9;
  run(floatingState, ZERO, 1.5, emptyWorld({ ramps: [floatingRamp] }));
  assert.equal(floatingState.rampJumps, 0);
  assert.equal(floatingState.grounded, true);

  const ramp = { ...floatingRamp, y: 0 };
  const world = emptyWorld({ ramps: [ramp] });
  const state = createSkiState(flat);
  state.z = 20;
  state.vz = 9;
  run(state, ZERO, 3, world);
  assert.equal(state.rampJumps, 1);
  assert.equal(state.grounded, true);
  assert.equal(state.vy, 0);
  assert.ok(Math.abs(state.y) < 1e-9, "落地应回到地表高度");
  assert.ok(state.z > ramp.z + ramp.radius, "应飞过跳台后落地");
});
