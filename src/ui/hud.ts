import { FINISH_Z, MAX_SPEED, RULESET_VERSION, START_Z } from "../config.ts";
import { horizontalSpeed, type SkiState } from "../sim/ski.ts";
import type { LegacySaveV1, SaveData } from "../persistence.ts";

export interface HudInfo {
  seed: number;
  save: SaveData;
  legacy?: LegacySaveV1 | null;
  /** 赛道跳台/旗门位置（可选）：用于在赛道进度条上标记跳台提示。 */
  ramps?: readonly { z: number }[];
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  const secs = Math.floor(rest);
  const tenths = Math.floor((rest - secs) * 10);
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

export interface MeterVisual {
  /** 相对半条仪表的填充宽度（0–50，%）。 */
  width: number;
  /** 填充条左边缘（%），正值从中心向右、负值从中心向左。 */
  left: number;
  sign: "pos" | "neg";
  /** 仪表右侧的数值读数（-100..100）。 */
  label: string;
}

/** 纯函数：换刃/重心动态仪表映射（输入夹取到 [-1,1]，非有限值按 0 处理）。 */
export function meterVisual(value: number): MeterVisual {
  const clamped = Math.max(-1, Math.min(1, Number.isFinite(value) ? value : 0));
  const width = Math.abs(clamped) * 50;
  return {
    width,
    left: clamped >= 0 ? 50 : 50 - width,
    sign: clamped >= 0 ? "pos" : "neg",
    label: String(Math.round(clamped * 100)),
  };
}

/** 速度仪表满量程（km/h，由物理限速 MAX_SPEED 换算）。 */
export const HUD_MAX_SPEED_KMH = MAX_SPEED * 3.6;

/** 纯函数：速度仪表填充百分比（0–100，非有限/负值按 0，超量程夹取到 100）。 */
export function speedGaugePercent(speedKmh: number, maxKmh = HUD_MAX_SPEED_KMH): number {
  const max = Number.isFinite(maxKmh) && maxKmh > 0 ? maxKmh : HUD_MAX_SPEED_KMH;
  const speed = Number.isFinite(speedKmh) ? speedKmh : 0;
  return Math.max(0, Math.min(100, (speed / max) * 100));
}

/** 高速状态阈值：填充达到 80% 时速度仪表切暖色警示渐变（参考竞速滑雪 HUD 高速提示）。 */
export const SPEED_GAUGE_HOT_PERCENT = 80;

/** 纯函数：速度仪表是否处于高速警示区（达到阈值百分比）。 */
export function speedGaugeHot(speedKmh: number, maxKmh = HUD_MAX_SPEED_KMH): boolean {
  return speedGaugePercent(speedKmh, maxKmh) >= SPEED_GAUGE_HOT_PERCENT;
}

/** 纯函数：赛道进度百分比（0–100，起点 0、终点 100，越界/非有限夹取）。 */
export function courseProgressPercent(z: number): number {
  const span = FINISH_Z - START_Z;
  if (!(span > 0)) return 0;
  const value = Number.isFinite(z) ? z : START_Z;
  return Math.max(0, Math.min(100, ((value - START_Z) / span) * 100));
}

/** 纯函数：跳台/旗门在赛道进度条上的百分比刻度（非法/缺失输入过滤，保持输入顺序）。 */
export function rampProgressTicks(ramps: readonly { z: number }[] | null | undefined): number[] {
  if (!ramps || ramps.length === 0) return [];
  const ticks: number[] = [];
  for (const ramp of ramps) {
    if (!Number.isFinite(ramp.z)) continue;
    ticks.push(courseProgressPercent(ramp.z));
  }
  return ticks;
}

/** 纯函数：开局界面成绩摘要（专家意见 #7：开始界面展示最好成绩）。 */
export function formatStartSummary(info: HudInfo): string {
  const time = info.save.bestTime;
  const bestTime = time !== null && Number.isFinite(time) ? formatTime(time) : "--:--.-";
  const score = Number.isFinite(info.save.bestScore) ? Math.max(0, Math.round(info.save.bestScore)) : 0;
  return `历史最佳 ${bestTime} · 最高腾空分 ${score}`;
}

function requireElement<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`HUD element not found: ${selector}`);
  return el;
}

export class Hud {
  private readonly speedEl: HTMLElement;
  private readonly speedGaugeEl: HTMLElement;
  private readonly progressEl: HTMLElement;
  private readonly progressLabelEl: HTMLElement;
  private readonly distanceEl: HTMLElement;
  private readonly dropEl: HTMLElement;
  private readonly timeEl: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly airEl: HTMLElement;
  private readonly edgeFill: HTMLElement;
  private readonly weightFill: HTMLElement;
  private readonly edgeValueEl: HTMLElement;
  private readonly weightValueEl: HTMLElement;
  private readonly bankEl: HTMLElement;
  private readonly legacyEl: HTMLElement;
  private readonly seedEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly jumpEl: HTMLElement;
  private readonly overlayEl: HTMLElement;
  private readonly dialogEl: HTMLElement;
  private readonly startEl: HTMLElement;
  private readonly startBestEl: HTMLElement;

  private flashText = "";
  private flashUntil = 0;
  private lastToast = "";
  private lastJumpText = "";
  private jumpVisible = false;
  private lastSpeedKmh = Number.NaN;
  private lastGaugePercent = Number.NaN;
  private lastGaugeHot: boolean | null = null;
  private lastProgressPercent = Number.NaN;
  private lastProgressRounded = Number.NaN;
  private lastRampKey = "";
  private lastRampsRef: readonly { z: number }[] | null = null;
  private lastDistanceM = Number.NaN;
  private lastDropM = Number.NaN;
  private lastTimeTenths = Number.NaN;
  private lastScore = Number.NaN;
  private lastAirTenths = Number.NaN;
  private lastSeed = Number.NaN;
  private lastBestTime: number | null | undefined = undefined;
  private lastBestScore = Number.NaN;
  private lastEdgeMeter = Number.NaN;
  private lastWeightMeter = Number.NaN;

  constructor(root: HTMLElement) {
    root.innerHTML = `
      <div class="hud-panel hud-top-left">
        <div class="hud-speed">
          <div class="hud-label">速度</div>
          <span class="value" data-hud="speed">0</span><span class="unit">KM/H</span>
          <div class="hud-speed-gauge" role="meter" aria-label="速度仪表" aria-valuemin="0" aria-valuemax="${Math.round(HUD_MAX_SPEED_KMH)}" aria-valuenow="0"><span data-hud="speedGauge"></span></div>
        </div>
        <div class="hud-sub">
          <div>距离 <b data-hud="distance">0 m</b></div>
          <div>落差 <b data-hud="drop">0 m</b></div>
          <div>时间 <b data-hud="time">00:00.0</b></div>
          <div class="hud-progress-row"><span>赛道进度</span><b data-hud="progressLabel">0%</b></div>
          <div class="hud-progress" role="meter" aria-label="赛道进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span data-hud="progress"></span></div>
        </div>
      </div>
      <div class="hud-panel hud-top-right">
        <div>腾空评分 <b data-hud="score">0</b></div>
        <div>滞空 <b data-hud="air">0.0 s</b></div>
        <div>种子 <b data-hud="seed">-</b></div>
        <div class="hud-label" style="margin-top:8px">换刃 EDGE <span class="hud-meter-value" data-hud="edgeValue">0</span></div>
        <div class="hud-meter" role="meter" aria-label="换刃 EDGE" aria-valuemin="-100" aria-valuemax="100" aria-valuenow="0"><div class="mid"></div><div class="fill pos" data-hud="edge"></div></div>
        <div class="hud-label">重心 WEIGHT <span class="hud-meter-value" data-hud="weightValue">0</span></div>
        <div class="hud-meter" role="meter" aria-label="重心 WEIGHT" aria-valuemin="-100" aria-valuemax="100" aria-valuenow="0"><div class="mid"></div><div class="fill pos" data-hud="weight"></div></div>
        <div data-hud="best" style="opacity:0.85"></div>
        <div data-hud="legacy" class="hud-legacy" hidden></div>
      </div>
      <div class="hud-panel hud-toast" data-hud="toast"></div>
      <div class="hud-jump" data-hud="jump"></div>
      <div class="hud-start" data-hud="start" hidden>
        <svg class="hud-mountain-bg" viewBox="0 0 320 120" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 120 L0 82 L42 44 L76 70 L112 26 L150 64 L188 30 L232 74 L270 48 L320 88 L320 120 Z" fill="rgba(255,255,255,0.22)"/>
          <path d="M0 120 L0 98 L54 68 L96 88 L140 52 L182 84 L226 60 L272 90 L320 72 L320 120 Z" fill="rgba(255,255,255,0.3)"/>
        </svg>
        <div class="hud-start-kicker">雪岭刻滑 · 程序化 3D 滑雪学习版</div>
        <div class="hud-start-title">刻滑 · 换刃 · 腾空</div>
        <div class="hud-start-sub">A/D 换刃 · W/S 重心 · C 刹车 · Space 跳跃 · Shift 加速</div>
        <div class="hud-start-sub" data-hud="startBest"></div>
      </div>
      <div class="hud-panel hud-hint">
        <span class="hud-hint-desktop">
          <span class="hint-group"><kbd class="key-svg"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 6 L12 12 L7 18 Z"/><path d="M13 6 L18 12 L13 18 Z"/></svg></kbd><span>换刃</span></span>
          <span class="hint-group"><kbd class="key-svg"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5 L18 11 L5 11 Z"/><path d="M12 19 L18 13 L5 13 Z"/></svg></kbd><span>重心</span></span>
          <span class="hint-group"><kbd class="key-svg"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="3"/></svg></kbd><span>刹车</span></span>
          <span class="hint-group"><kbd class="key-svg"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4 L19 14 L14 14 L14 20 L10 20 L10 14 L5 14 Z"/></svg></kbd><span>跳跃</span></span>
          <span class="hint-group"><kbd class="key-svg"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16 L12 8 L20 16 L17 16 L12 11.5 L7 16 Z"/></svg></kbd><span>加速</span></span>
          <span class="hint-group"><kbd class="key-svg"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="5" width="4" height="14" rx="1"/><rect x="13" y="5" width="4" height="14" rx="1"/></svg></kbd><span>暂停</span></span>
          <span class="hint-group"><kbd class="key-svg"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5 A7 7 0 1 1 6.2 15.6 L4.4 17.4 A9.5 9.5 0 1 0 12 2.5 Z"/><path d="M12 2 L7 5.2 L12 8.4 Z"/></svg></kbd><span>重开</span></span>
        </span>
        <span class="hud-hint-touch">左摇杆换刃/重心 · 右下刹车/跳跃</span>
      </div>
      <div class="hud-overlay" data-hud="overlay" hidden>
        <svg class="hud-mountain-bg hud-overlay-bg" viewBox="0 0 320 140" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 140 L0 96 L40 58 L78 84 L118 34 L156 74 L198 40 L240 86 L278 60 L320 98 L320 140 Z" fill="rgba(255,255,255,0.16)"/>
          <path d="M0 140 L0 112 L58 82 L100 100 L146 66 L190 96 L238 72 L286 102 L320 86 L320 140 Z" fill="rgba(255,255,255,0.22)"/>
        </svg>
        <div class="hud-panel hud-dialog" data-hud="dialog"></div>
      </div>
    `;

    this.speedEl = requireElement(root, '[data-hud="speed"]');
    this.speedGaugeEl = requireElement(root, '[data-hud="speedGauge"]');
    this.progressEl = requireElement(root, '[data-hud="progress"]');
    this.progressLabelEl = requireElement(root, '[data-hud="progressLabel"]');
    this.distanceEl = requireElement(root, '[data-hud="distance"]');
    this.dropEl = requireElement(root, '[data-hud="drop"]');
    this.timeEl = requireElement(root, '[data-hud="time"]');
    this.scoreEl = requireElement(root, '[data-hud="score"]');
    this.airEl = requireElement(root, '[data-hud="air"]');
    this.edgeFill = requireElement(root, '[data-hud="edge"]');
    this.weightFill = requireElement(root, '[data-hud="weight"]');
    this.edgeValueEl = requireElement(root, '[data-hud="edgeValue"]');
    this.weightValueEl = requireElement(root, '[data-hud="weightValue"]');
    this.bankEl = requireElement(root, '[data-hud="best"]');
    this.legacyEl = requireElement(root, '[data-hud="legacy"]');
    this.seedEl = requireElement(root, '[data-hud="seed"]');
    this.toastEl = requireElement(root, '[data-hud="toast"]');
    this.jumpEl = requireElement(root, '[data-hud="jump"]');
    this.overlayEl = requireElement(root, '[data-hud="overlay"]');
    this.dialogEl = requireElement(root, '[data-hud="dialog"]');
    this.startEl = requireElement(root, '[data-hud="start"]');
    this.startBestEl = requireElement(root, '[data-hud="startBest"]');
  }

  /** 开局/重开时的非阻断雪山标题横幅（不暂停滑行、不占 HUD 面板布局），附历史最好成绩。 */
  showStart(info?: HudInfo): void {
    if (info) this.startBestEl.textContent = formatStartSummary(info);
    this.startEl.hidden = true;
    void this.startEl.offsetWidth;
    this.startEl.hidden = false;
  }

  flash(text: string): void {
    this.flashText = text;
    this.flashUntil = performance.now() + 2200;
  }

  private setMeter(el: HTMLElement, value: number, valueEl: HTMLElement): void {
    const visual = meterVisual(value);
    el.style.width = `${visual.width}%`;
    el.style.left = `${visual.left}%`;
    el.classList.toggle("pos", visual.sign === "pos");
    el.classList.toggle("neg", visual.sign === "neg");
    el.parentElement?.setAttribute("aria-valuenow", visual.label);
    if (valueEl.textContent !== visual.label) valueEl.textContent = visual.label;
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
    const speedKmh = Math.round(horizontalSpeed(state) * 3.6);
    if (speedKmh !== this.lastSpeedKmh) {
      this.lastSpeedKmh = speedKmh;
      this.speedEl.textContent = String(speedKmh);
      this.speedGaugeEl.parentElement?.setAttribute("aria-valuenow", String(speedKmh));
    }
    const gaugePercent = speedGaugePercent(speedKmh);
    if (gaugePercent !== this.lastGaugePercent) {
      this.lastGaugePercent = gaugePercent;
      this.speedGaugeEl.style.width = `${gaugePercent.toFixed(1)}%`;
    }
    const gaugeHot = gaugePercent >= SPEED_GAUGE_HOT_PERCENT;
    if (gaugeHot !== this.lastGaugeHot) {
      this.lastGaugeHot = gaugeHot;
      this.speedGaugeEl.classList.toggle("hot", gaugeHot);
    }
    const progressPercent = courseProgressPercent(state.z);
    if (progressPercent !== this.lastProgressPercent) {
      this.lastProgressPercent = progressPercent;
      this.progressEl.style.width = `${progressPercent.toFixed(1)}%`;
      this.progressEl.parentElement?.setAttribute("aria-valuenow", String(Math.round(progressPercent)));
    }
    const progressRounded = Math.round(progressPercent);
    if (progressRounded !== this.lastProgressRounded) {
      this.lastProgressRounded = progressRounded;
      this.progressLabelEl.textContent = `${progressRounded}%`;
    }
    // 跳台/旗门刻度只在赛道配置变化时重建：主循环传入同一 world.ramps 引用，
    // 先按引用短路，避免每帧 map/join 生成临时数组与字符串；ramps 变空时清除旧刻度。
    const ramps = info.ramps ?? null;
    if (ramps !== this.lastRampsRef) {
      this.lastRampsRef = ramps;
      const rampKey = ramps ? ramps.map((ramp) => Math.round(ramp.z)).join(",") : "";
      if (rampKey !== this.lastRampKey) {
        this.lastRampKey = rampKey;
        const track = this.progressEl.parentElement;
        if (track) {
          track.querySelectorAll(".hud-progress-tick").forEach((tick) => tick.remove());
          for (const left of rampProgressTicks(ramps)) {
            const tick = document.createElement("i");
            tick.className = "hud-progress-tick";
            tick.style.left = `${left.toFixed(1)}%`;
            track.appendChild(tick);
          }
        }
      }
    }
    const distanceM = Math.max(0, Math.round(state.z - START_Z));
    if (distanceM !== this.lastDistanceM) {
      this.lastDistanceM = distanceM;
      this.distanceEl.textContent = `${distanceM} m`;
    }
    const dropM = Math.max(0, Math.round(state.y < 0 ? -state.y : 0));
    if (dropM !== this.lastDropM) {
      this.lastDropM = dropM;
      this.dropEl.textContent = `${dropM} m`;
    }
    const timeTenths = Math.floor((Number.isFinite(state.time) ? Math.max(0, state.time) : 0) * 10);
    if (timeTenths !== this.lastTimeTenths) {
      this.lastTimeTenths = timeTenths;
      this.timeEl.textContent = formatTime(timeTenths / 10);
    }
    if (state.jumpScore !== this.lastScore) {
      this.lastScore = state.jumpScore;
      this.scoreEl.textContent = String(state.jumpScore);
    }
    const airTenths = Math.round((Number.isFinite(state.airTime) ? Math.max(0, state.airTime) : 0) * 10);
    if (airTenths !== this.lastAirTenths) {
      this.lastAirTenths = airTenths;
      this.airEl.textContent = `${(airTenths / 10).toFixed(1)} s`;
    }
    if (info.seed !== this.lastSeed) {
      this.lastSeed = info.seed;
      this.seedEl.textContent = String(info.seed);
    }
    if (state.edge !== this.lastEdgeMeter) {
      this.lastEdgeMeter = state.edge;
      this.setMeter(this.edgeFill, state.edge, this.edgeValueEl);
    }
    if (state.weight !== this.lastWeightMeter) {
      this.lastWeightMeter = state.weight;
      this.setMeter(this.weightFill, state.weight, this.weightValueEl);
    }

    if (!Object.is(info.save.bestTime, this.lastBestTime) || info.save.bestScore !== this.lastBestScore) {
      this.lastBestTime = info.save.bestTime;
      this.lastBestScore = info.save.bestScore;
      const bestTime = info.save.bestTime === null ? "--:--.-" : formatTime(info.save.bestTime);
      const bestText = `规则 v${RULESET_VERSION} · 最佳 ${bestTime} · ${info.save.bestScore} 分`;
      this.bankEl.textContent = bestText;
    }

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
      <div class="hud-result-grid">
        <div class="hud-result-card"><span class="hud-result-label">用时</span><b>${formatTime(state.time)}</b></div>
        <div class="hud-result-card"><span class="hud-result-label">腾空评分</span><b>${state.jumpScore}</b></div>
        <div class="hud-result-card"><span class="hud-result-label">最佳滞空</span><b>${state.bestAirTime.toFixed(2)} s</b></div>
      </div>
      <div class="stat">滑行距离 <b>${distance} m</b> · 越界重置 <b>${state.resets}</b> 次</div>
      <div class="stat">${noteText ? `<b>${noteText.replace(/^ · /, "")}</b>` : "继续挑战更快与更高分"}</div>
      <div class="small">按 <b>R</b> 再来一局</div>
    `;
  }
}
