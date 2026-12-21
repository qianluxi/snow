import test from "node:test";
import assert from "node:assert/strict";
import { FIXED_DT } from "../src/config.ts";
import { createSkiState, stepSki } from "../src/sim/ski.ts";
import { TouchControls } from "../src/touch.ts";

class FakeClassList {
  private readonly names = new Set<string>();

  add(...names: string[]): void {
    for (const name of names) this.names.add(name);
  }

  remove(...names: string[]): void {
    for (const name of names) this.names.delete(name);
  }

  contains(name: string): boolean {
    return this.names.has(name);
  }

  toggle(name: string, force?: boolean): boolean {
    if (force === undefined) {
      if (this.names.has(name)) this.names.delete(name);
      else this.names.add(name);
    } else if (force) {
      this.names.add(name);
    } else {
      this.names.delete(name);
    }
    return this.names.has(name);
  }
}

interface FakePointerEvent {
  pointerId: number;
  clientX: number;
  clientY: number;
  preventDefault(): void;
}

type Listener = (event: FakePointerEvent) => void;

class FakeElement {
  readonly tagName: string;
  className = "";
  innerHTML = "";
  style: Record<string, string> = {};
  readonly classList = new FakeClassList();
  readonly children = new Map<string, FakeElement>();
  readonly listeners = new Map<string, Set<Listener>>();
  parent: FakeElement | null = null;
  removed = false;

  constructor(tagName = "div") {
    this.tagName = tagName;
  }

  appendChild(child: FakeElement): FakeElement {
    child.parent = this;
    return child;
  }

  remove(): void {
    this.removed = true;
  }

  querySelector(selector: string): FakeElement | null {
    return this.children.get(selector) ?? null;
  }

  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string, event: FakePointerEvent): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const listener of [...set]) listener(event);
  }

  setPointerCapture(): void {}

  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: 100, height: 100 };
  }
}

interface TestDom {
  container: FakeElement;
  controls: TouchControls;
  el(name: string): FakeElement;
}

function setup(): TestDom {
  const created: FakeElement[] = [];
  const fakeDocument = {
    createElement: (): FakeElement => {
      const container = new FakeElement();
      for (const name of ["stick", "knob", "accelerate", "brake", "jump"]) {
        container.children.set(`[data-touch="${name}"]`, new FakeElement(name === "stick" ? "div" : "button"));
      }
      created.push(container);
      return container;
    },
  };
  const fakeWindow = { matchMedia: (): { matches: boolean } => ({ matches: false }) };
  Object.defineProperty(globalThis, "document", { value: fakeDocument, configurable: true, writable: true });
  Object.defineProperty(globalThis, "window", { value: fakeWindow, configurable: true, writable: true });

  const root = new FakeElement();
  const controls = new TouchControls(root as unknown as HTMLElement, { force: true });
  const container = created[0];
  if (!container) throw new Error("TouchControls 未创建容器");
  const el = (name: string): FakeElement => {
    const found = container.querySelector(`[data-touch="${name}"]`);
    if (!found) throw new Error(`缺少模拟触屏控件: ${name}`);
    return found;
  };
  return { container, controls, el };
}

function fire(el: FakeElement, type: string, pointerId: number): void {
  el.dispatch(type, { pointerId, clientX: 0, clientY: 0, preventDefault() {} });
}

test("触屏加速按钮多指针：刹车并行、pointerup/pointercancel/lostpointercapture 与同键多指", () => {
  const dom = setup();
  const accel = dom.el("accelerate");
  const brake = dom.el("brake");

  assert.equal(dom.container.classList.contains("on"), true);
  assert.equal(dom.controls.readInput().tuck, false);
  assert.equal(accel.classList.contains("active"), false);

  fire(accel, "pointerdown", 21);
  assert.equal(dom.controls.readInput().tuck, true);
  assert.equal(accel.classList.contains("active"), true);

  fire(brake, "pointerdown", 22);
  assert.equal(dom.controls.readInput().brake, true);
  assert.equal(dom.controls.readInput().tuck, true);
  fire(brake, "pointerup", 22);
  assert.equal(dom.controls.readInput().brake, false);
  assert.equal(dom.controls.readInput().tuck, true);
  assert.equal(accel.classList.contains("active"), true);

  fire(accel, "pointerup", 21);
  assert.equal(dom.controls.readInput().tuck, false);
  assert.equal(accel.classList.contains("active"), false);

  fire(accel, "pointerdown", 23);
  fire(accel, "pointercancel", 23);
  assert.equal(dom.controls.readInput().tuck, false);
  assert.equal(accel.classList.contains("active"), false);

  fire(accel, "pointerdown", 24);
  fire(accel, "lostpointercapture", 24);
  assert.equal(dom.controls.readInput().tuck, false);
  assert.equal(accel.classList.contains("active"), false);

  fire(accel, "pointerdown", 25);
  fire(accel, "pointerdown", 26);
  fire(accel, "pointerup", 25);
  assert.equal(dom.controls.readInput().tuck, true);
  assert.equal(accel.classList.contains("active"), true);
  fire(accel, "pointerup", 26);
  assert.equal(dom.controls.readInput().tuck, false);
  assert.equal(accel.classList.contains("active"), false);

  dom.controls.dispose();
});

test("触屏摇杆右推：指针右移给出 edge>0 并驱动右转", () => {
  const dom = setup();
  const stick = dom.el("stick");
  const pointer = { pointerId: 41, clientX: 85, clientY: 50, preventDefault() {} };
  stick.dispatch("pointerdown", pointer);
  const input = dom.controls.readInput();
  assert.ok(input.edge > 0, `摇杆右推 edge 应 > 0，实际 ${input.edge}`);

  const state = createSkiState(() => 0);
  state.vz = 10;
  const steps = Math.round(0.5 / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    stepSki(state, input, FIXED_DT, { terrain: () => 0 });
  }
  assert.ok(state.heading < -0.05, `触屏右推 heading 应 < -0.05，实际 ${state.heading}`);
  assert.ok(state.x < -0.05, `触屏右推 x 应 < -0.05，实际 ${state.x}`);

  stick.dispatch("pointerup", pointer);
  assert.equal(dom.controls.readInput().edge, 0);
  dom.controls.dispose();
});

test("触屏 reset()/dispose() 清空加速状态：readInput().tuck 归零且松开后不复活", () => {
  const dom = setup();
  const accel = dom.el("accelerate");
  const brake = dom.el("brake");

  fire(accel, "pointerdown", 31);
  fire(brake, "pointerdown", 32);
  assert.equal(dom.controls.readInput().tuck, true);
  assert.equal(dom.controls.readInput().brake, true);

  dom.controls.reset();
  assert.equal(dom.controls.readInput().tuck, false);
  assert.equal(dom.controls.readInput().brake, false);
  assert.equal(accel.classList.contains("active"), false);
  assert.equal(brake.classList.contains("active"), false);

  fire(accel, "pointerup", 31);
  assert.equal(dom.controls.readInput().tuck, false);
  assert.equal(accel.classList.contains("active"), false);

  fire(accel, "pointerdown", 33);
  assert.equal(dom.controls.readInput().tuck, true);
  dom.controls.dispose();
  assert.equal(dom.controls.readInput().tuck, false);
  assert.equal(accel.classList.contains("active"), false);
  assert.equal(dom.container.removed, true);

  fire(accel, "pointerdown", 34);
  assert.equal(dom.controls.readInput().tuck, false);
  assert.equal(accel.classList.contains("active"), false);
});
