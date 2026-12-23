import test from "node:test";
import assert from "node:assert/strict";

test("bench 输出路径：默认写基线，非默认分辨率/真机 GPU 写变体子目录，支持 --out 覆盖（第 4 轮）", async () => {
  const perf = (await import(new URL("../scripts/lib/perf.mjs", import.meta.url).href)) as {
    benchVariantName: (options?: { width?: number; height?: number; gpu?: boolean }) => string;
    benchOutputRelativePath: (
      quality: string,
      options?: { width?: number; height?: number; gpu?: boolean; out?: string | null },
    ) => string;
  };
  assert.equal(perf.benchVariantName(), "");
  assert.equal(perf.benchVariantName({ width: 1280, height: 800, gpu: false }), "");
  assert.equal(perf.benchVariantName({ width: 1920, height: 1080, gpu: false }), "1920x1080");
  assert.equal(perf.benchVariantName({ width: 1280, height: 800, gpu: true }), "gpu");
  assert.equal(perf.benchVariantName({ width: 2560, height: 1440, gpu: true }), "gpu-2560x1440");
  assert.equal(
    perf.benchOutputRelativePath("med", { width: 1280, height: 800, gpu: false }),
    "baselines/med/bench.json",
  );
  assert.equal(
    perf.benchOutputRelativePath("low", { width: 720, height: 1280, gpu: false }),
    "baselines/low/720x1280/bench.json",
  );
  assert.equal(
    perf.benchOutputRelativePath("high", { width: 2560, height: 1440, gpu: false }),
    "baselines/high/2560x1440/bench.json",
  );
  assert.equal(
    perf.benchOutputRelativePath("med", { width: 1280, height: 800, gpu: true }),
    "baselines/med/gpu/bench.json",
  );
  assert.equal(
    perf.benchOutputRelativePath("med", { width: 1920, height: 1080, gpu: true }),
    "baselines/med/gpu-1920x1080/bench.json",
  );
  assert.equal(
    perf.benchOutputRelativePath("med", { out: "custom/path/bench.json" }),
    "custom/path/bench.json",
  );
  assert.equal(perf.benchOutputRelativePath("med", { out: "  " }), "baselines/med/bench.json");
});
