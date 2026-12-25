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

const argv = process.argv.slice(2);
const log = (...parts) => console.log("[capture]", ...parts);
const TIME_OPTIONS = ["day", "dawn", "dusk"];
const WEATHER_OPTIONS = ["clear", "flurries", "storm"];

const POSES = [
  { name: "z020-start", z: 20, x: 0, heading: 0, edge: 0, weight: 0, grounded: true, speed: 8 },
  { name: "z140-ridge", z: 140, x: 34, heading: 0.1, edge: -0.45, weight: 0.25, grounded: true, speed: 14 },
  { name: "z350-carve", z: 350, x: -4, heading: -0.28, edge: 0.65, weight: 0.4, grounded: true, speed: 18 },
  { name: "z760-air", z: 760, x: 2, heading: 0.18, edge: -0.4, weight: -0.2, grounded: false, speed: 24 },
  { name: "z830-horizon", z: 830, x: 0, heading: 0, edge: 0, weight: 0, grounded: true, speed: 6 },
];

async function main() {
  const quality = requireQualityArg(argv, "capture");
  const seed = Number(parseOption(argv, "seed") ?? process.env.CAPTURE_SEED ?? 20261219);
  const width = Number(parseOption(argv, "width") ?? 1280);
  const height = Number(parseOption(argv, "height") ?? 800);
  const rawTime = parseOption(argv, "time");
  const rawWeather = parseOption(argv, "weather");
  const time = rawTime === null || rawTime.trim() === "" ? "day" : rawTime.trim().toLowerCase();
  const weather = rawWeather === null || rawWeather.trim() === "" ? "clear" : rawWeather.trim().toLowerCase();
  const outOption = parseOption(argv, "out");
  const skipBuild = argv.includes("--no-build");
  const forcePostfx = argv.includes("--force-postfx");
  if (!TIME_OPTIONS.includes(time)) {
    throw new Error(`capture: 无效 --time=${rawTime}，可选 ${TIME_OPTIONS.join("|")}`);
  }
  if (!WEATHER_OPTIONS.includes(weather)) {
    throw new Error(`capture: 无效 --weather=${rawWeather}，可选 ${WEATHER_OPTIONS.join("|")}`);
  }
  if (!Number.isFinite(seed) || !Number.isFinite(width) || !Number.isFinite(height) || width < 16 || height < 16) {
    throw new Error(`capture: 参数无效 seed=${seed} width=${width} height=${height}`);
  }
  // 变体自动落盘子目录（如 baselines/med/dusk、baselines/med/storm、baselines/med/960x600），
  // 默认 day/clear/1280×800 仍写 baselines/<quality>/；--out 可显式覆盖（支持绝对路径）。
  const autoParts = [];
  if (time !== "day") autoParts.push(time);
  if (weather !== "clear") autoParts.push(weather);
  if (Math.round(width) !== 1280 || Math.round(height) !== 800) autoParts.push(`${Math.round(width)}x${Math.round(height)}`);
  const outSub = outOption !== null && outOption.trim() !== "" ? outOption.trim() : autoParts.join("-");
  if (!skipBuild) await ensureBuild(log);
  // 在写任何基线文件前记录实际构建元数据（Git SHA + 源码 SHA-256），让 capture.json 可追溯运行产物。
  const buildMeta = readBuildMeta();
  const revision = buildMeta
    ? {
        gitCommit: buildMeta.gitCommit ?? null,
        gitBranch: buildMeta.gitBranch ?? null,
        gitDirty: buildMeta.gitDirty ?? null,
      }
    : gitRevision();

  const session = new BrowserSession({ log, windowSize: `${Math.round(width)},${Math.round(height)}` });
  try {
    await session.start();
    const url =
      `${session.baseUrl}?capture=1&quality=${quality}&seed=${seed}&test=1&time=${time}&weather=${weather}` +
      (forcePostfx ? "&forcePostfx=1" : "");
    const cdp = await session.open(url);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: Math.round(width),
      height: Math.round(height),
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(150);
    await waitFor(cdp, `!!document.querySelector('[data-hud="time"]')`, 20000, "HUD 渲染");
    await waitFor(cdp, `typeof window.__snowCapture === "function"`, 30000, "__snowCapture 挂载");

    const outDir = path.isAbsolute(outSub) ? outSub : path.join(root, "baselines", quality, outSub);
    mkdirSync(outDir, { recursive: true });
    const outLabel = path.relative(root, outDir).split(path.sep).join("/");
    const shots = [];
    for (const pose of POSES) {
      const result = await cdp.eval(`window.__snowCapture(${JSON.stringify(pose)})`);
      if (!result || typeof result.png !== "string" || !result.png.startsWith("data:image/png;base64,")) {
        throw new Error(`capture: ${pose.name} 未返回 PNG dataURL`);
      }
      if (result.quality !== quality) {
        throw new Error(`capture: ${pose.name} 画质档不符，期望 ${quality}，实际 ${result.quality}`);
      }
      if (!(result.width > 0 && result.height > 0) || result.width !== Math.round(width) || result.height !== Math.round(height)) {
        throw new Error(`capture: ${pose.name} 尺寸异常 ${result.width}x${result.height}（期望 ${width}x${height}，DPR=1）`);
      }
      const base64 = result.png.slice("data:image/png;base64,".length);
      const file = `${pose.name}.png`;
      writeFileSync(path.join(outDir, file), Buffer.from(base64, "base64"));
      shots.push({ name: pose.name, file, width: result.width, height: result.height, pose: result.pose });
      log(`${outLabel}/${file} ${result.width}x${result.height} z=${result.pose.z} grounded=${result.pose.grounded}`);
    }

    const replayShots = [
      { name: "replay-carve-mid", file: "replay-carve-mid.png", duration: 2.5 },
      { name: "replay-carve", file: "replay-carve.png", duration: 5 },
    ];
    for (const replay of replayShots) {
      const replayResult = await cdp.eval(
        `typeof window.__snowCaptureReplay === "function" ? window.__snowCaptureReplay(${JSON.stringify({
          duration: replay.duration,
          width: Math.round(width),
          height: Math.round(height),
        })}) : null`,
      );
      if (!replayResult || typeof replayResult.png !== "string" || !replayResult.png.startsWith("data:image/png;base64,")) {
        throw new Error(`capture: ${replay.name} 未返回 PNG dataURL`);
      }
      const replayBase64 = replayResult.png.slice("data:image/png;base64,".length);
      writeFileSync(path.join(outDir, replay.file), Buffer.from(replayBase64, "base64"));
      shots.push({
        name: replay.name,
        file: replay.file,
        width: replayResult.width,
        height: replayResult.height,
        pose: replayResult.pose,
        replay: true,
        duration: replay.duration,
      });
      log(`${outLabel}/${replay.file} ${replayResult.width}x${replayResult.height} deterministic carving replay t=${replay.duration}s`);
    }

    const telemetry = await cdp.eval(`typeof window.__snowTest === "function" ? window.__snowTest() : null`);
    const postfxPasses = Array.isArray(telemetry?.postfxPasses) ? telemetry.postfxPasses : [];
    if (
      forcePostfx &&
      quality === "high" &&
      (!postfxPasses.includes("gtao") || !postfxPasses.includes("bloom") || telemetry?.gtaoBackdropMasked !== true)
    ) {
      throw new Error(
        `capture: --force-postfx 未真正覆盖 GTAO+Bloom/天空远山排除路径（passes=${postfxPasses.join(",")} masked=${telemetry?.gtaoBackdropMasked}）`,
      );
    }
    const meta = {
      quality,
      seed,
      time,
      weather,
      width: Math.round(width),
      height: Math.round(height),
      ...revision,
      forcePostfx,
      postfxPasses,
      gtaoBackdropMasked: telemetry?.gtaoBackdropMasked === true,
      sourceHash: buildMeta?.sourceHash ?? null,
      buildMeta: buildMeta ?? null,
      generatedAt: new Date().toISOString(),
      rendererInfo: telemetry?.rendererInfo ?? null,
      captureHook: "__snowCapture",
      source: "gl.readPixels (sync render, DPR=1, vertical flip)",
      shots,
    };
    writeFileSync(path.join(outDir, "capture.json"), `${JSON.stringify(meta, null, 2)}\n`);

    if (session.pageErrors.length > 0) {
      throw new Error(`capture: 页面控制台/异常错误:\n${session.pageErrors.join("\n")}`);
    }
    log(
      `PASS quality=${quality} time=${time} weather=${weather} commit=${meta.gitCommit ?? "unknown"}${meta.gitDirty ? " (dirty)" : ""} ` +
        `shots=${shots.length} dir=${outLabel} pageErrors=0`,
    );
  } finally {
    await session.close();
  }
}

const timeoutMs = Number(process.env.CAPTURE_TIMEOUT_MS ?? 180000);
const watchdog = setTimeout(() => {
  console.error(`[capture] FAIL: 总超时（${timeoutMs}ms）`);
  process.exit(1);
}, timeoutMs);

main()
  .then(() => {
    clearTimeout(watchdog);
    process.exit(0);
  })
  .catch((error) => {
    clearTimeout(watchdog);
    console.error("[capture] FAIL:", error?.stack || error);
    process.exit(1);
  });
