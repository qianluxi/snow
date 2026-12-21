import type { SkiInput } from "./sim/ski.ts";

export interface TouchSample {
  stickX: number;
  stickY: number;
  brake: boolean;
  jump: boolean;
  tuck?: boolean;
}

export const STICK_DEADZONE = 0.15;

function clampAxis(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (Math.abs(value) <= STICK_DEADZONE) return 0;
  return Math.max(-1, Math.min(1, value));
}

/** 单摇杆映射：X 轴 -> edge（换刃），Y 轴（向上为 +1）-> weight（重心前压/后坐）。 */
export function mapStick(stickX: number, stickY: number): { edge: number; weight: number } {
  return { edge: clampAxis(stickX), weight: clampAxis(stickY) };
}

export function mapTouchToSki(sample: TouchSample): SkiInput {
  const { edge, weight } = mapStick(sample.stickX, sample.stickY);
  return {
    edge,
    weight,
    brake: sample.brake === true,
    jump: sample.jump === true,
    tuck: sample.tuck === true,
  };
}

/** 键盘与触屏合并：两个连续轴相加并夹取，布尔量取或；weight 轴始终保留。 */
export function combineSkiInput(keyboard: SkiInput, touch: SkiInput): SkiInput {
  return {
    edge: Math.max(-1, Math.min(1, keyboard.edge + touch.edge)),
    weight: Math.max(-1, Math.min(1, keyboard.weight + touch.weight)),
    brake: keyboard.brake || touch.brake,
    jump: keyboard.jump || touch.jump,
    tuck: keyboard.tuck || touch.tuck,
  };
}

export class Input {
  private readonly keys = new Set<string>();
  private readonly pressed = new Set<string>();
  private readonly target: Window;

  constructor(target: Window) {
    this.target = target;
    this.target.addEventListener("keydown", this.handleKeyDown);
    this.target.addEventListener("keyup", this.handleKeyUp);
    this.target.addEventListener("blur", this.handleBlur);
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    const code = event.code;
    if (isGameKey(code)) {
      event.preventDefault();
    }
    if (!event.repeat) {
      this.pressed.add(code);
    }
    this.keys.add(code);
  };

  private handleKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
  };

  isDown(code: string): boolean {
    return this.keys.has(code);
  }

  wasPressed(code: string): boolean {
    return this.pressed.has(code);
  }

  consumePressed(code: string): boolean {
    if (!this.pressed.has(code)) return false;
    this.pressed.delete(code);
    return true;
  }

  endFrame(): void {
    this.pressed.clear();
  }

  getEdgeTarget(): number {
    let value = 0;
    if (this.isDown("KeyD") || this.isDown("ArrowRight")) value += 1;
    if (this.isDown("KeyA") || this.isDown("ArrowLeft")) value -= 1;
    return Math.max(-1, Math.min(1, value));
  }

  getWeightTarget(): number {
    let value = 0;
    if (this.isDown("KeyW") || this.isDown("ArrowUp")) value += 1;
    if (this.isDown("KeyS") || this.isDown("ArrowDown")) value -= 1;
    return Math.max(-1, Math.min(1, value));
  }

  getBrake(): boolean {
    return this.isDown("KeyC");
  }

  getTuck(): boolean {
    return this.isDown("ShiftLeft") || this.isDown("ShiftRight");
  }

  getSkiInput(jump: boolean): SkiInput {
    return {
      edge: this.getEdgeTarget(),
      weight: this.getWeightTarget(),
      brake: this.getBrake(),
      jump,
      tuck: this.getTuck(),
    };
  }

  dispose(): void {
    this.target.removeEventListener("keydown", this.handleKeyDown);
    this.target.removeEventListener("keyup", this.handleKeyUp);
    this.target.removeEventListener("blur", this.handleBlur);
  }
}

function isGameKey(code: string): boolean {
  return (
    code === "Space" ||
    code === "KeyA" ||
    code === "KeyD" ||
    code === "KeyW" ||
    code === "KeyS" ||
    code === "KeyC" ||
    code === "ShiftLeft" ||
    code === "ShiftRight" ||
    code === "KeyP" ||
    code === "KeyR" ||
    code === "ArrowLeft" ||
    code === "ArrowRight" ||
    code === "ArrowUp" ||
    code === "ArrowDown"
  );
}
