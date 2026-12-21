import test from "node:test";
import assert from "node:assert/strict";
import {
  FINISH_Z,
  FIXED_DT,
  MAX_FRAME_DT,
  MAX_SPEED,
  MAX_STEPS_PER_FRAME,
  START_Z,
} from "../src/config.ts";
import { FixedLoop } from "../src/core/loop.ts";
import { Input, mapStick } from "../src/input.ts";
import { corridorHalfWidth } from "../src/sim/heightfield.ts";
import {
  createSkiState,
  horizontalSpeed,
  mechanicalEnergy,
  resetSkiState,
  stepSki,
  type SkiInput,
  type SkiState,
  type StepOptions,
} from "../src/sim/ski.ts";
import { generateWorld, mulberry32 } from "../src/world/mountain.ts";

const ZERO: SkiInput = { edge: 0, weight: 0, brake: false, jump: false, tuck: false };
const flat = (): number => 0;
const slope = (_x: number, z: number): number => -0.36 * z;

function runSteps(
  state: SkiState,
  input: SkiInput,
  seconds: number,
  options: StepOptions = {},
): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    stepSki(state, input, FIXED_DT, options);
  }
}

function assertFiniteState(state: SkiState): void {
  assert.ok(Number.isFinite(state.x + state.y + state.z), "位置出现非有限值");
  assert.ok(Number.isFinite(state.vx + state.vy + state.vz), "速度出现非有限值");
  assert.ok(Number.isFinite(state.heading + state.edge + state.weight), "姿态出现非有限值");
}

test("平坡不异常下滑", () => {
  const state = createSkiState(flat);
  runSteps(state, ZERO, 2, { terrain: flat });
  assert.ok(horizontalSpeed(state) < 1e-9);
  assert.equal(state.z, START_Z);
  assert.equal(state.y, 0);
  assert.equal(state.grounded, true);
});

test("下坡加速且重心沿坡面下降", () => {
  const state = createSkiState(slope);
  runSteps(state, ZERO, 2.5, { terrain: slope });
  const speed = horizontalSpeed(state);
  assert.ok(speed > 5, `2.5 s 后速度应明显增加，实际 ${speed}`);
  assert.ok(state.z > START_Z + 3);
  assert.ok(state.y < 0);
  assert.ok(Math.abs(state.y - slope(state.x, state.z)) < 1e-9);
});

test("刹车明显减速", () => {
  const normal = createSkiState(slope);
  const braking = createSkiState(slope);
  normal.vz = 25;
  braking.vz = 25;
  runSteps(normal, ZERO, 1.2, { terrain: slope });
  runSteps(braking, { ...ZERO, brake: true }, 1.2, { terrain: slope });
  assert.ok(horizontalSpeed(braking) < horizontalSpeed(normal) * 0.55);
  assert.ok(horizontalSpeed(braking) < 12);
});

test("收身（tuck）在地面直滑 5 s 降低二次阻力：更快更远、限速且机械能不增", () => {
  const plain = createSkiState(slope);
  const tucked = createSkiState(slope);
  const initialEnergy = mechanicalEnergy(tucked);
  const steps = Math.round(5 / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    stepSki(plain, ZERO, FIXED_DT, { terrain: slope });
    stepSki(tucked, { ...ZERO, tuck: true }, FIXED_DT, { terrain: slope });
    assertFiniteState(tucked);
    const speed = horizontalSpeed(tucked);
    assert.ok(speed <= MAX_SPEED + 1e-6, `收身速度超限: ${speed}`);
    const energy = mechanicalEnergy(tucked);
    assert.ok(energy <= initialEnergy + 1e-6, `收身机械能增加: ${energy} > ${initialEnergy}`);
  }
  assert.ok(
    horizontalSpeed(tucked) > horizontalSpeed(plain) + 1e-3,
    `收身应提高末速度: ${horizontalSpeed(tucked)} vs ${horizontalSpeed(plain)}`,
  );
  assert.ok(tucked.z > plain.z + 1e-3, `收身应增加位移: ${tucked.z} vs ${plain.z}`);

  // 不按加速时与改动前逐值一致（固定基线取自 RULESET_VERSION=2 的 slope 5 s 直滑）。
  assert.equal(plain.x, 0);
  assert.ok(Math.abs(plain.y - -19.256472417855004) < 1e-9, `未收身 y 漂移: ${plain.y}`);
  assert.ok(Math.abs(plain.z - 53.49020116070835) < 1e-9, `未收身 z 漂移: ${plain.z}`);
  assert.ok(
    Math.abs(horizontalSpeed(plain) - 13.297755614106087) < 1e-9,
    `未收身速度漂移: ${horizontalSpeed(plain)}`,
  );
  assert.ok(
    Math.abs(mechanicalEnergy(plain) - -100.49084223291261) < 1e-9,
    `未收身能量漂移: ${mechanicalEnergy(plain)}`,
  );
});

test("刹车优先于收身：tuck+brake 与单纯 brake 逐值一致", () => {
  const brakeOnly = createSkiState(slope);
  const both = createSkiState(slope);
  brakeOnly.vz = 25;
  both.vz = 25;
  runSteps(brakeOnly, { ...ZERO, brake: true }, 2, { terrain: slope });
  runSteps(both, { ...ZERO, brake: true, tuck: true }, 2, { terrain: slope });
  assert.deepEqual(both, brakeOnly);
  assert.ok(horizontalSpeed(both) < 25);
});

test("腾空时收身无效：ollie 起跳后 tuck 与不 tuck 轨迹逐值一致", () => {
  const plain = createSkiState(slope);
  const tucked = createSkiState(slope);
  plain.vz = 12;
  tucked.vz = 12;
  stepSki(plain, { ...ZERO, jump: true }, FIXED_DT, { terrain: slope });
  stepSki(tucked, { ...ZERO, jump: true }, FIXED_DT, { terrain: slope });
  assert.equal(plain.grounded, false);
  assert.equal(tucked.grounded, false);
  runSteps(plain, ZERO, 0.3, { terrain: slope });
  runSteps(tucked, { ...ZERO, tuck: true }, 0.3, { terrain: slope });
  assert.equal(plain.grounded, false);
  assert.equal(tucked.grounded, false);
  assert.deepEqual(tucked, plain);
});

test("屏幕右转 e=+1（heading<0，x<0）与左转 e=-1（heading>0，x>0）符号相反", () => {
  const right = createSkiState(flat);
  const left = createSkiState(flat);
  right.vz = 10;
  left.vz = 10;
  runSteps(right, { edge: 1, weight: 1, brake: false, jump: false, tuck: false }, 0.8, { terrain: flat });
  runSteps(left, { edge: -1, weight: 1, brake: false, jump: false, tuck: false }, 0.8, { terrain: flat });
  assert.ok(right.heading < -0.05, `右转 heading=${right.heading}`);
  assert.ok(left.heading > 0.05, `左转 heading=${left.heading}`);
  assert.ok(right.x < -0.02, `e=+1 应向 -x（屏幕右）偏移，实际 ${right.x}`);
  assert.ok(left.x > 0.02, `e=-1 应向 +x（屏幕左）偏移，实际 ${left.x}`);

  // 同样输入但速度更低时，转向系数 f(speed) 更大（比较角速度绝对值）。
  const slow = createSkiState(flat);
  const fast = createSkiState(flat);
  slow.vz = 5;
  fast.vz = 30;
  stepSki(slow, { edge: 1, weight: 1, brake: false, jump: false, tuck: false }, FIXED_DT, { terrain: flat });
  stepSki(fast, { edge: 1, weight: 1, brake: false, jump: false, tuck: false }, FIXED_DT, { terrain: flat });
  const slowRate = slow.heading / FIXED_DT;
  const fastRate = fast.heading / FIXED_DT;
  assert.ok(Math.abs(slowRate) > Math.abs(fastRate), "低速转向角速度应更大");
});

function dispatchKey(target: EventTarget, type: "keydown" | "keyup", code: string): void {
  const event = new Event(type, { cancelable: true });
  Object.defineProperty(event, "code", { value: code });
  Object.defineProperty(event, "repeat", { value: false });
  target.dispatchEvent(event);
}

test("键盘方向键集成：右键右转、左键左转，松键后 edge 衰减且 heading 稳定", () => {
  const target = new EventTarget();
  const input = new Input(target as unknown as Window);

  const right = createSkiState(flat);
  right.vz = 10;
  dispatchKey(target, "keydown", "ArrowRight");
  const rightInput = input.getSkiInput(false);
  assert.ok(rightInput.edge > 0, `ArrowRight 应给出 edge>0，实际 ${rightInput.edge}`);
  runSteps(right, rightInput, 0.5, { terrain: flat });
  assert.ok(right.heading < -0.05, `按右键 heading 应 < -0.05，实际 ${right.heading}`);
  assert.ok(right.x < -0.05, `按右键 x 应 < -0.05（屏幕右），实际 ${right.x}`);

  dispatchKey(target, "keyup", "ArrowRight");
  const neutral = input.getSkiInput(false);
  assert.equal(neutral.edge, 0);
  runSteps(right, neutral, 0.25, { terrain: flat });
  assert.equal(right.edge, 0, "松键约 0.14 s 后 edge 应衰减到 0");
  const headingAfterRelease = right.heading;
  runSteps(right, neutral, 0.25, { terrain: flat });
  assert.equal(right.heading, headingAfterRelease, "edge 衰减完后 heading 不应再变化");

  const left = createSkiState(flat);
  left.vz = 10;
  dispatchKey(target, "keydown", "ArrowLeft");
  const leftInput = input.getSkiInput(false);
  assert.ok(leftInput.edge < 0, `ArrowLeft 应给出 edge<0，实际 ${leftInput.edge}`);
  runSteps(left, leftInput, 0.5, { terrain: flat });
  assert.ok(left.heading > 0.05, `按左键 heading 应 > 0.05，实际 ${left.heading}`);
  assert.ok(left.x > 0.05, `按左键 x 应 > 0.05（屏幕左），实际 ${left.x}`);
  dispatchKey(target, "keyup", "ArrowLeft");
  input.dispose();
});

test("固定种子随机换刃回归：heading 变化与 x 位移方向始终与 edge 符号相反", () => {
  const rng = mulberry32(20261220);
  for (let round = 0; round < 24; round++) {
    const state = createSkiState(flat);
    state.vz = 8 + rng() * 8;
    state.x = (rng() * 2 - 1) * 3;
    const edge = (round % 2 === 0 ? 1 : -1) * (0.4 + rng() * 0.6);
    const weight = 0.5 + rng() * 0.5;
    const input: SkiInput = { edge, weight, brake: false, jump: false, tuck: false };
    const startX = state.x;
    const startHeading = state.heading;
    runSteps(state, input, 0.3, { terrain: flat });
    assertFiniteState(state);
    const headingDelta = state.heading - startHeading;
    const xDelta = state.x - startX;
    const expectedSign = -Math.sign(edge);
    assert.ok(Math.abs(headingDelta) > 0.03, `第 ${round} 轮 heading 变化过小: ${headingDelta}`);
    assert.equal(Math.sign(headingDelta), expectedSign, `第 ${round} 轮 edge=${edge} headingDelta=${headingDelta}`);
    assert.ok(Math.abs(xDelta) > 0.02, `第 ${round} 轮 x 位移过小: ${xDelta}`);
    assert.equal(Math.sign(xDelta), expectedSign, `第 ${round} 轮 edge=${edge} xDelta=${xDelta}`);
  }
});

test("触屏摇杆右推：mapStick(0.85, 0) 给出 edge>0 并驱动右转", () => {
  const stick = mapStick(0.85, 0);
  assert.ok(stick.edge > 0, `右推摇杆 edge 应 > 0，实际 ${stick.edge}`);
  const state = createSkiState(flat);
  state.vz = 10;
  const touchInput: SkiInput = { edge: stick.edge, weight: stick.weight, brake: false, jump: false, tuck: false };
  runSteps(state, touchInput, 0.5, { terrain: flat });
  assert.ok(state.heading < -0.05, `右推摇杆 heading 应 < -0.05，实际 ${state.heading}`);
  assert.ok(state.x < -0.05, `右推摇杆 x 应 < -0.05，实际 ${state.x}`);
});

test("ollie 落地后恢复换刃转向", () => {
  const state = createSkiState(flat);
  state.vz = 10;
  stepSki(state, { ...ZERO, jump: true }, FIXED_DT, { terrain: flat });
  assert.equal(state.grounded, false);
  let guard = 0;
  while (!state.grounded && guard < Math.round(4 / FIXED_DT)) {
    stepSki(state, ZERO, FIXED_DT, { terrain: flat });
    guard += 1;
  }
  assert.equal(state.grounded, true, "应在 4 s 内落地");
  const headingAtLanding = state.heading;
  assert.equal(headingAtLanding, 0);
  runSteps(state, { edge: -1, weight: 1, brake: false, jump: false, tuck: false }, 0.4, { terrain: flat });
  assert.ok(state.heading > 0.05, `落地后按左键 heading 应 > 0.05，实际 ${state.heading}`);
  assert.ok(state.x > 0.05, `落地后按左键 x 应 > 0.05，实际 ${state.x}`);
});

test("空中不换刃转向、禁止二段跳，随后正常落地", () => {
  const state = createSkiState(slope);
  state.vz = 12;
  stepSki(state, { ...ZERO, jump: true }, FIXED_DT, { terrain: slope });
  assert.equal(state.grounded, false);
  assert.equal(state.jumpGuard, "ollie");
  assert.equal(state.ollieJumps, 1);
  assert.ok(state.vy > 0);
  const headingAfterJump = state.heading;
  const airStartZ = state.z;

  for (let i = 0; i < Math.round(0.4 / FIXED_DT); i++) {
    stepSki(state, { edge: 1, weight: 1, brake: false, jump: true, tuck: false }, FIXED_DT, { terrain: slope });
    assert.equal(state.heading, headingAfterJump);
    assert.equal(state.ollieJumps, 1);
    assert.ok(state.z > airStartZ);
  }
  assert.equal(state.grounded, false);

  let guard = 0;
  while (!state.grounded && guard < Math.round(4 / FIXED_DT)) {
    stepSki(state, ZERO, FIXED_DT, { terrain: slope });
    guard += 1;
  }
  assert.equal(state.grounded, true, "应在 4 s 内落地");
  assert.equal(state.vy, 0);
  assert.equal(state.jumpGuard, "none");
  assert.equal(state.landings, 1);
  assert.ok(state.jumpScore > 0);
  assert.ok(Math.abs(state.y - slope(state.x, state.z)) < 1e-9);
  assert.ok(state.stuck === false || state.stuckTime < 3);
});

test("跳台起跳与 ollie 共用互斥守卫，落地前不能再次起跳", () => {
  const world = {
    seed: 1,
    trees: [],
    rocks: [],
    ramps: [{ id: 0, x: 0, y: 0, z: 6, radius: 40, kick: 4.5, speedFactor: 0.25, rot: 0 }],
  };
  const state = createSkiState(flat);
  state.vz = 8;
  stepSki(state, ZERO, FIXED_DT, { terrain: flat, world });
  assert.equal(state.grounded, false);
  assert.equal(state.jumpGuard, "ramp");
  assert.equal(state.rampJumps, 1);
  assert.equal(state.ollieJumps, 0);
  assert.ok(state.vy > 4.5);

  for (let i = 0; i < Math.round(0.3 / FIXED_DT); i++) {
    stepSki(state, { ...ZERO, jump: true }, FIXED_DT, { terrain: flat, world });
    assert.equal(state.ollieJumps, 0);
    assert.equal(state.rampJumps, 1);
  }
  let guard = 0;
  while (!state.grounded && guard < Math.round(4 / FIXED_DT)) {
    stepSki(state, ZERO, FIXED_DT, { terrain: flat, world });
    guard += 1;
  }
  assert.equal(state.grounded, true);
  const rampJumpsAtLanding = state.rampJumps;
  // 仍处于同一跳台范围内，不应反复自动起跳。
  runSteps(state, ZERO, 1.5, { terrain: flat, world });
  assert.equal(state.rampJumps, rampJumpsAtLanding);
});

test("越界重置到边界内至少 2 m、速度清零、朝向沿滚落线", () => {
  for (const sign of [-1, 1]) {
    const state = createSkiState(flat);
    state.z = 120;
    const hw = corridorHalfWidth(state.z);
    state.x = sign * (hw + 5);
    state.vx = sign * 6;
    state.vz = 3;
    state.heading = 1.1;
    stepSki(state, ZERO, FIXED_DT, { terrain: flat });
    assert.equal(state.resets, 1);
    const hwAfter = corridorHalfWidth(state.z);
    assert.ok(sign * state.x <= hwAfter - 2, "重置点应至少内缩 2 m");
    assert.ok(Math.abs(state.x - sign * (hwAfter - 2.5)) < 1e-9);
    assert.equal(state.vx, 0);
    assert.equal(state.vz, 0);
    assert.equal(state.vy, 0);
    assert.equal(state.grounded, true);
    assert.equal(state.heading, 0, "朝向应沿滚落线（本实现坐标 +z 下坡）");
    runSteps(state, ZERO, 0.5, { terrain: flat });
    assert.equal(state.resets, 1);
  }
});

test("结束条件只认 z ≥ finishZ，不依赖 finishY", () => {
  const high = createSkiState(flat);
  high.x = 0;
  high.z = FINISH_Z - 0.01;
  high.y = 500;
  high.grounded = false;
  high.vy = 0;
  high.vz = 5;
  stepSki(high, ZERO, FIXED_DT, { terrain: flat });
  assert.equal(high.finished, true);

  const lowButBefore = createSkiState(flat);
  lowButBefore.x = 0;
  lowButBefore.z = FINISH_Z - 10;
  lowButBefore.y = -500;
  lowButBefore.grounded = false;
  lowButBefore.vy = 0;
  lowButBefore.vz = 5;
  stepSki(lowButBefore, ZERO, FIXED_DT, { terrain: flat });
  assert.equal(lowButBefore.finished, false);
});

test("低速持续 3 秒标记卡死，重新移动后解除", () => {
  const state = createSkiState(flat);
  runSteps(state, ZERO, 2.9, { terrain: flat });
  assert.equal(state.stuck, false);
  runSteps(state, ZERO, 0.3, { terrain: flat });
  assert.equal(state.stuck, true);
  assert.ok(state.stuckTime >= 3);

  state.vx = 2;
  stepSki(state, ZERO, FIXED_DT, { terrain: flat });
  assert.equal(state.stuck, false);
  assert.equal(state.stuckTime, 0);
  assert.ok(horizontalSpeed(state) > 1);
});

test("固定种子随机按键 60 s：无 NaN、速度不超过上限、机械能不增", () => {
  const rng = mulberry32(20260101);
  const state = createSkiState();
  const initialEnergy = mechanicalEnergy(state);
  const input: SkiInput = { edge: 0, weight: 0, brake: false, jump: false, tuck: false };
  let changeIn = 0;
  const steps = Math.round(60 / FIXED_DT);

  for (let i = 0; i < steps; i++) {
    if (state.finished) resetSkiState(state);
    changeIn -= FIXED_DT;
    if (changeIn <= 0) {
      changeIn = 0.2 + rng() * 0.9;
      input.edge = [-1, -0.5, 0, 0.5, 1][Math.floor(rng() * 5)];
      input.weight = [-0.5, 0, 0.5, 1][Math.floor(rng() * 4)];
      input.brake = rng() < 0.14;
    }
    stepSki(state, input, FIXED_DT);
    assertFiniteState(state);
    assert.ok(horizontalSpeed(state) <= MAX_SPEED + 1e-6, `速度超限: ${horizontalSpeed(state)}`);
    assert.ok(state.z <= FINISH_Z + 2);
    assert.ok(Math.abs(state.x) <= corridorHalfWidth(state.z) + 1e-6);
    const energy = mechanicalEnergy(state);
    assert.ok(energy <= initialEnergy + 1e-6, `机械能增加: ${energy} > ${initialEnergy}`);
  }
});

test("ollie 冲量带来的能量增量有界，非永动机", () => {
  const state = createSkiState(slope);
  state.vz = 10;
  const before = mechanicalEnergy(state);
  stepSki(state, { ...ZERO, jump: true }, FIXED_DT, { terrain: slope });
  const after = mechanicalEnergy(state);
  const impulseBound = 4.2 * Math.hypot(10, 0) + 0.5 * 4.2 * 4.2 + 0.5;
  assert.ok(after - before <= impulseBound + 1e-6);
  assert.ok(after - before > 0, "ollie 冲量应注入有限能量");
});

test("固定种子 120 s 循环仿真：单帧步数有上限、位置越界被重置、实体数量不增长", () => {
  const world = generateWorld(424242);
  const counts = { trees: world.trees.length, rocks: world.rocks.length, ramps: world.ramps.length };
  const rng = mulberry32(777);
  const state = createSkiState();
  const input: SkiInput = { edge: 0, weight: 0, brake: false, jump: false, tuck: false };
  let changeIn = 0;
  let totalSteps = 0;
  let maxFrameSteps = 0;
  let maxSpeedSeen = 0;
  let autoResets = 0;
  let worldMutated = false;

  const loop = new FixedLoop(FIXED_DT, MAX_STEPS_PER_FRAME, MAX_FRAME_DT, (dt) => {
    if (state.finished) resetSkiState(state);
    changeIn -= dt;
    if (changeIn <= 0) {
      changeIn = 0.15 + rng() * 0.8;
      input.edge = [-1, 0, 1][Math.floor(rng() * 3)];
      input.weight = [-1, 0, 1][Math.floor(rng() * 3)];
      input.brake = rng() < 0.12;
      input.jump = rng() < 0.12;
    } else {
      input.jump = false;
    }
    const resetsBefore = state.resets;
    stepSki(state, input, dt, { world });
    totalSteps += 1;
    autoResets += state.resets > resetsBefore ? 1 : 0;
    assertFiniteState(state);
    const speed = horizontalSpeed(state);
    maxSpeedSeen = Math.max(maxSpeedSeen, speed);
    assert.ok(speed <= MAX_SPEED + 1e-6);
    assert.ok(state.z >= -1 && state.z <= FINISH_Z + 2, `z 越界: ${state.z}`);
    assert.ok(Math.abs(state.x) <= corridorHalfWidth(state.z) + 1e-6, `x 越界: ${state.x}`);
    if (
      world.trees.length !== counts.trees ||
      world.rocks.length !== counts.rocks ||
      world.ramps.length !== counts.ramps
    ) {
      worldMutated = true;
    }
  });

  let now = 0;
  loop.frame(0);
  for (let frame = 0; frame < 7200; frame++) {
    now += (1000 / 60) * (frame === 1200 ? 5 : 1);
    const result = loop.frame(now);
    maxFrameSteps = Math.max(maxFrameSteps, result.steps);
    assert.ok(result.steps <= MAX_STEPS_PER_FRAME, `单帧步数 ${result.steps} 超过上限`);
  }

  assert.ok(totalSteps > 120 * 60 * 1.5, `总步数过少: ${totalSteps}`);
  assert.ok(maxFrameSteps <= MAX_STEPS_PER_FRAME);
  assert.ok(maxSpeedSeen <= MAX_SPEED);
  assert.ok(autoResets >= 0);
  assert.ok(worldMutated === false);
  assert.deepEqual(
    { trees: world.trees.length, rocks: world.rocks.length, ramps: world.ramps.length },
    counts,
  );
});
