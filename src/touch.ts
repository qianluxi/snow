import { mapStick } from "./input.ts";
import type { SkiInput } from "./sim/ski.ts";

export interface TouchControlsOptions {
  force?: boolean;
}

function requireChild<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`Touch control element not found: ${selector}`);
  return el;
}

function clampUnit(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

/**
 * 触屏控件：左下虚拟摇杆（X -> edge, Y -> weight）+ 右下加速/刹车/跳跃按钮。
 * 每个控件跟踪自己的 pointerId，支持多点触控与 pointercancel/lostpointercapture。
 */
export class TouchControls {
  private readonly root: HTMLElement;
  private readonly stickEl: HTMLElement;
  private readonly knobEl: HTMLElement;
  private readonly accelerateEl: HTMLElement;
  private readonly brakeEl: HTMLElement;
  private readonly jumpEl: HTMLElement;

  private readonly tuckPointers = new Set<number>();
  private readonly jumpPointers = new Set<number>();
  private stickPointer: number | null = null;
  private brakePointer: number | null = null;
  private stickX = 0;
  private stickY = 0;
  private brakeDown = false;
  private jumpLatched = false;

  constructor(root: HTMLElement, options: TouchControlsOptions = {}) {
    const container = document.createElement("div");
    container.className = "touch-controls";
    container.innerHTML = `
      <div class="touch-stick" data-touch="stick" aria-label="摇杆：左右换刃，上下重心">
        <div class="touch-stick-ring"></div>
        <div class="touch-knob" data-touch="knob"></div>
      </div>
      <div class="touch-buttons">
        <button type="button" class="touch-btn touch-accelerate" data-touch="accelerate" aria-label="加速">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4l8 8-8 8zM12 4l8 8-8 8z" /></svg>
          <span>加速</span>
        </button>
        <button type="button" class="touch-btn touch-brake" data-touch="brake" aria-label="刹车">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h12v14H6z" /></svg>
          <span>刹车</span>
        </button>
        <button type="button" class="touch-btn touch-jump" data-touch="jump" aria-label="跳跃">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 8h-4v10H9V11H5z" /></svg>
          <span>跳跃</span>
        </button>
      </div>
    `;
    root.appendChild(container);

    this.root = container;
    this.stickEl = requireChild(container, '[data-touch="stick"]');
    this.knobEl = requireChild(container, '[data-touch="knob"]');
    this.accelerateEl = requireChild(container, '[data-touch="accelerate"]');
    this.brakeEl = requireChild(container, '[data-touch="brake"]');
    this.jumpEl = requireChild(container, '[data-touch="jump"]');

    const coarse =
      typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    const enabled = options.force === true || coarse || (navigator.maxTouchPoints ?? 0) > 0;
    this.root.classList.toggle("on", enabled);

    this.stickEl.addEventListener("pointerdown", this.handleStickDown);
    this.stickEl.addEventListener("pointermove", this.handleStickMove);
    this.stickEl.addEventListener("pointerup", this.handleStickEnd);
    this.stickEl.addEventListener("pointercancel", this.handleStickEnd);
    this.stickEl.addEventListener("lostpointercapture", this.handleStickEnd);
    this.accelerateEl.addEventListener("pointerdown", this.handleAccelerateDown);
    this.accelerateEl.addEventListener("pointerup", this.handleAccelerateEnd);
    this.accelerateEl.addEventListener("pointercancel", this.handleAccelerateEnd);
    this.accelerateEl.addEventListener("lostpointercapture", this.handleAccelerateEnd);
    this.brakeEl.addEventListener("pointerdown", this.handleBrakeDown);
    this.brakeEl.addEventListener("pointerup", this.handleBrakeEnd);
    this.brakeEl.addEventListener("pointercancel", this.handleBrakeEnd);
    this.brakeEl.addEventListener("lostpointercapture", this.handleBrakeEnd);
    this.jumpEl.addEventListener("pointerdown", this.handleJumpDown);
    this.jumpEl.addEventListener("pointerup", this.handleJumpEnd);
    this.jumpEl.addEventListener("pointercancel", this.handleJumpEnd);
    this.jumpEl.addEventListener("lostpointercapture", this.handleJumpEnd);
    this.root.addEventListener("contextmenu", this.preventContextMenu);
  }

  private preventContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  private updateStick(event: PointerEvent): void {
    const rect = this.stickEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const radius = Math.min(rect.width, rect.height) / 2;
    this.stickX = clampUnit((event.clientX - cx) / radius);
    this.stickY = clampUnit(-(event.clientY - cy) / radius);
    this.knobEl.style.transform = `translate(${this.stickX * radius * 0.55}px, ${-this.stickY * radius * 0.55}px)`;
  }

  private handleStickDown = (event: PointerEvent): void => {
    if (this.stickPointer !== null) return;
    event.preventDefault();
    this.stickPointer = event.pointerId;
    try {
      this.stickEl.setPointerCapture(event.pointerId);
    } catch {
      // 合成事件或已释放的指针无法捕获时仍按普通事件处理。
    }
    this.stickEl.classList.add("active");
    this.updateStick(event);
  };

  private handleStickMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.stickPointer) return;
    event.preventDefault();
    this.updateStick(event);
  };

  private handleStickEnd = (event: PointerEvent): void => {
    if (event.pointerId !== this.stickPointer) return;
    this.stickPointer = null;
    this.stickX = 0;
    this.stickY = 0;
    this.stickEl.classList.remove("active");
    this.knobEl.style.transform = "translate(0px, 0px)";
  };

  private handleAccelerateDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.tuckPointers.add(event.pointerId);
    this.accelerateEl.classList.add("active");
    try {
      this.accelerateEl.setPointerCapture(event.pointerId);
    } catch {
      // 同上。
    }
  };

  private handleAccelerateEnd = (event: PointerEvent): void => {
    this.tuckPointers.delete(event.pointerId);
    if (this.tuckPointers.size === 0) this.accelerateEl.classList.remove("active");
  };

  private handleBrakeDown = (event: PointerEvent): void => {
    if (this.brakePointer !== null) return;
    event.preventDefault();
    this.brakePointer = event.pointerId;
    this.brakeDown = true;
    try {
      this.brakeEl.setPointerCapture(event.pointerId);
    } catch {
      // 同上。
    }
    this.brakeEl.classList.add("active");
  };

  private handleBrakeEnd = (event: PointerEvent): void => {
    if (event.pointerId !== this.brakePointer) return;
    this.brakePointer = null;
    this.brakeDown = false;
    this.brakeEl.classList.remove("active");
  };

  private handleJumpDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.jumpLatched = true;
    this.jumpPointers.add(event.pointerId);
    this.jumpEl.classList.add("active");
    try {
      this.jumpEl.setPointerCapture(event.pointerId);
    } catch {
      // 同上。
    }
  };

  private handleJumpEnd = (event: PointerEvent): void => {
    this.jumpPointers.delete(event.pointerId);
    if (this.jumpPointers.size === 0) this.jumpEl.classList.remove("active");
  };

  consumeJump(): boolean {
    if (!this.jumpLatched) return false;
    this.jumpLatched = false;
    return true;
  }

  readInput(): SkiInput {
    const { edge, weight } = mapStick(this.stickX, this.stickY);
    return { edge, weight, brake: this.brakeDown, jump: false, tuck: this.tuckPointers.size > 0 };
  }

  reset(): void {
    this.tuckPointers.clear();
    this.jumpPointers.clear();
    this.stickPointer = null;
    this.brakePointer = null;
    this.stickX = 0;
    this.stickY = 0;
    this.brakeDown = false;
    this.jumpLatched = false;
    this.knobEl.style.transform = "translate(0px, 0px)";
    this.stickEl.classList.remove("active");
    this.accelerateEl.classList.remove("active");
    this.brakeEl.classList.remove("active");
    this.jumpEl.classList.remove("active");
  }

  dispose(): void {
    this.reset();
    this.stickEl.removeEventListener("pointerdown", this.handleStickDown);
    this.stickEl.removeEventListener("pointermove", this.handleStickMove);
    this.stickEl.removeEventListener("pointerup", this.handleStickEnd);
    this.stickEl.removeEventListener("pointercancel", this.handleStickEnd);
    this.stickEl.removeEventListener("lostpointercapture", this.handleStickEnd);
    this.accelerateEl.removeEventListener("pointerdown", this.handleAccelerateDown);
    this.accelerateEl.removeEventListener("pointerup", this.handleAccelerateEnd);
    this.accelerateEl.removeEventListener("pointercancel", this.handleAccelerateEnd);
    this.accelerateEl.removeEventListener("lostpointercapture", this.handleAccelerateEnd);
    this.brakeEl.removeEventListener("pointerdown", this.handleBrakeDown);
    this.brakeEl.removeEventListener("pointerup", this.handleBrakeEnd);
    this.brakeEl.removeEventListener("pointercancel", this.handleBrakeEnd);
    this.brakeEl.removeEventListener("lostpointercapture", this.handleBrakeEnd);
    this.jumpEl.removeEventListener("pointerdown", this.handleJumpDown);
    this.jumpEl.removeEventListener("pointerup", this.handleJumpEnd);
    this.jumpEl.removeEventListener("pointercancel", this.handleJumpEnd);
    this.jumpEl.removeEventListener("lostpointercapture", this.handleJumpEnd);
    this.root.removeEventListener("contextmenu", this.preventContextMenu);
    this.root.remove();
  }
}
