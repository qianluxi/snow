import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const testDir = path.join(root, "tests");
const files = readdirSync(testDir)
  .filter((file) => file.endsWith(".test.ts"))
  .sort();
const counts = {};
let total = 0;
for (const file of files) {
  const source = readFileSync(path.join(testDir, file), "utf8");
  const count = (source.match(/^\s*test\s*\(/gm) || []).length;
  counts[file] = count;
  total += count;
}
console.log(`test declarations: ${total}`);
for (const [file, count] of Object.entries(counts)) console.log(`  ${file}: ${count}`);

if (process.argv.includes("--check")) {
  const readme = readFileSync(path.join(root, "README.md"), "utf8");
  const plan = readFileSync(path.join(root, "docs", "graphics-improvement-plan.md"), "utf8");
  const missing = [];
  if (!readme.includes(`当前共 ${total} 项`)) missing.push(`README.md 缺少「当前共 ${total} 项」`);
  if (!plan.includes(`**${total} 项**`)) missing.push(`docs/graphics-improvement-plan.md 缺少「**${total} 项**」`);
  if (missing.length > 0) {
    console.error(`docs:check FAIL: ${missing.join("; ")}`);
    process.exit(1);
  }
  console.log(`docs:check PASS: README 与 graphics-improvement-plan 测试统计均为 ${total} 项`);
}
