import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  BrowserSession,
  ensureBuild,
  gitRevision,
  parseOption,
  readBuildMeta,
  requireQualityArg,
  root,
  sleep,
  waitFor,
} from "./lib/cdp.mjs";
import { benchOutputRelativePath } from "./lib/perf.mjs";

const argv = process.argv.slice(2);
const log = (...parts) => console.log("[bench]", ...parts);

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

async function main() {
  const quality = requireQualityArg(argv, "bench");
  const seed = Number(parseOption(argv, "seed") ?? process.env.BENCH_SEED ?? 20261219);
  const rafFrames = Math.max(10, Math.min(600, Number(parseOption(argv, "raf-frames") ?? 45)));
  const benchFrames = Math.max(4, Math.min(120, Number(parseOption(argv, "frames") ?? 16)));
  const width = Number(parseOption(argv, "width") ?? 1280);
  const height = Number(parseOption(argv, "height") ?? 800);
  const useGpu = argv.includes("--gpu");
  const outOption = parseOption(argv, "out");
  const skipBuild = argv.includes("--no-build");
  if (
    !Number.isFinite(seed) ||
    !Number.isFinite(rafFrames) ||
    !Number.isFinite(benchFrames) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 16 ||
    height < 16
  ) {
    throw new Error(
      `bench: 参数无效 seed=${seed} rafFrames=${rafFrames} benchFrames=${benchFrames} width=${width} height=${height}`,
    );
  }
  if (!skipBuild) await ensureBuild(log);
  const buildMeta = readBuildMeta();
  const revision = buildMeta
    ? {
        gitCommit: buildMeta.gitCommit ?? null,
        gitBranch: buildMeta.gitBranch ?? null,
        gitDirty: buildMeta.gitDirty ?? null,
      }
    : gitRevision();

  log(`渲染模式=${useGpu ? "真实 GPU（不加 swiftshader 参数）" : "swiftshader 软件"} 视口=${Math.round(width)}x${Math.round(height)}`);
  const session = new BrowserSession({
    log,
    windowSize: `${Math.round(width)},${Math.round(height)}`,
    software: !useGpu,
  });
  try {
    await session.start();
    const url = `${session.baseUrl}?quality=${quality}&seed=${seed}&test=1`;
    const cdp = await session.open(url);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: Math.round(width),
      height: Math.round(height),
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitFor(cdp, `!!document.querySelector('[data-hud="time"]')`, 20000, "HUD 渲染");
    await waitFor(
      cdp,
      `typeof window.__snowTest === "function" && typeof window.__snowTest.bench === "function"`,
      30000,
      "bench 遥测钩子",
    );
    await waitFor(cdp, `window.__snowTest().frames >= 5`, 20000, "渲染帧启动");
    await sleep(300);

    log(`采集 rAF 帧间隔 ${rafFrames} 帧...`);
    const rafSamples = await cdp.eval(`new Promise((resolve) => {
      const samples = [];
      let last = performance.now();
      let count = 0;
      const total = ${Math.round(rafFrames)};
      const tick = (now) => {
        if (count > 0) samples.push(now - last);
        last = now;
        count++;
        if (count >= total + 1) resolve(samples);
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })`);
    const sortedRaf = [...rafSamples].sort((a, b) => a - b);
    const raf = {
      frames: rafSamples.length,
      p50: percentile(sortedRaf, 50),
      p95: percentile(sortedRaf, 95),
      p99: percentile(sortedRaf, 99),
      min: sortedRaf[0] ?? 0,
      max: sortedRaf[sortedRaf.length - 1] ?? 0,
    };

    log(`采集同步 render + gl.finish ${benchFrames} 帧...`);
    const telemetry = await cdp.eval(`window.__snowTest()`);
    const bench = await cdp.eval(`window.__snowTest.bench(${Math.round(benchFrames)})`);
    const software = /swiftshader|llvmpipe|software/i.test(telemetry.rendererInfo ?? "");
    const notes = [];
    if (bench.gpuTimerMs !== null) {
      notes.push("GPU 计时使用 EXT_disjoint_timer_query_webgl2（毫秒）。");
    } else if (bench.timerQuery) {
      notes.push(
        "EXT_disjoint_timer_query_webgl2 已创建查询但未在轮询窗口内返回有效结果（或 GPU_DISJOINT），回退 gl.finish()；" +
          (software
            ? "swiftshader 下 gl.finish() 用于逼近 GPU 完成时间。"
            : "真机 gl.finish() 仅保证提交/同步结束，不等价 GPU 帧耗时，以 rAF p95 + renderer.info 为准。"),
      );
    } else if (software) {
      notes.push("无 timer query：软件渲染器下 gl.finish() 计入 GPU 完成时间，finishMs 近似端到端帧耗时。");
    } else {
      notes.push(
        "无 timer query：真机 gl.finish() 只保证提交/同步结束，不等价 GPU 帧耗时；以 rAF p95 + renderer.info 为准。",
      );
    }
    notes.push("finishMs 为同步 render + gl.finish 的墙钟时间；rAF p95 受浏览器合成与 vsync 影响。");

    const outputRel = benchOutputRelativePath(quality, { width, height, gpu: useGpu, out: outOption });
    const outFile = path.isAbsolute(outputRel) ? outputRel : path.join(root, outputRel);
    const outLabel = path.relative(root, outFile).split(path.sep).join("/");
    const output = {
      quality,
      seed,
      width: Math.round(width),
      height: Math.round(height),
      requestedGpu: useGpu,
      ...revision,
      sourceHash: buildMeta?.sourceHash ?? null,
      buildMeta: buildMeta ?? null,
      capturedAt: new Date().toISOString(),
      software,
      rendererInfo: telemetry.rendererInfo ?? null,
      gpuTimerAvailable: telemetry.gpuTimer === true,
      raf,
      finishMs: bench.finishMs,
      timerQuery: bench.timerQuery === true,
      gpuTimerMs: bench.gpuTimerMs,
      render: telemetry.render,
      notes,
      outputPath: outLabel,
    };
    mkdirSync(path.dirname(outFile), { recursive: true });
    writeFileSync(outFile, `${JSON.stringify(output, null, 2)}\n`);

    if (session.pageErrors.length > 0) {
      throw new Error(`bench: 页面控制台/异常错误:\n${session.pageErrors.join("\n")}`);
    }
    log(
      `quality=${quality} commit=${output.gitCommit ?? "unknown"}${output.gitDirty ? " (dirty)" : ""} software=${software} ` +
        `rAF p50=${raf.p50.toFixed(1)}ms p95=${raf.p95.toFixed(1)}ms ` +
        `| finish p50=${bench.finishMs.p50.toFixed(1)}ms p95=${bench.finishMs.p95.toFixed(1)}ms ` +
        `| gpuTimerMs=${bench.gpuTimerMs === null ? "n/a" : bench.gpuTimerMs.toFixed(2)} ` +
        `| calls=${telemetry.render.calls} tris=${telemetry.render.triangles} points=${telemetry.render.points}`,
    );
    log(`PASS -> ${outLabel} pageErrors=0`);
  } finally {
    await session.close();
  }
}

const timeoutValue = Number(process.env.BENCH_TIMEOUT_MS ?? 180000);
const timeoutMs = Number.isFinite(timeoutValue) && timeoutValue > 0 ? timeoutValue : 180000;
const watchdog = setTimeout(() => {
  console.error(`[bench] FAIL: 总超时（${timeoutMs}ms）`);
  process.exit(1);
}, timeoutMs);

main()
  .then(() => {
    clearTimeout(watchdog);
    process.exit(0);
  })
  .catch((error) => {
    clearTimeout(watchdog);
    console.error("[bench] FAIL:", error?.stack || error);
    process.exit(1);
  });
