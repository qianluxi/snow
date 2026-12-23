import { writeBuildMeta } from "./lib/cdp.mjs";

const meta = writeBuildMeta();
console.log(
  `[build-meta] commit=${meta.gitCommit ?? "unknown"} sourceHash=${meta.sourceHash.slice(0, 12)} assetHash=${String(meta.assetHash ?? "").slice(0, 12)}`,
);
