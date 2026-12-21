import test from "node:test";
import assert from "node:assert/strict";
import {
  STICK_DEADZONE,
  Input,
  combineSkiInput,
  mapStick,
  mapTouchToSki,
} from "../src/input.ts";

function dispatchKey(target: EventTarget, type: "keydown" | "keyup", code: string): void {
  const event = new Event(type, { cancelable: true });
  Object.defineProperty(event, "code", { value: code });
  Object.defineProperty(event, "repeat", { value: false });
  target.dispatchEvent(event);
}

test("键盘映射保留 edge/weight/brake/jump 语义", () => {
  const target = new EventTarget();
  const input = new Input(target as unknown as Window);
  dispatchKey(target, "keydown", "KeyD");
  dispatchKey(target, "keydown", "KeyW");
  dispatchKey(target, "keydown", "KeyC");
  assert.deepEqual(input.getSkiInput(true), {
    edge: 1,
    weight: 1,
    brake: true,
    jump: true,
    tuck: false,
  });

  dispatchKey(target, "keyup", "KeyD");
  dispatchKey(target, "keydown", "KeyA");
  dispatchKey(target, "keyup", "KeyW");
  dispatchKey(target, "keydown", "KeyS");
  dispatchKey(target, "keyup", "KeyC");
  assert.deepEqual(input.getSkiInput(false), {
    edge: -1,
    weight: -1,
    brake: false,
    jump: false,
    tuck: false,
  });

  target.dispatchEvent(new Event("blur"));
  assert.deepEqual(input.getSkiInput(false), {
    edge: 0,
    weight: 0,
    brake: false,
    jump: false,
    tuck: false,
  });
  input.dispose();
});

test("Shift 左右键映射到 tuck，松开与失焦清空；↓/S 仍只影响 weight", () => {
  const target = new EventTarget();
  const input = new Input(target as unknown as Window);
  dispatchKey(target, "keydown", "KeyS");
  dispatchKey(target, "keydown", "ArrowDown");
  assert.equal(input.getSkiInput(false).weight, -1);
  assert.equal(input.getSkiInput(false).tuck, false);

  dispatchKey(target, "keydown", "ShiftLeft");
  assert.deepEqual(input.getSkiInput(false), {
    edge: 0,
    weight: -1,
    brake: false,
    jump: false,
    tuck: true,
  });

  dispatchKey(target, "keyup", "ShiftLeft");
  assert.equal(input.getSkiInput(false).tuck, false);
  dispatchKey(target, "keydown", "ShiftRight");
  assert.equal(input.getSkiInput(false).tuck, true);

  target.dispatchEvent(new Event("blur"));
  assert.equal(input.getSkiInput(false).tuck, false);
  assert.equal(input.getSkiInput(false).weight, 0);
  input.dispose();
});

test("单摇杆 X->edge、Y->weight，含死区与夹取", () => {
  assert.deepEqual(mapStick(1, 0), { edge: 1, weight: 0 });
  assert.deepEqual(mapStick(-1, 0), { edge: -1, weight: 0 });
  assert.deepEqual(mapStick(0, 1), { edge: 0, weight: 1 });
  assert.deepEqual(mapStick(0, -0.8), { edge: 0, weight: -0.8 });
  assert.deepEqual(mapStick(0.05, -0.05), { edge: 0, weight: 0 });
  assert.ok(STICK_DEADZONE > 0.05);
  assert.deepEqual(mapStick(5, -5), { edge: 1, weight: -1 });
  assert.deepEqual(mapStick(Number.NaN, Number.POSITIVE_INFINITY), { edge: 0, weight: 0 });
});

test("触屏采样映射与键盘合并：weight 不丢失，布尔量取或", () => {
  const touch = mapTouchToSki({ stickX: 0.5, stickY: -1, brake: true, jump: false });
  assert.deepEqual(touch, { edge: 0.5, weight: -1, brake: true, jump: false, tuck: false });

  const tuckedTouch = mapTouchToSki({ stickX: 0, stickY: 0, brake: false, jump: false, tuck: true });
  assert.equal(tuckedTouch.tuck, true);

  const merged = combineSkiInput(
    { edge: -0.8, weight: 0.4, brake: false, jump: false, tuck: false },
    { edge: 0.5, weight: 0.8, brake: true, jump: true, tuck: true },
  );
  assert.ok(Math.abs(merged.edge - -0.3) < 1e-12);
  assert.equal(merged.weight, 1);
  assert.equal(merged.brake, true);
  assert.equal(merged.jump, true);
  assert.equal(merged.tuck, true);

  const touchOnlyWeight = combineSkiInput(
    { edge: 0, weight: 1, brake: false, jump: false, tuck: false },
    mapTouchToSki({ stickX: 0, stickY: -1, brake: false, jump: false, tuck: false }),
  );
  assert.equal(touchOnlyWeight.edge, 0);
  assert.equal(touchOnlyWeight.weight, 0, "同轴相反输入相互抵消并夹取");
  assert.equal(touchOnlyWeight.tuck, false);
});
