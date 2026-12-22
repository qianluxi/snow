import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { BrowserSession, ensureBuild, findBrowser, root, sleep, viteBin, waitFor } from "./lib/cdp.mjs";

const flags = new Set(process.argv.slice(2));
const strict = flags.has("--strict");
const skipBuild = flags.has("--no-build");
const seed = Number(process.env.SMOKE_SEED || 20261219);
const finishTimeoutMs = Number(process.env.SMOKE_TIMEOUT_MS || 120000);
const log = (...parts) => console.log("[smoke]", ...parts);

// --high 委托给 high 短冒烟（显式 ?quality=high）。
if (flags.has("--high")) {
  const passthrough = process.argv.slice(2).filter((arg) => arg !== "--high");
  const result = spawnSync(process.execPath, [path.join(root, "scripts", "smoke-high.mjs"), ...passthrough], {
    cwd: root,
    stdio: "inherit",
  });
  process.exit(result.status ?? 1);
}

function readConfigConstant(name) {
  const source = readFileSync(path.join(root, "src", "config.ts"), "utf8");
  const match = new RegExp(`export\\s+const\\s+${name}\\s*=\\s*([^;\\n]+);`).exec(source);
  if (!match) throw new Error(`无法从 src/config.ts 读取 ${name}`);
  return match[1].trim();
}

function parseTime(text) {
  const match = /^(\d+):(\d+)\.(\d)$/.exec(String(text).trim());
  if (!match) return NaN;
  return Number(match[1]) * 60 + Number(match[2]) + Number(match[3]) / 10;
}

function formatTime(seconds) {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  const secs = Math.floor(rest);
  const tenths = Math.floor((rest - secs) * 10);
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

const HUD_EXPR = `(() => {
  const text = (selector) => document.querySelector(selector)?.textContent ?? "";
  const legacyEl = document.querySelector('[data-hud="legacy"]');
  return {
    time: text('[data-hud="time"]'),
    distance: text('[data-hud="distance"]'),
    speed: text('[data-hud="speed"]'),
    seed: text('[data-hud="seed"]'),
    best: text('[data-hud="best"]'),
    legacy: text('[data-hud="legacy"]'),
    legacyHidden: legacyEl ? legacyEl.hidden : true,
    overlayHidden: document.querySelector('[data-hud="overlay"]')?.hidden ?? true,
    dialog: text('[data-hud="dialog"]'),
    edgeWidth: document.querySelector('[data-hud="edge"]')?.style.width ?? "",
    weightWidth: document.querySelector('[data-hud="weight"]')?.style.width ?? "",
    canvas: !!document.querySelector("canvas"),
    touchOn: !!document.querySelector(".touch-controls.on"),
  };
})()`;

function parseDistance(text) {
  const value = Number.parseFloat(String(text));
  return Number.isFinite(value) ? value : NaN;
}

async function main() {
  if (!existsSync(viteBin)) {
    log("SKIP: 未找到 node_modules/vite，先执行 npm install");
    process.exitCode = strict ? 1 : 0;
    return;
  }
  if (!findBrowser()) {
    log("SKIP: 未找到系统 Edge/Chrome；可设置 SMOKE_BROWSER 指向浏览器，或安装 Chromium 后重试");
    process.exitCode = strict ? 1 : 0;
    return;
  }

  if (!skipBuild) await ensureBuild(log);

  const rulesetVersion = Number(readConfigConstant("RULESET_VERSION"));
  const trackId = JSON.parse(readConfigConstant("TRACK_ID"));
  if (!Number.isInteger(rulesetVersion) || typeof trackId !== "string") {
    throw new Error(`src/config.ts 中 RULESET_VERSION/TRACK_ID 无效: ${rulesetVersion} / ${trackId}`);
  }
  log(`规则版本 RULESET_VERSION=${rulesetVersion}, TRACK_ID=${trackId}`);

  const session = new BrowserSession({ log });
  const pageErrors = session.pageErrors;
  let cdp = null;

  try {
    await session.start();
    const baseUrl = session.baseUrl;
    // 主冒烟显式 low：不依赖 swiftshader 自动降档，保证 CI 入口确定。
    cdp = await session.open(`${baseUrl}?quality=low&seed=${seed}&test=1`);

    await waitFor(
      cdp,
      `!!document.querySelector('[data-hud="time"]') && !!document.querySelector('[data-hud="best"]')`,
      20000,
      "HUD 渲染",
    );
    const initialHooks = await cdp.eval(`(() => {
      const test = typeof window.__snowTest === "function" ? window.__snowTest() : null;
      return { test, captureType: typeof window.__snowCapture };
    })()`);
    if (!initialHooks.test) throw new Error("test=1 未挂载 window.__snowTest");
    if (initialHooks.test.quality !== "low") {
      throw new Error(`主冒烟应显式 low，实际 quality=${initialHooks.test.quality}`);
    }
    if (initialHooks.captureType !== "undefined") {
      throw new Error(`test=1 不应挂载 __snowCapture，实际 typeof=${initialHooks.captureType}`);
    }
    const hud0 = await cdp.eval(HUD_EXPR);
    if (!hud0.canvas) throw new Error("未创建 WebGL canvas");
    if (hud0.seed !== String(seed)) throw new Error(`HUD 种子不符: ${hud0.seed}`);
    if (!hud0.best.includes(`规则 v${rulesetVersion}`)) {
      throw new Error(`HUD 最佳成绩未带规则版本 v${rulesetVersion}: ${hud0.best}`);
    }
    if (!hud0.legacyHidden) throw new Error("空存档不应显示历史 v1 成绩");
    await waitFor(
      cdp,
      `document.querySelector('[data-hud="time"]')?.textContent !== "00:00.0"`,
      15000,
      "模拟开始计时",
    );

    const dispatchKey = async (type, code) => {
      await cdp.eval(`window.dispatchEvent(new KeyboardEvent(${JSON.stringify(type)}, { code: ${JSON.stringify(code)}, bubbles: true }))`);
    };

    // HUD 回归：仅验证 KeyA 驱动 edge 计量条；屏幕方向由下方 window.__snowTest 遥测验收。
    const beforeInput = await cdp.eval(HUD_EXPR);
    const timeBefore = parseTime(beforeInput.time);
    const distanceBefore = parseDistance(beforeInput.distance);
    await dispatchKey("keydown", "KeyA");
    await waitFor(
      cdp,
      `parseFloat(document.querySelector('[data-hud="edge"]')?.style.width ?? "NaN") > 0.5`,
      5000,
      "KeyA 驱动 edge 计量条",
    );
    const duringInput = await cdp.eval(HUD_EXPR);
    await dispatchKey("keyup", "KeyA");
    await waitFor(
      cdp,
      `parseFloat(document.querySelector('[data-hud="edge"]')?.style.width ?? "NaN") < 1`,
      5000,
      "KeyA 松开后 edge 计量条回中",
    );
    await sleep(150);
    const afterInput = await cdp.eval(HUD_EXPR);
    const timeAfter = parseTime(afterInput.time);
    const distanceAfter = parseDistance(afterInput.distance);
    if (!(Number.parseFloat(duringInput.edgeWidth) > 0)) {
      throw new Error(`按键 KeyA 未驱动 edge 计量条: "${duringInput.edgeWidth}"`);
    }
    if (!(timeAfter > timeBefore)) throw new Error(`时间未推进: ${beforeInput.time} -> ${afterInput.time}`);
    if (!(distanceAfter > distanceBefore)) {
      throw new Error(`距离未推进: ${beforeInput.distance} -> ${afterInput.distance}`);
    }
    log(`短程输入正常: 时间 ${beforeInput.time} -> ${afterInput.time}, 距离 ${beforeInput.distance} -> ${afterInput.distance}`);

    await dispatchKey("keydown", "KeyR");
    await dispatchKey("keyup", "KeyR");
    await sleep(250);
    const afterRestart = await cdp.eval(HUD_EXPR);
    if (!(parseTime(afterRestart.time) < timeAfter)) {
      throw new Error(`按 R 未重开计时: ${afterInput.time} -> ${afterRestart.time}`);
    }
    if (!(parseDistance(afterRestart.distance) < distanceAfter)) {
      throw new Error(`按 R 未重置距离: ${afterInput.distance} -> ${afterRestart.distance}`);
    }
    log(`按 R 重开正常: 时间 ${afterRestart.time}, 距离 ${afterRestart.distance}`);

    const readTelemetry = () =>
      cdp.eval(`typeof window.__snowTest === "function" ? window.__snowTest() : null`);
    const waitTelemetry = async (predicate, label, timeoutMs = 5000) => {
      const started = Date.now();
      let last = null;
      while (Date.now() - started < timeoutMs) {
        last = await readTelemetry();
        if (last && predicate(last)) return last;
        await sleep(80);
      }
      throw new Error(`屏幕方向遥测超时: ${label}; 最后遥测=${JSON.stringify(last)}`);
    };
    const waitEdgeZero = () =>
      waitFor(
        cdp,
        `(() => {
          const el = document.querySelector('[data-hud="edge"]');
          return !!el && parseFloat(el.style.width || "NaN") === 0;
        })()`,
        6000,
        "edge 计量条回中",
      );
    const resetRun = async () => {
      await dispatchKey("keydown", "KeyR");
      await dispatchKey("keyup", "KeyR");
      await waitTelemetry(
        (t) => Math.abs(t.heading) < 1e-6 && Math.abs(t.x) < 1e-6,
        "按 R 重置仿真与渲染遥测",
      );
      await waitEdgeZero();
    };
    const assertScreenDirection = (t, direction, label) => {
      if (!t) throw new Error(`${label}: 遥测不可用（window.__snowTest 未挂载）`);
      const rightward = direction > 0;
      const checks = rightward
        ? [
            ["x < -0.05", t.x, t.x < -0.05],
            ["heading < -0.05", t.heading, t.heading < -0.05],
            ["modelYaw < 0", t.modelYaw, t.modelYaw < 0],
            ["leanZ > 0", t.leanZ, t.leanZ > 0],
          ]
        : [
            ["x > 0.05", t.x, t.x > 0.05],
            ["heading > 0.05", t.heading, t.heading > 0.05],
            ["modelYaw > 0", t.modelYaw, t.modelYaw > 0],
            ["leanZ < 0", t.leanZ, t.leanZ < 0],
          ];
      const failed = checks.filter(([, , ok]) => !ok);
      if (failed.length > 0) {
        throw new Error(
          `${label} 屏幕方向不符: ${failed.map(([name, value]) => `${name} 实际 ${value}`).join("; ")}; 遥测=${JSON.stringify(t)}`,
        );
      }
    };
    const waitScreenDirection = async (direction, label, timeoutMs = 5000) => {
      const started = Date.now();
      const rightward = direction > 0;
      let last = null;
      let coreSnapshot = null;
      while (Date.now() - started < timeoutMs) {
        last = await readTelemetry();
        if (last) {
          const coreOk = rightward
            ? last.x < -0.05 && last.heading < -0.05 && last.modelYaw < 0
            : last.x > 0.05 && last.heading > 0.05 && last.modelYaw > 0;
          const leanOk = rightward ? last.leanZ > 0 : last.leanZ < 0;
          if (coreOk && leanOk) return last;
          if (coreOk && !coreSnapshot) coreSnapshot = last;
          if (!coreSnapshot) {
            const wrong = rightward
              ? last.x > 0.05 || last.heading > 0.05 || last.modelYaw > 0.05
              : last.x < -0.05 || last.heading < -0.05 || last.modelYaw < -0.05;
            if (wrong) {
              throw new Error(`${label} 屏幕方向反了: 遥测=${JSON.stringify(last)}`);
            }
          }
        }
        await sleep(80);
      }
      if (coreSnapshot) {
        throw new Error(`${label} 倾斜方向不符: leanZ=${coreSnapshot.leanZ}; 遥测=${JSON.stringify(coreSnapshot)}`);
      }
      throw new Error(`${label} 屏幕方向遥测超时: 最后遥测=${JSON.stringify(last)}`);
    };

    await resetRun();
    await dispatchKey("keydown", "ArrowRight");
    const rightTelemetry = await waitScreenDirection(1, "右键右转");
    assertScreenDirection(rightTelemetry, 1, "右键");
    await dispatchKey("keyup", "ArrowRight");
    await waitEdgeZero();
    await sleep(250);
    const releaseA = await readTelemetry();
    await sleep(400);
    const releaseB = await readTelemetry();
    if (!releaseA || !releaseB || Math.abs(releaseB.heading - releaseA.heading) > 1e-9) {
      throw new Error(`松键 edge 衰减后 heading 仍在变化: ${JSON.stringify(releaseA)} -> ${JSON.stringify(releaseB)}`);
    }
    log(
      `方向遥测(右键): x=${rightTelemetry.x.toFixed(3)} heading=${rightTelemetry.heading.toFixed(3)} ` +
        `modelYaw=${rightTelemetry.modelYaw.toFixed(3)} leanZ=${rightTelemetry.leanZ.toFixed(3)}; 松键后 heading 稳定`,
    );

    await resetRun();
    await dispatchKey("keydown", "ArrowLeft");
    const leftTelemetry = await waitScreenDirection(-1, "左键左转");
    assertScreenDirection(leftTelemetry, -1, "左键");
    await dispatchKey("keyup", "ArrowLeft");
    await waitEdgeZero();
    log(
      `方向遥测(左键): x=${leftTelemetry.x.toFixed(3)} heading=${leftTelemetry.heading.toFixed(3)} ` +
        `modelYaw=${leftTelemetry.modelYaw.toFixed(3)} leanZ=${leftTelemetry.leanZ.toFixed(3)}`,
    );

    await resetRun();
    log(`等待自然滑行到终点（无输入，最长 ${Math.round(finishTimeoutMs / 1000)} s）...`);
    const finishStarted = Date.now();
    let lastLog = 0;
    let hudFinish = null;
    while (Date.now() - finishStarted < finishTimeoutMs) {
      const hud = await cdp.eval(HUD_EXPR);
      if (!hud.overlayHidden && hud.dialog.includes("抵达终点")) {
        hudFinish = hud;
        break;
      }
      if (Date.now() - lastLog > 5000) {
        lastLog = Date.now();
        log(`滑行中: 距离 ${hud.distance}, 时间 ${hud.time}, 速度 ${hud.speed} km/h`);
      }
      await sleep(500);
    }
    if (!hudFinish) throw new Error(`在 ${Math.round(finishTimeoutMs / 1000)} s 内未到达终点`);
    log(`到达终点: 用时 ${hudFinish.time}`);

    const saveDump = await cdp.eval(`(() => {
      const out = {};
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        out[key] = localStorage.getItem(key);
      }
      return out;
    })()`);
    const expectedKey = `snow-learning:save:v2:seed=${seed}:track=${trackId}:tune=${rulesetVersion}`;
    if (!(expectedKey in saveDump)) {
      throw new Error(`未找到版本化存档键 ${expectedKey}; 实际键: ${Object.keys(saveDump).join(", ")}`);
    }
    const saved = JSON.parse(saveDump[expectedKey]);
    if (
      saved.version !== 2 ||
      saved.seed !== seed ||
      saved.track !== trackId ||
      saved.tuningVersion !== rulesetVersion
    ) {
      throw new Error(`存档元数据不符: ${JSON.stringify(saved)}`);
    }
    if (!(typeof saved.bestTime === "number" && saved.bestTime > 0)) {
      throw new Error(`存档 bestTime 无效: ${JSON.stringify(saved)}`);
    }
    if ("muted" in saved) throw new Error("muted 不应写入按 seed 隔离的 v2 存档");
    if (Object.keys(saveDump).some((key) => key === "snow-learning-save-v1")) {
      throw new Error("冒烟过程不应写入 v1 旧键");
    }
    log(`存档读回正常: ${expectedKey} bestTime=${saved.bestTime.toFixed(1)}s bestScore=${saved.bestScore}`);

    await cdp.send("Page.reload", { ignoreCache: true });
    await waitFor(
      cdp,
      `!!document.querySelector('[data-hud="best"]') && !document.querySelector('[data-hud="best"]').textContent.includes("--:--.-")`,
      20000,
      "重载后最佳成绩显示",
    );
    const hudReload = await cdp.eval(HUD_EXPR);
    const bestTimeText = formatTime(saved.bestTime);
    if (hudReload.seed !== String(seed)) throw new Error(`重载后种子不符: ${hudReload.seed}`);
    if (!hudReload.best.includes(bestTimeText)) {
      throw new Error(`重载后未显示当前 seed 最佳成绩 ${bestTimeText}: ${hudReload.best}`);
    }
    if (!hudReload.legacyHidden) throw new Error("重载后不应把 v1 历史成绩展示为当前最佳");
    await waitFor(
      cdp,
      `document.querySelector('[data-hud="time"]')?.textContent !== "00:00.0"`,
      15000,
      "重载后模拟开始计时",
    );
    log(`重载后种子与最佳成绩保持: ${hudReload.seed} / ${hudReload.best}`);

    const legacyRaw = JSON.stringify({
      version: 1,
      bestTime: 30,
      bestScore: 500,
      bestDistance: 800,
      muted: true,
    });
    await cdp.eval(`localStorage.setItem("snow-learning-save-v1", ${JSON.stringify(legacyRaw)})`);
    await cdp.send("Page.reload", { ignoreCache: true });
    await waitFor(
      cdp,
      `!!document.querySelector('[data-hud="legacy"]') && !document.querySelector('[data-hud="legacy"]').hidden`,
      20000,
      "v1 历史成绩提示显示",
    );
    const hudLegacy = await cdp.eval(HUD_EXPR);
    if (!hudLegacy.legacy.includes("历史 v1 成绩不可比") || !hudLegacy.legacy.includes("00:30.0")) {
      throw new Error(`v1 历史提示内容不符: ${hudLegacy.legacy}`);
    }
    if (hudLegacy.best.includes("00:30.0")) throw new Error("v1 旧成绩不得显示为当前最佳");
    if (!hudLegacy.best.includes(bestTimeText)) throw new Error(`加载 v1 后当前最佳丢失: ${hudLegacy.best}`);
    const legacyAfter = await cdp.eval(`localStorage.getItem("snow-learning-save-v1")`);
    if (legacyAfter !== legacyRaw) throw new Error("v1 旧键在页面加载/运行时被改写");
    log(`v1 旧键只读与不可比提示正常: ${hudLegacy.legacy} / 当前 ${hudLegacy.best}`);

    await cdp.send("Page.navigate", { url: `${baseUrl}?quality=low&seed=${seed}&test=1&touch=1` });
    await waitFor(cdp, `!!document.querySelector(".touch-controls.on")`, 15000, "触屏控件挂载");
    const touchInfo = await cdp.eval(`(() => {
      const stick = document.querySelector('.touch-controls [data-touch="stick"]');
      const brake = document.querySelector('.touch-controls [data-touch="brake"]');
      const jump = document.querySelector('.touch-controls [data-touch="jump"]');
      const accelerate = document.querySelector('.touch-controls [data-touch="accelerate"]');
      const style = (el) => el ? getComputedStyle(el) : null;
      return {
        stick: !!stick,
        accelerate: !!accelerate,
        brake: !!brake,
        jump: !!jump,
        stickPointerEvents: style(stick)?.pointerEvents ?? "",
        stickTouchAction: style(stick)?.touchAction ?? "",
        brakeTouchAction: style(brake)?.touchAction ?? "",
        rootPointerEvents: style(document.querySelector('.touch-controls'))?.pointerEvents ?? "",
        hudRootPointerEvents: style(document.getElementById('hud-root'))?.pointerEvents ?? "",
      };
    })()`);
    if (!touchInfo.stick || !touchInfo.accelerate || !touchInfo.brake || !touchInfo.jump) {
      throw new Error("触屏控件缺少摇杆或加速/刹车/跳跃按钮");
    }
    if (touchInfo.stickPointerEvents !== "auto" || touchInfo.brakeTouchAction !== "none" || touchInfo.stickTouchAction !== "none") {
      throw new Error(`触屏控件事件样式不符: ${JSON.stringify(touchInfo)}`);
    }
    if (touchInfo.hudRootPointerEvents !== "none") throw new Error("#hud-root 应保持 pointer-events:none");
    await waitFor(
      cdp,
      `document.querySelector('[data-hud="time"]')?.textContent !== "00:00.0"`,
      15000,
      "触屏页模拟开始计时",
    );

    await cdp.eval(`(() => {
      const stick = document.querySelector('.touch-controls [data-touch="stick"]');
      const rect = stick.getBoundingClientRect();
      const init = (pointerId, x, y) => ({
        pointerId, pointerType: "touch", isPrimary: true, bubbles: true, cancelable: true,
        clientX: rect.left + rect.width * x, clientY: rect.top + rect.height * y,
      });
      stick.dispatchEvent(new PointerEvent("pointerdown", init(11, 0.85, 0.15)));
      window.__smokeStickUp = () => stick.dispatchEvent(new PointerEvent("pointerup", init(11, 0.85, 0.15)));
    })()`);
    const touchTelemetry = await waitScreenDirection(1, "触屏摇杆右推");
    assertScreenDirection(touchTelemetry, 1, "触屏摇杆右推");
    await sleep(350);
    const touchHud = await cdp.eval(HUD_EXPR);
    if (!(Number.parseFloat(touchHud.edgeWidth) > 5)) {
      throw new Error(`触屏摇杆 X 轴未驱动 edge: "${touchHud.edgeWidth}"`);
    }
    if (!(Number.parseFloat(touchHud.weightWidth) > 5)) {
      throw new Error(`触屏摇杆 Y 轴未驱动 weight: "${touchHud.weightWidth}"`);
    }
    await cdp.eval(`window.__smokeStickUp()`);
    await waitFor(
      cdp,
      `(() => {
        const e = parseFloat(document.querySelector('[data-hud="edge"]')?.style.width ?? "NaN");
        const w = parseFloat(document.querySelector('[data-hud="weight"]')?.style.width ?? "NaN");
        return e < 1 && w < 1;
      })()`,
      5000,
      "摇杆松手后 edge/weight 回中",
    );
    const touchReleased = await cdp.eval(HUD_EXPR);
    if (!(Number.parseFloat(touchReleased.edgeWidth) < 1 && Number.parseFloat(touchReleased.weightWidth) < 1)) {
      throw new Error(`摇杆松手后未回中: edge=${touchReleased.edgeWidth} weight=${touchReleased.weightWidth}`);
    }

    const brakeInfo = await cdp.eval(`(() => {
      const brake = document.querySelector('.touch-controls [data-touch="brake"]');
      const init = { pointerId: 12, pointerType: "touch", bubbles: true, cancelable: true };
      brake.dispatchEvent(new PointerEvent("pointerdown", init));
      const down = brake.classList.contains("active");
      brake.dispatchEvent(new PointerEvent("pointerup", init));
      return { down, up: brake.classList.contains("active") };
    })()`);
    if (!brakeInfo.down || brakeInfo.up) throw new Error(`刹车按钮按下/松开状态异常: ${JSON.stringify(brakeInfo)}`);

    await cdp.eval(`(() => {
      const jump = document.querySelector('.touch-controls [data-touch="jump"]');
      const init = { pointerId: 13, pointerType: "touch", bubbles: true, cancelable: true };
      jump.dispatchEvent(new PointerEvent("pointerdown", init));
      jump.dispatchEvent(new PointerEvent("pointerup", init));
    })()`);
    await sleep(250);
    const airAfterTouchJump = await cdp.eval(`document.querySelector('[data-hud="air"]')?.textContent ?? ""`);
    if (airAfterTouchJump === "0.0 s") {
      throw new Error("触屏跳跃按钮未产生腾空");
    }
    log(
      `触屏控件正常: 摇杆同时驱动 edge/weight（${touchHud.edgeWidth}/${touchHud.weightWidth}），` +
        `右推遥测 x=${touchTelemetry.x.toFixed(3)} heading=${touchTelemetry.heading.toFixed(3)} ` +
        `modelYaw=${touchTelemetry.modelYaw.toFixed(3)} leanZ=${touchTelemetry.leanZ.toFixed(3)}，刹车与跳跃按钮生效`,
    );

    const accelPointerInfo = await cdp.eval(`(() => {
      const accel = document.querySelector('.touch-controls [data-touch="accelerate"]');
      const brake = document.querySelector('.touch-controls [data-touch="brake"]');
      const ev = (type, id) => new PointerEvent(type, {
        pointerId: id, pointerType: "touch", bubbles: true, cancelable: true,
      });
      accel.dispatchEvent(ev("pointerdown", 21));
      const down = accel.classList.contains("active");
      brake.dispatchEvent(ev("pointerdown", 22));
      brake.dispatchEvent(ev("pointerup", 22));
      const afterBrakeRelease = accel.classList.contains("active");
      accel.dispatchEvent(ev("pointerup", 21));
      const afterAccelUp = accel.classList.contains("active");
      accel.dispatchEvent(ev("pointerdown", 23));
      accel.dispatchEvent(ev("pointercancel", 23));
      const afterCancel = accel.classList.contains("active");
      accel.dispatchEvent(ev("pointerdown", 24));
      accel.dispatchEvent(ev("lostpointercapture", 24));
      const afterLostCapture = accel.classList.contains("active");
      accel.dispatchEvent(ev("pointerdown", 25));
      const downForReset = accel.classList.contains("active");
      return { down, afterBrakeRelease, afterAccelUp, afterCancel, afterLostCapture, downForReset };
    })()`);
    if (
      !accelPointerInfo.down ||
      !accelPointerInfo.afterBrakeRelease ||
      accelPointerInfo.afterAccelUp ||
      accelPointerInfo.afterCancel ||
      accelPointerInfo.afterLostCapture ||
      !accelPointerInfo.downForReset
    ) {
      throw new Error(`加速按钮多指针/释放状态异常: ${JSON.stringify(accelPointerInfo)}`);
    }

    await dispatchKey("keydown", "KeyP");
    await dispatchKey("keyup", "KeyP");
    await sleep(200);
    const pausedTouch = await cdp.eval(`({
      overlayHidden: document.querySelector('[data-hud="overlay"]')?.hidden ?? true,
      accelActive: document.querySelector('.touch-controls [data-touch="accelerate"]')?.classList.contains("active") ?? false,
    })`);
    if (pausedTouch.overlayHidden) throw new Error("按 P 未进入暂停，无法验证触屏控件 reset()");
    if (pausedTouch.accelActive) throw new Error("暂停 reset() 后加速按钮 .active 未清空");
    await dispatchKey("keydown", "KeyP");
    await dispatchKey("keyup", "KeyP");
    await sleep(200);
    const resumedHidden = await cdp.eval(`document.querySelector('[data-hud="overlay"]')?.hidden ?? false`);
    if (!resumedHidden) throw new Error("按 P 未恢复滑行");
    log("触屏加速按钮：多指针保持、pointerup/pointercancel/lostpointercapture 与 reset() 清空正常");

    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 360,
      height: 640,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(150);
    const layoutInfo = await cdp.eval(`(() => {
      const addRect = (items, name, el) => {
        if (!el) return;
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") return;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        items.push({ name, left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height });
      };
      const items = [];
      addRect(items, "stick", document.querySelector('.touch-controls [data-touch="stick"]'));
      addRect(items, "accelerate", document.querySelector('.touch-controls [data-touch="accelerate"]'));
      addRect(items, "brake", document.querySelector('.touch-controls [data-touch="brake"]'));
      addRect(items, "jump", document.querySelector('.touch-controls [data-touch="jump"]'));
      document.querySelectorAll(".hud-panel").forEach((el, index) => {
        addRect(items, "hud:" + (el.className || index), el);
      });
      const overlaps = [];
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i];
          const b = items[j];
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ox > 0.5 && oy > 0.5) overlaps.push([a.name, b.name, Math.round(ox), Math.round(oy)]);
        }
      }
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        items,
        overlaps,
      };
    })()`);
    if (layoutInfo.viewport.width !== 360 || layoutInfo.viewport.height !== 640) {
      throw new Error(`窄屏视口模拟未生效: ${JSON.stringify(layoutInfo.viewport)}`);
    }
    const requiredLayout = ["stick", "accelerate", "brake", "jump"];
    for (const name of requiredLayout) {
      const item = layoutInfo.items.find((entry) => entry.name === name);
      if (!item) throw new Error(`窄屏布局缺少触屏控件 ${name}: ${JSON.stringify(layoutInfo.items)}`);
      if (item.left < -0.5 || item.top < -0.5 || item.right > 360.5 || item.bottom > 640.5) {
        throw new Error(`窄屏控件 ${name} 超出视口: ${JSON.stringify(item)}`);
      }
      if (name !== "stick" && (item.width < 44 || item.height < 44)) {
        throw new Error(`窄屏按钮 ${name} 触摸目标过小: ${JSON.stringify(item)}`);
      }
    }
    const hudItems = layoutInfo.items.filter((entry) => entry.name.startsWith("hud:"));
    if (hudItems.length < 2) throw new Error(`窄屏可见 HUD 面板不足: ${JSON.stringify(layoutInfo.items)}`);
    if (layoutInfo.overlaps.length > 0) {
      throw new Error(`窄屏 360x640 存在重叠: ${JSON.stringify(layoutInfo.overlaps)}`);
    }
    log(`窄屏 360x640 布局无重叠: ${layoutInfo.items.map((entry) => entry.name).join(", ")}`);

    await cdp.send("Page.navigate", { url: `${baseUrl}?seed=${seed}` });
    await waitFor(cdp, `!!document.querySelector('[data-hud="time"]')`, 15000, "普通模式页面加载");
    const plainHooks = await cdp.eval(`({
      test: typeof window.__snowTest,
      capture: typeof window.__snowCapture,
    })`);
    if (plainHooks.test !== "undefined") {
      throw new Error(`普通模式不应挂载 __snowTest，实际 typeof=${plainHooks.test}`);
    }
    if (plainHooks.capture !== "undefined") {
      throw new Error(`普通模式不应挂载 __snowCapture，实际 typeof=${plainHooks.capture}`);
    }
    log("普通模式无遥测/捕获钩子: __snowTest / __snowCapture === undefined");

    if (pageErrors.length > 0) {
      throw new Error(`页面控制台/异常错误:\n${pageErrors.join("\n")}`);
    }
    log(`PASS seed=${seed} time=${hudFinish.time} bestScore=${saved.bestScore} pageErrors=0`);
  } finally {
    await session.close();
  }
}

// 软件渲染（swiftshader）下整局滑行 + 多轮页面重载耗时远超真机，可用 SMOKE_WATCHDOG_MS 调整总超时。
const watchdogMs = Number(process.env.SMOKE_WATCHDOG_MS || 300000);
const watchdog = setTimeout(() => {
  console.error(`[smoke] FAIL: 总超时（${Math.round(watchdogMs / 1000)}s）`);
  process.exit(1);
}, watchdogMs);

main()
  .then(() => {
    clearTimeout(watchdog);
    process.exit(process.exitCode ?? 0);
  })
  .catch((error) => {
    clearTimeout(watchdog);
    console.error("[smoke] FAIL:", error?.stack || error);
    process.exit(1);
  });
