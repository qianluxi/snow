import { FIXED_DT, MAX_FRAME_DT, MAX_STEPS_PER_FRAME } from "../config.ts";

export interface FrameResult {
  steps: number;
  alpha: number;
}

export class FixedLoop {
  private readonly fixedDt: number;
  private readonly maxSteps: number;
  private readonly maxFrameDt: number;
  private readonly onStep: (dt: number) => void;
  private accumulator = 0;
  private lastTime: number | null = null;
  private paused = false;

  constructor(fixedDt: number, maxSteps: number, maxFrameDt: number, onStep: (dt: number) => void) {
    this.fixedDt = fixedDt;
    this.maxSteps = maxSteps;
    this.maxFrameDt = maxFrameDt;
    this.onStep = onStep;
  }

  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    this.accumulator = 0;
    this.lastTime = null;
  }

  isPaused(): boolean {
    return this.paused;
  }

  stepOnce(): void {
    this.onStep(this.fixedDt);
  }

  frame(nowMs: number): FrameResult {
    if (this.lastTime === null) {
      this.lastTime = nowMs;
      return { steps: 0, alpha: 0 };
    }
    const elapsed = Math.max(0, (nowMs - this.lastTime) / 1000);
    this.lastTime = nowMs;
    if (this.paused) {
      return { steps: 0, alpha: 0 };
    }
    const clamped = Math.min(elapsed, this.maxFrameDt);
    this.accumulator += clamped;
    let steps = 0;
    while (this.accumulator >= this.fixedDt && steps < this.maxSteps) {
      this.onStep(this.fixedDt);
      this.accumulator -= this.fixedDt;
      steps += 1;
    }
    if (this.accumulator > this.fixedDt * this.maxSteps) {
      this.accumulator = this.fixedDt;
    }
    const alpha = Math.min(1, Math.max(0, this.accumulator / this.fixedDt));
    return { steps, alpha };
  }
}

export function createGameLoop(onStep: (dt: number) => void): FixedLoop {
  return new FixedLoop(FIXED_DT, MAX_STEPS_PER_FRAME, MAX_FRAME_DT, onStep);
}
