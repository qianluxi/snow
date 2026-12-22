import { existsSync } from "node:fs";
import { BrowserSession, ensureBuild, findBrowser, sleep, viteBin, waitFor } from "./lib/cdp.mjs";

const flags = new Set(process.argv.slice(2));
const skipBuild = flags.has("--no-build");
const seed = Number(process.env.SMOKE_SEED || 20261219);
const log = (...parts) => console.log("[smoke:high]", ...parts);

// 短冒烟 N 帧采样：以 15 个 rAF 采样断言渲染帧推进落在 10–20 帧区间，随后另做 3–5 s 短滑行移动覆盖。
const FRAME_SAMPLE_TARGET = 15;
const FRAMES_MIN = 10;
const FRAMES_MAX = 20;
const Z_DELTA_THRESHOLD = 8;

async function main() {
  if (!existsSync(viteBin)) throw new Error("未找到 node_modules/vite，先执行 npm install");
  if (!findBrowser()) throw new Error("未找到系统 Edge/Chrome；可设置 SMOKE_BROWSER 指向浏览器");
  if (!skipBuild) await ensureBuild(log);

  const session = new BrowserSession({ log });
  try {
    await session.start();
    // high 仅显式 ?quality=high 进入；?test=1 禁用自动暂停并提供遥测。
    const cdp = await session.open(`${session.baseUrl}?quality=high&seed=${seed}&test=1`);
    await waitFor(cdp, `!!document.querySelector('[data-hud="time"]')`, 30000, "HUD 渲染");
    await waitFor(
      cdp,
      `typeof window.__snowTest === "function" && typeof window.__snowTest.bench === "function"`,
      15000,
      "high 遥测钩子",
    );

    const initial = await cdp.eval(`(() => {
      const test = window.__snowTest();
      return { test, captureType: typeof window.__snowCapture };
    })()`);
    if (!initial.test) throw new Error("test=1 未挂载 window.__snowTest");
    if (initial.test.quality !== "high") {
      throw new Error(`high 短冒烟应显式 quality=high，实际 quality=${initial.test.quality}`);
    }
    if (initial.captureType !== "undefined") {
      throw new Error(`test=1 不应挂载 __snowCapture，实际 typeof=${initial.captureType}`);
    }
    if (!(initial.test.render && initial.test.render.calls > 0)) {
      throw new Error(`high 首帧无渲染调用: ${JSON.stringify(initial.test.render)}`);
    }
    if (!Number.isFinite(initial.test.frames) || !Number.isFinite(initial.test.z)) {
      throw new Error(`high 遥测字段异常: ${JSON.stringify(initial.test)}`);
    }

    // N=10–20 帧：以 15 个 rAF 采样读取渲染帧计数增量。
    const frameProbe = await cdp.eval(`new Promise((resolve) => {
      const start = window.__snowTest();
      let count = 0;
      const target = ${FRAME_SAMPLE_TARGET};
      const tick = () => {
        count++;
        if (count >= target) {
          const end = window.__snowTest();
          resolve({ rafFrames: target, framesDelta: end.frames - start.frames, telemetry: end });
        } else {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    })`);
    if (!(frameProbe.framesDelta >= FRAMES_MIN && frameProbe.framesDelta <= FRAMES_MAX)) {
      throw new Error(
        `high 短冒烟 N 帧采样应在 ${FRAMES_MIN}–${FRAMES_MAX} 帧，实际 framesDelta=${frameProbe.framesDelta} (raf=${frameProbe.rafFrames})`,
      );
    }

    // N2：?test=1 下短滑行 3–5 s，覆盖玩家移动后的状态。
    const startZ = frameProbe.telemetry.z;
    const started = Date.now();
    let last = frameProbe.telemetry;
    let moved = null;
    while (Date.now() - started < 15000) {
      last = await cdp.eval(`window.__snowTest()`);
      const elapsed = Date.now() - started;
      const zDelta = last.z - startZ;
      if (elapsed >= 3000 && zDelta > Z_DELTA_THRESHOLD) {
        moved = { telemetry: last, elapsed, zDelta };
        break;
      }
      await sleep(100);
    }
    if (!moved) {
      throw new Error(
        `high 短滑行未在 15s 内满足 3s/位移>${Z_DELTA_THRESHOLD}m: ` +
          `start=${JSON.stringify(frameProbe.telemetry)} last=${JSON.stringify(last)}`,
      );
    }

    if (session.pageErrors.length > 0) {
      throw new Error(`high 短冒烟页面控制台/异常错误:\n${session.pageErrors.join("\n")}`);
    }
    log(
      `PASS seed=${seed} quality=high N帧采样 framesΔ=${frameProbe.framesDelta}/${frameProbe.rafFrames} ` +
        `elapsed=${(moved.elapsed / 1000).toFixed(1)}s Δz=${moved.zDelta.toFixed(1)}m speed=${moved.telemetry.speed.toFixed(1)} ` +
        `calls=${moved.telemetry.render.calls} tris=${moved.telemetry.render.triangles} ` +
        `points=${moved.telemetry.render.points} pageErrors=0`,
    );
  } finally {
    await session.close();
  }
}

// 软件渲染（swiftshader）下 high 档帧耗时更高，可用 SMOKE_WATCHDOG_MS 调整总超时。
const watchdogMs = Number(process.env.SMOKE_WATCHDOG_MS || 300000);
const watchdog = setTimeout(() => {
  console.error(`[smoke:high] FAIL: 总超时（${Math.round(watchdogMs / 1000)}s）`);
  process.exit(1);
}, watchdogMs);

main()
  .then(() => {
    clearTimeout(watchdog);
    process.exit(0);
  })
  .catch((error) => {
    clearTimeout(watchdog);
    console.error("[smoke:high] FAIL:", error?.stack || error);
    process.exit(1);
  });
