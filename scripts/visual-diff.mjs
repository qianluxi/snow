import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gitRevision, parseOption, readBuildMeta, requireQualityArg, root, verifyBuildMeta } from "./lib/cdp.mjs";
import { REGION_DEFS, comparePngImages, comparePngRegions, decodePng, evaluateImageComparison } from "./lib/png.mjs";

const argv = process.argv.slice(2);
const log = (...parts) => console.log("[visual-diff]", ...parts);

// 1x1 RGBA PNG：解码器自检用。
const SELF_TEST_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function selfTest() {
  const image = decodePng(Buffer.from(SELF_TEST_PNG, "base64"));
  if (image.width !== 1 || image.height !== 1 || image.channels !== 4) {
    throw new Error(`自检失败：解码结果 ${image.width}x${image.height} channels=${image.channels}`);
  }
  const diff = comparePngImages(image, image);
  if (diff.meanAbsDiff !== 0 || diff.changedRatio !== 0) throw new Error("自检失败：同图差异应为 0");
  if (Math.abs(diff.ssim - 1) > 1e-9) throw new Error(`自检失败：同图 SSIM 应为 1，实际 ${diff.ssim}`);
  const regions = comparePngRegions(image, image);
  for (const name of Object.keys(REGION_DEFS)) {
    const region = regions[name];
    if (!region || region.meanAbsDiff !== 0 || Math.abs(region.ssim - 1) > 1e-9) {
      throw new Error(`自检失败：区域 ${name} 同图指标异常`);
    }
  }
  log("self-test PASS: PNG 解码、区域差异与 SSIM 比较正常");
}

function readNumberOption(name, fallback) {
  const raw = parseOption(argv, name);
  if (raw === null || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`visual-diff: --${name}=${raw} 不是有效数字`);
  return value;
}

function runCaptureToTemp(quality, variant, baselineMeta) {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "snow-visual-"));
  const args = [
    path.join(root, "scripts", "capture.mjs"),
    `--quality=${quality}`,
    `--out=${tmpDir}`,
  ];
  const time = baselineMeta?.time ?? variant?.split("-").find((part) => ["day", "dawn", "dusk"].includes(part)) ?? "day";
  const weather =
    baselineMeta?.weather ?? variant?.split("-").find((part) => ["clear", "flurries", "storm"].includes(part)) ?? "clear";
  const width = baselineMeta?.width ?? 1280;
  const height = baselineMeta?.height ?? 800;
  const seed = baselineMeta?.seed ?? 20261219;
  args.push(`--time=${time}`, `--weather=${weather}`, `--width=${width}`, `--height=${height}`, `--seed=${seed}`);
  if (argv.includes("--force-postfx")) args.push("--force-postfx");
  log(`捕获当前构建 -> ${tmpDir} (time=${time} weather=${weather} ${width}x${height} seed=${seed})`);
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" });
  if (result.status !== 0) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw new Error(`visual-diff: capture 失败（exit ${result.status ?? "unknown"}）`);
  }
  const captureMetaPath = path.join(tmpDir, "capture.json");
  const captureMeta = existsSync(captureMetaPath) ? JSON.parse(readFileSync(captureMetaPath, "utf8")) : null;
  if (captureMeta) {
    const passes = Array.isArray(captureMeta.postfxPasses) ? captureMeta.postfxPasses : [];
    log(`capture 元数据：sourceHash=${String(captureMeta.sourceHash ?? "").slice(0, 12)} postfx=[${passes.join(",")}]`);
  }
  return { tmpDir, captureMeta };
}

function listCompareFiles(baselineDir, baselineMeta) {
  if (Array.isArray(baselineMeta?.shots)) {
    return baselineMeta.shots.map((shot) => shot.file).filter((file) => typeof file === "string" && file.endsWith(".png"));
  }
  return readdirSync(baselineDir)
    .filter((file) => file.endsWith(".png"))
    .sort();
}

function snapshotGolden(quality, variant, baselineDir) {
  if (!existsSync(baselineDir)) throw new Error(`visual-diff: 无法保存黄金基线，基线目录不存在 ${baselineDir}`);
  const goldenDir = path.join(root, "baselines", "golden", quality, variant);
  if (existsSync(goldenDir) && !argv.includes("--force-golden")) {
    throw new Error(`visual-diff: 黄金基线已存在 ${goldenDir}（保留历史对照；如确需覆盖加 --force-golden）`);
  }
  mkdirSync(path.dirname(goldenDir), { recursive: true });
  cpSync(baselineDir, goldenDir, { recursive: true, force: true });
  log(`黄金基线已保存 -> ${path.relative(root, goldenDir).split(path.sep).join("/")}`);
}

function main() {
  if (argv.includes("--self-test")) {
    selfTest();
    return;
  }
  const quality = requireQualityArg(argv, "visual-diff");
  const variant = (parseOption(argv, "variant") ?? "").trim();
  const maxMean = readNumberOption("max-mean", 6);
  const maxChanged = readNumberOption("max-changed", 0.2);
  const pixelThreshold = readNumberOption("pixel-threshold", 24);
  const maxRegionMean = readNumberOption("max-region-mean", 8);
  const maxRegionChanged = readNumberOption("max-region-changed", 0.35);
  const minSsim = readNumberOption("min-ssim", 0.9);
  const baselineDir = path.resolve(
    parseOption(argv, "baseline-dir") ?? path.join(root, "baselines", quality, variant),
  );
  const baselineMetaPath = path.join(baselineDir, "capture.json");
  const baselineMeta = existsSync(baselineMetaPath) ? JSON.parse(readFileSync(baselineMetaPath, "utf8")) : null;
  if (argv.includes("--save-golden")) snapshotGolden(quality, variant, baselineDir);

  let actualDir = parseOption(argv, "actual-dir");
  let tmpDir = null;
  let captureInfo = null;
  if (!actualDir) {
    if (!argv.includes("--capture")) {
      throw new Error(
        "visual-diff: 请传 --actual-dir=<dir> 或 --capture（先重新捕获再与基线比较），或加 --self-test",
      );
    }
    const captured = runCaptureToTemp(quality, variant, baselineMeta);
    tmpDir = captured.tmpDir;
    captureInfo = captured.captureMeta
      ? {
          gitCommit: captured.captureMeta.gitCommit ?? null,
          gitDirty: captured.captureMeta.gitDirty ?? null,
          sourceHash: captured.captureMeta.sourceHash ?? null,
          time: captured.captureMeta.time ?? null,
          weather: captured.captureMeta.weather ?? null,
          width: captured.captureMeta.width ?? null,
          height: captured.captureMeta.height ?? null,
          forcePostfx: captured.captureMeta.forcePostfx === true,
          postfxPasses: Array.isArray(captured.captureMeta.postfxPasses) ? captured.captureMeta.postfxPasses : [],
          gtaoBackdropMasked: captured.captureMeta.gtaoBackdropMasked === true,
        }
      : null;
    const buildCheck = verifyBuildMeta();
    if (!buildCheck.ok) throw new Error(`visual-diff: ${buildCheck.reason}`);
    log(`构建校验 PASS：sourceHash=${buildCheck.meta.sourceHash.slice(0, 12)} commit=${buildCheck.meta.gitCommit ?? "unknown"}`);
    actualDir = tmpDir;
  }
  actualDir = path.resolve(actualDir);
  if (argv.includes("--strict-build")) {
    const buildCheck = verifyBuildMeta();
    if (!buildCheck.ok) throw new Error(`visual-diff: ${buildCheck.reason}`);
    log(
      `严格构建校验 PASS：sourceHash=${buildCheck.meta.sourceHash.slice(0, 12)} ` +
        `assetHash=${String(buildCheck.meta.assetHash ?? "").slice(0, 12)} commit=${buildCheck.meta.gitCommit ?? "unknown"}`,
    );
  }

  try {
    if (!existsSync(baselineDir)) throw new Error(`visual-diff: 基线目录不存在 ${baselineDir}`);
    if (!existsSync(actualDir)) throw new Error(`visual-diff: 实际截图目录不存在 ${actualDir}`);
    const files = listCompareFiles(baselineDir, baselineMeta);
    if (files.length === 0) throw new Error(`visual-diff: 基线目录没有可比较的 PNG：${baselineDir}`);

    const results = [];
    let failed = 0;
    for (const file of files) {
      const baselineFile = path.join(baselineDir, file);
      const actualFile = path.join(actualDir, file);
      if (!existsSync(baselineFile)) throw new Error(`visual-diff: 缺少基线文件 ${baselineFile}`);
      if (!existsSync(actualFile)) {
        failed += 1;
        results.push({ file, pass: false, error: "缺少实际截图" });
        log(`FAIL ${file} 缺少实际截图 ${actualFile}`);
        continue;
      }
      const baselineImage = decodePng(readFileSync(baselineFile));
      const actualImage = decodePng(readFileSync(actualFile));
      if (baselineImage.width !== actualImage.width || baselineImage.height !== actualImage.height) {
        failed += 1;
        const error = `尺寸不一致 ${baselineImage.width}x${baselineImage.height} vs ${actualImage.width}x${actualImage.height}`;
        results.push({ file, pass: false, error });
        log(`FAIL ${file} ${error}`);
        continue;
      }
      const evaluation = evaluateImageComparison(baselineImage, actualImage, {
        maxMean,
        maxChanged,
        pixelThreshold,
        maxRegionMean,
        maxRegionChanged,
        minSsim,
      });
      const pass = evaluation.pass;
      if (!pass) failed += 1;
      const worstRegion = Object.entries(evaluation.regions)
        .filter(([, metrics]) => metrics.pixels > 0)
        .sort((a, b) => b[1].meanAbsDiff - a[1].meanAbsDiff)[0];
      results.push({
        file,
        pass,
        width: actualImage.width,
        height: actualImage.height,
        ...evaluation,
      });
      log(
        `${pass ? "PASS" : "FAIL"} ${file} meanAbs=${evaluation.meanAbsDiff.toFixed(2)}/255 ` +
          `changed=${(evaluation.changedRatio * 100).toFixed(2)}% maxDiff=${evaluation.maxDiff} ssim=${evaluation.ssim.toFixed(4)} ` +
          `worstRegion=${worstRegion ? `${worstRegion[0]}:${worstRegion[1].meanAbsDiff.toFixed(2)}` : "none"}` +
          (evaluation.failedRegions.length ? ` regionFail=${evaluation.failedRegions.join(",")}` : ""),
      );
    }

    let goldenReport = null;
    if (argv.includes("--compare-golden")) {
      const goldenDir = path.join(root, "baselines", "golden", quality, variant);
      if (!existsSync(goldenDir)) {
        throw new Error(`visual-diff: 黄金基线目录不存在 ${goldenDir}（先用 --save-golden 保存历史基线）`);
      }
      const goldenFiles = [];
      for (const file of files) {
        const goldenFile = path.join(goldenDir, file);
        const actualFile = path.join(actualDir, file);
        if (!existsSync(goldenFile) || !existsSync(actualFile)) {
          log(`GOLDEN SKIP ${file} 缺少黄金/实际截图`);
          continue;
        }
        const goldenImage = decodePng(readFileSync(goldenFile));
        const actualImage = decodePng(readFileSync(actualFile));
        if (goldenImage.width !== actualImage.width || goldenImage.height !== actualImage.height) {
          goldenFiles.push({ file, error: "尺寸不一致" });
          log(`GOLDEN SKIP ${file} 尺寸不一致`);
          continue;
        }
        const goldenEval = evaluateImageComparison(goldenImage, actualImage, {
          maxMean: Number.POSITIVE_INFINITY,
          maxChanged: 1,
          pixelThreshold,
          maxRegionMean: Number.POSITIVE_INFINITY,
          maxRegionChanged: 1,
          minSsim: 0,
        });
        goldenFiles.push({
          file,
          width: actualImage.width,
          height: actualImage.height,
          meanAbsDiff: goldenEval.meanAbsDiff,
          changedRatio: goldenEval.changedRatio,
          maxDiff: goldenEval.maxDiff,
          ssim: goldenEval.ssim,
          regions: goldenEval.regions,
        });
        log(
          `GOLDEN ${file} meanAbs=${goldenEval.meanAbsDiff.toFixed(2)}/255 ` +
            `changed=${(goldenEval.changedRatio * 100).toFixed(2)}% ssim=${goldenEval.ssim.toFixed(4)}`,
        );
      }
      goldenReport = {
        dir: path.relative(root, goldenDir).split(path.sep).join("/"),
        files: goldenFiles,
      };
    }

    const report = {
      quality,
      variant: variant || null,
      forcePostfx: argv.includes("--force-postfx"),
      ...gitRevision(),
      baselineDir: path.relative(root, baselineDir).split(path.sep).join("/"),
      comparedAt: new Date().toISOString(),
      thresholds: {
        maxMeanAbsDiff: maxMean,
        maxChangedRatio: maxChanged,
        pixelThreshold,
        maxRegionMeanAbsDiff: maxRegionMean,
        maxRegionChangedRatio: maxRegionChanged,
        minSsim,
      },
      buildMeta: readBuildMeta(),
      ...(captureInfo ? { captureInfo } : {}),
      passed: failed === 0,
      files: results,
      ...(goldenReport ? { golden: goldenReport } : {}),
    };
    const reportOption = parseOption(argv, "report");
    if (reportOption) {
      const reportPath = path.resolve(reportOption);
      writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
      log(`报告写入 ${reportPath}`);
    }
    if (failed > 0) {
      throw new Error(
        `visual-diff: ${failed}/${files.length} 张超出阈值（mean≤${maxMean}/255，changed≤${(maxChanged * 100).toFixed(0)}%，` +
          `区域 mean≤${maxRegionMean}/255，区域 changed≤${(maxRegionChanged * 100).toFixed(0)}%，SSIM≥${minSsim}，单像素阈值 ${pixelThreshold}）`,
      );
    }
    log(
      `PASS ${files.length} 张截图均在阈值内（mean≤${maxMean}/255，changed≤${(maxChanged * 100).toFixed(0)}%，` +
        `区域 mean≤${maxRegionMean}/255，区域 changed≤${(maxRegionChanged * 100).toFixed(0)}%，SSIM≥${minSsim}，单像素阈值 ${pixelThreshold}）`,
    );
  } finally {
    if (tmpDir) {
      try {
        rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      } catch {
        // 临时目录清理失败不影响判定结果。
      }
    }
  }
}

try {
  main();
  process.exit(0);
} catch (error) {
  console.error("[visual-diff] FAIL:", error?.message || error);
  process.exit(1);
}
