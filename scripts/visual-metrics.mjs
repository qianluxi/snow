import { analyzeFile } from "./lib/metrics.mjs";

const argv = process.argv.slice(2);
const files = argv.filter((arg) => !arg.startsWith("--"));
const assertFinish = argv.includes("--assert-finish");
if (files.length === 0) {
  console.log("usage: node scripts/visual-metrics.mjs [--assert-finish] <png...>");
  process.exit(1);
}
let failures = 0;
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
  if (assertFinish && /(^|[\\/])z(760|830)/.test(file)) {
    const checks = [
      ["emptyUpper>=85%", metrics.emptyUpper >= 0.85],
      ["mountainEdge>=0.5", metrics.mountainEdge >= 0.5],
      ["forestGreen>0", metrics.forestGreen > 0],
      ["forestRowCoverage>30%", metrics.forestRowCoverage > 0.3],
    ];
    const failedChecks = checks.filter(([, pass]) => !pass).map(([name]) => name);
    if (failedChecks.length > 0) {
      failures += 1;
      console.error(`FAIL finish metrics: ${file} -> ${failedChecks.join(", ")}`);
    } else {
      console.log(`PASS finish metrics: ${file}`);
    }
  }
}
if (assertFinish && failures > 0) process.exit(1);
