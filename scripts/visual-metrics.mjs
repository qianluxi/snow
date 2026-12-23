import { analyzeFile } from "./lib/metrics.mjs";

const files = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
if (files.length === 0) {
  console.log("usage: node scripts/visual-metrics.mjs <png...>");
  process.exit(1);
}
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
}
