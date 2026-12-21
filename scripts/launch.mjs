import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOST = "127.0.0.1";
const PORT = 5173;
const PROBE_TIMEOUT_MS = 3000;
const DIST_INDEX = path.join(ROOT, "dist", "index.html");
const VITE_BIN = path.join(ROOT, "node_modules", "vite", "bin", "vite.js");
const DEV_MARKER = "/@vite/client";

function fail(message) {
  console.error(`[启动失败] ${message}`);
  process.exit(1);
}

function checkNodeVersion() {
  const current = process.versions.node;
  const [major, minor] = current.split(".").map(Number);
  const supported =
    (major === 20 && minor >= 19) ||
    (major === 22 && minor >= 12) ||
    major >= 23;
  if (!supported) {
    fail(`需要 Node.js 20.19+ 或 22.12+，当前为 ${current}。请升级 Node.js 后重试。`);
  }
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function errorLabel(err) {
  for (const code of [err?.cause?.code, err?.code]) {
    if (typeof code === "string") return code;
  }
  return err?.cause?.name || err?.name || "UNKNOWN";
}

function isErrnoRefused(err) {
  return err?.cause?.code === "ECONNREFUSED" || err?.code === "ECONNREFUSED";
}

function isDevResponse(res, buffer) {
  if (!res.ok) return false;
  const contentType = res.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("text/html")) return false;
  return buffer.toString("utf8").includes(DEV_MARKER);
}

function isDistHashMatch(buffer) {
  if (!existsSync(DIST_INDEX)) return false;
  return sha256(buffer) === sha256(readFileSync(DIST_INDEX));
}

function collectSourceFiles() {
  const files = ["index.html", "vite.config.ts", "package.json"].map((name) =>
    path.join(ROOT, name),
  );
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(fullPath);
      else if (entry.isFile()) files.push(fullPath);
    }
  };
  walk(path.join(ROOT, "src"));
  return files.filter((file) => existsSync(file));
}

function isDistStale() {
  const distMtime = statSync(DIST_INDEX).mtimeMs;
  return collectSourceFiles().some((file) => statSync(file).mtimeMs > distMtime);
}

function warnIfDistStale() {
  if (isDistStale()) {
    console.warn(
      "[提示] 检测到源码（src/、index.html、vite.config.ts、package.json）比 dist/index.html 更新，dist 可能过时。建议先运行 build.cmd（本次仍继续启动）。",
    );
  }
}

function openBrowser(url) {
  let command = "explorer.exe";
  let args = [url];
  if (process.platform === "darwin") {
    command = "open";
  } else if (process.platform !== "win32") {
    command = "xdg-open";
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    try {
      const child = spawn(command, args, { detached: true, stdio: "ignore" });
      child.once("error", (err) => {
        console.warn(
          `[提示] 无法自动打开浏览器（${err?.code || err?.message || "未知错误"}），请手动访问 ${url}`,
        );
        done();
      });
      child.once("spawn", () => {
        child.unref();
        done();
      });
    } catch (err) {
      console.warn(
        `[提示] 无法自动打开浏览器（${err?.message || err}），请手动访问 ${url}`,
      );
      done();
    }
  });
}

async function probePort() {
  const url = `http://${HOST}:${PORT}/`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    const buffer = Buffer.from(await res.arrayBuffer());
    return { res, buffer };
  } catch (err) {
    if (isErrnoRefused(err)) return null;
    const code = errorLabel(err);
    fail(
      `端口 ${PORT} 已被占用或对端无响应（code: ${code}）。` +
        `请检查占用进程：netstat -ano | findstr :${PORT}`,
    );
  }
}

function launchPreview() {
  if (!existsSync(DIST_INDEX)) {
    fail("缺少 dist/index.html。请先运行 build.cmd（首次请先 npm install）。");
  }
  if (!existsSync(VITE_BIN)) {
    fail("依赖缺失：未找到 node_modules/vite/bin/vite.js。请先运行 npm install。");
  }
  warnIfDistStale();

  const child = spawn(
    process.execPath,
    [
      VITE_BIN,
      "preview",
      "--host",
      HOST,
      "--port",
      String(PORT),
      "--strictPort",
      "--open",
    ],
    { cwd: ROOT, stdio: "inherit" },
  );

  child.on("error", (err) => {
    fail(`启动 vite preview 失败：${err.message}`);
  });

  child.on("close", (code, signal) => {
    if (
      signal === "SIGINT" ||
      code === 0 ||
      code === 0xc000013a ||
      code === -1073741510 ||
      (code === null && !signal)
    ) {
      process.exit(0);
    }
    console.error(
      `[启动失败] vite preview 异常退出（code: ${code}, signal: ${signal ?? "none"}）。`,
    );
    process.exit(code === null ? 1 : code);
  });
}

async function main() {
  checkNodeVersion();

  const probe = await probePort();
  if (probe) {
    const { res, buffer } = probe;
    if (isDevResponse(res, buffer)) {
      console.log(
        `[启动] 检测到 ${HOST}:${PORT} 上已有 dev 服务，直接复用（当前由 dev 服务提供源码并热更新，无需检查 dist）。`,
      );
      await openBrowser(`http://${HOST}:${PORT}/`);
      process.exit(0);
    }
    if (isDistHashMatch(buffer)) {
      console.log(`[启动] 检测到 ${HOST}:${PORT} 上已有 preview 服务，直接复用。`);
      warnIfDistStale();
      await openBrowser(`http://${HOST}:${PORT}/`);
      process.exit(0);
    }
    fail(
      `端口 ${PORT} 已被其他程序占用（响应内容既不是 dev 页面，也不匹配当前 dist/index.html）。` +
        `请检查占用进程：netstat -ano | findstr :${PORT}`,
    );
  }

  console.log(`[启动] 端口 ${PORT} 空闲，准备启动 vite preview ...`);
  launchPreview();
}

main().catch((err) => {
  fail(`未预期的错误：${err?.stack || err?.message || String(err)}`);
});
