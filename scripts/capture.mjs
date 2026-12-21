import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BrowserSession, ensureBuild, parseOption, requireQualityArg, root, sleep, waitFor } from "./lib/cdp.mjs";

const argv = process.argv.slice(2);
const log = (...parts) => console.log("[capture]", ...parts);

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
  const skipBuild = argv.includes("--no-build");
  if (!Number.isFinite(seed) || !Number.isFinite(width) || !Number.isFinite(height) || width < 16 || height < 16) {
    throw new Error(`capture: 参数无效 seed=${seed} width=${width} height=${height}`);
  }
  if (!skipBuild) await ensureBuild(log);

  const session = new BrowserSession({ log, windowSize: `${Math.round(width)},${Math.round(height)}` });
  try {
    await session.start();
    const url = `${session.baseUrl}?capture=1&quality=${quality}&seed=${seed}&test=1`;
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

    const outDir = path.join(root, "baselines", quality);
    mkdirSync(outDir, { recursive: true });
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
      log(`${quality}/${file} ${result.width}x${result.height} z=${result.pose.z} grounded=${result.pose.grounded}`);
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
      log(`${quality}/${replay.file} ${replayResult.width}x${replayResult.height} deterministic carving replay t=${replay.duration}s`);
    }

    const telemetry = await cdp.eval(`typeof window.__snowTest === "function" ? window.__snowTest() : null`);
    const meta = {
      quality,
      seed,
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
    log(`PASS quality=${quality} shots=${shots.length} dir=baselines/${quality} pageErrors=0`);
  } finally {
    await session.close();
  }
}

const watchdog = setTimeout(() => {
  console.error("[capture] FAIL: 总超时（180s）");
  process.exit(1);
}, 180000);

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
