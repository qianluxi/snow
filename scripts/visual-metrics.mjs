import { analyzeFile } from "./lib/metrics.mjs";

const argv = process.argv.slice(2);
const files = argv.filter((arg) => !arg.startsWith("--"));
const assertFinish = argv.includes("--assert-finish");
if (files.length === 0) {
  console.log("usage: node scripts/visual-metrics.mjs [--assert-finish] <png...>");
  process.exit(1);
}
// 终点验收机位：z350 检查森林包围（行覆盖 >0），z760/z830 检查完整终点美术指标阈值。
const FINISH_CHECKS = [
  {
    key: "z350-surround",
    pattern: /(^|[\\/])z350[-_]/,
    checks: (metrics) => [["forestRowCoverage>0", metrics.forestRowCoverage > 0]],
  },
  {
    key: "z760-finish",
    pattern: /(^|[\\/])z760[-_]/,
    checks: (metrics) => [
      ["emptyUpper>=85%", metrics.emptyUpper >= 0.85],
      ["mountainEdge>=0.5", metrics.mountainEdge >= 0.5],
      ["forestGreen>0", metrics.forestGreen > 0],
      ["forestRowCoverage>30%", metrics.forestRowCoverage > 0.3],
    ],
  },
  {
    key: "z830-finish",
    pattern: /(^|[\\/])z830[-_]/,
    checks: (metrics) => [
      ["emptyUpper>=85%", metrics.emptyUpper >= 0.85],
      ["mountainEdge>=0.5", metrics.mountainEdge >= 0.5],
      ["forestGreen>0", metrics.forestGreen > 0],
      ["forestRowCoverage>30%", metrics.forestRowCoverage > 0.3],
    ],
  },
];
let failures = 0;
const seenFinish = new Set();
for (const file of files) {
  const metrics = analyzeFile(file);
  console.log(
    `${file} ` +
      `emptyUpper=${(metrics.emptyUpper * 100).toFixed(2)}% ` +
      `mountainEdge=${metrics.mountainEdge.toFixed(3)} ` +
      `snowStd=${metrics.snowStd.toFixed(2)} ` +
      `forestGreen=${(metrics.forestGreen * 100).toFixed(3)}% ` +
      `forestRowCoverage=${(metrics.forestRowCoverage * 100).toFixed(1)}%`,
  );
  if (!assertFinish) continue;
  const spec = FINISH_CHECKS.find((entry) => entry.pattern.test(file));
  if (!spec) continue;
  seenFinish.add(spec.key);
  const failedChecks = spec
    .checks(metrics)
    .filter(([, pass]) => !pass)
    .map(([name]) => name);
  if (failedChecks.length > 0) {
    failures += 1;
    console.error(`FAIL ${spec.key}: ${file} -> ${failedChecks.join(", ")}`);
  } else {
    console.log(`PASS ${spec.key}: ${file}`);
  }
}
if (assertFinish) {
  const missing = FINISH_CHECKS.filter((entry) => !seenFinish.has(entry.key)).map((entry) => entry.key);
  if (missing.length > 0) {
    console.error(`FAIL --assert-finish: 缺少验收机位截图：${missing.join(", ")}`);
    process.exit(1);
  }
  if (failures > 0) process.exit(1);
}
