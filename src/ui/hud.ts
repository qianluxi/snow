import { RULESET_VERSION, START_Z } from "../config.ts";
import { horizontalSpeed, type SkiState } from "../sim/ski.ts";
import type { LegacySaveV1, SaveData } from "../persistence.ts";

export interface HudInfo {
  seed: number;
  save: SaveData;
  legacy?: LegacySaveV1 | null;
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  const secs = Math.floor(rest);
  const tenths = Math.floor((rest - secs) * 10);
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

function requireElement<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`HUD element not found: ${selector}`);
  return el;
}

export class Hud {
  private readonly speedEl: HTMLElement;
  private readonly distanceEl: HTMLElement;
  private readonly dropEl: HTMLElement;
  private readonly timeEl: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly airEl: HTMLElement;
  private readonly edgeFill: HTMLElement;
  private readonly weightFill: HTMLElement;
  private readonly bankEl: HTMLElement;
  private readonly legacyEl: HTMLElement;
  private readonly seedEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly jumpEl: HTMLElement;
  private readonly overlayEl: HTMLElement;
  private readonly dialogEl: HTMLElement;

  private flashText = "";
  private flashUntil = 0;
  private lastToast = "";
  private lastJumpText = "";
  private jumpVisible = false;

  constructor(root: HTMLElement) {
    root.innerHTML = `
      <div class="hud-panel hud-top-left">
        <div class="hud-speed">
          <div class="hud-label">速度</div>
          <span class="value" data-hud="speed">0</span><span class="unit">KM/H</span>
        </div>
        <div class="hud-sub">
          <div>距离 <b data-hud="distance">0 m</b></div>
          <div>落差 <b data-hud="drop">0 m</b></div>
          <div>时间 <b data-hud="time">00:00.0</b></div>
        </div>
      </div>
      <div class="hud-panel hud-top-right">
        <div>腾空评分 <b data-hud="score">0</b></div>
        <div>滞空 <b data-hud="air">0.0 s</b></div>
        <div>种子 <b data-hud="seed">-</b></div>
        <div class="hud-label" style="margin-top:8px">换刃 EDGE</div>
        <div class="hud-meter"><div class="mid"></div><div class="fill" data-hud="edge"></div></div>
        <div class="hud-label">重心 WEIGHT</div>
        <div class="hud-meter"><div class="mid"></div><div class="fill" data-hud="weight"></div></div>
        <div data-hud="best" style="opacity:0.85"></div>
        <div data-hud="legacy" class="hud-legacy" hidden></div>
      </div>
      <div class="hud-panel hud-toast" data-hud="toast"></div>
      <div class="hud-jump" data-hud="jump"></div>
      <div class="hud-panel hud-hint">
        <span class="hud-hint-desktop">
          <kbd>A</kbd>/<kbd>D</kbd> 换刃 · <kbd>W</kbd>/<kbd>S</kbd> 重心 · <kbd>C</kbd> 刹车 ·
          <kbd>Space</kbd> 跳跃 · <kbd>Shift</kbd> 加速 · <kbd>P</kbd> 暂停 · <kbd>R</kbd> 重开
        </span>
        <span class="hud-hint-touch">左摇杆换刃/重心 · 右下刹车/跳跃</span>
      </div>
      <div class="hud-overlay" data-hud="overlay" hidden>
        <div class="hud-panel hud-dialog" data-hud="dialog"></div>
      </div>
    `;

    this.speedEl = requireElement(root, '[data-hud="speed"]');
    this.distanceEl = requireElement(root, '[data-hud="distance"]');
    this.dropEl = requireElement(root, '[data-hud="drop"]');
    this.timeEl = requireElement(root, '[data-hud="time"]');
    this.scoreEl = requireElement(root, '[data-hud="score"]');
    this.airEl = requireElement(root, '[data-hud="air"]');
    this.edgeFill = requireElement(root, '[data-hud="edge"]');
    this.weightFill = requireElement(root, '[data-hud="weight"]');
    this.bankEl = requireElement(root, '[data-hud="best"]');
    this.legacyEl = requireElement(root, '[data-hud="legacy"]');
    this.seedEl = requireElement(root, '[data-hud="seed"]');
    this.toastEl = requireElement(root, '[data-hud="toast"]');
    this.jumpEl = requireElement(root, '[data-hud="jump"]');
    this.overlayEl = requireElement(root, '[data-hud="overlay"]');
    this.dialogEl = requireElement(root, '[data-hud="dialog"]');
  }

  flash(text: string): void {
    this.flashText = text;
    this.flashUntil = performance.now() + 2200;
  }

  private setMeter(el: HTMLElement, value: number): void {
    const clamped = Math.max(-1, Math.min(1, value));
    const width = Math.abs(clamped) * 50;
    el.style.width = `${width}%`;
    el.style.left = clamped >= 0 ? "50%" : `${50 - width}%`;
  }

  private updateToast(state: SkiState): void {
    let text = "";
    if (performance.now() < this.flashUntil) {
      text = this.flashText;
    } else if (state.stuck) {
      text = "速度过低已持续 3 秒：按 R 回到山顶";
    }
    if (text !== this.lastToast) {
      this.lastToast = text;
      this.toastEl.textContent = text;
    }
    this.toastEl.classList.toggle("show", text !== "");
  }

  update(state: SkiState, info: HudInfo): void {
    this.speedEl.textContent = String(Math.round(horizontalSpeed(state) * 3.6));
    this.distanceEl.textContent = `${Math.max(0, state.z - START_Z).toFixed(0)} m`;
    this.dropEl.textContent = `${Math.max(0, state.y < 0 ? -state.y : 0).toFixed(0)} m`;
    this.timeEl.textContent = formatTime(state.time);
    this.scoreEl.textContent = String(state.jumpScore);
    this.airEl.textContent = `${state.airTime.toFixed(1)} s`;
    this.seedEl.textContent = String(info.seed);
    this.setMeter(this.edgeFill, state.edge);
    this.setMeter(this.weightFill, state.weight);

    const bestTime = info.save.bestTime === null ? "--:--.-" : formatTime(info.save.bestTime);
    const bestText = `规则 v${RULESET_VERSION} · 最佳 ${bestTime} · ${info.save.bestScore} 分`;
    if (this.bankEl.textContent !== bestText) this.bankEl.textContent = bestText;

    const legacy = info.legacy ?? null;
    const legacyVisible = legacy !== null;
    if (legacyVisible) {
      const legacyTime = legacy.bestTime === null ? "--:--.-" : formatTime(legacy.bestTime);
      const legacyText = `历史 v1 成绩不可比：${legacyTime} · ${legacy.bestScore} 分`;
      if (this.legacyEl.textContent !== legacyText) this.legacyEl.textContent = legacyText;
    }
    if (this.legacyEl.hidden === legacyVisible) this.legacyEl.hidden = !legacyVisible;

    const jumpVisible = !state.grounded && state.airTime > 0.12;
    const jumpText = jumpVisible
      ? `${state.jumpGuard === "ramp" ? "跳台腾空" : "腾空"} ${state.airTime.toFixed(1)} s`
      : "";
    if (jumpText !== this.lastJumpText) {
      this.lastJumpText = jumpText;
      this.jumpEl.textContent = jumpText;
    }
    if (jumpVisible !== this.jumpVisible) {
      this.jumpVisible = jumpVisible;
      this.jumpEl.classList.toggle("show", jumpVisible);
    }

    this.updateToast(state);
  }

  setPaused(): void {
    this.overlayEl.hidden = false;
    this.dialogEl.innerHTML = `
      <h2>已暂停</h2>
      <div class="stat">按 <b>P</b> 或 <b>Esc</b> 继续滑行</div>
      <div class="stat">按 <b>R</b> 重新开始本局</div>
      <div class="small">A/D 换刃 · W/S 重心 · C 刹车 · Space Ollie</div>
    `;
  }

  hideOverlay(): void {
    this.overlayEl.hidden = true;
  }

  showFinish(state: SkiState, newBestTime: boolean, newBestScore: boolean): void {
    this.overlayEl.hidden = false;
    const distance = Math.max(0, state.z - START_Z).toFixed(0);
    const notes: string[] = [];
    if (newBestTime) notes.push("新最快用时");
    if (newBestScore) notes.push("新最高腾空分");
    const noteText = notes.length > 0 ? ` · ${notes.join(" / ")}` : "";
    this.dialogEl.innerHTML = `
      <h2>抵达终点</h2>
      <div class="stat">用时 <b>${formatTime(state.time)}</b></div>
      <div class="stat">腾空评分 <b>${state.jumpScore}</b> · 最佳滞空 <b>${state.bestAirTime.toFixed(2)} s</b></div>
      <div class="stat">滑行距离 <b>${distance} m</b> · 越界重置 <b>${state.resets}</b> 次</div>
      <div class="stat">${noteText ? `<b>${noteText.replace(/^ · /, "")}</b>` : "继续挑战更快与更高分"}</div>
      <div class="small">按 <b>R</b> 再来一局</div>
    `;
  }
}
