import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
export const BUILD_META_PATH = path.join(root, "dist", "build-meta.json");
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 纯函数：递归汇总源码文件内容 SHA-256，用于核对 dist 是否由当前源码构建（专家意见4 四）。 */
export function sourceHash() {
  const hash = createHash("sha256");
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir).sort()) {
      const full = path.join(dir, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else files.push(full);
    }
  };
  const srcDir = path.join(root, "src");
  if (existsSync(srcDir)) walk(srcDir);
  for (const extra of ["index.html", "vite.config.ts", "package.json"]) {
    const full = path.join(root, extra);
    if (existsSync(full)) files.push(full);
  }
  for (const file of files) {
    hash.update(path.relative(root, file).split(path.sep).join("/"));
    hash.update("\0");
    hash.update(readFileSync(file));
    hash.update("\0");
  }
  return hash.digest("hex");
}

/** 纯函数：递归汇总 dist 实际产物内容 SHA-256（排除 build-meta.json 自身），用于核对资源哈希。 */
export function distAssetsHash() {
  const distDir = path.join(root, "dist");
  if (!existsSync(distDir)) return null;
  const hash = createHash("sha256");
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir).sort()) {
      const full = path.join(dir, entry);
      if (full === BUILD_META_PATH) continue;
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(distDir);
  for (const file of files) {
    hash.update(path.relative(root, file).split(path.sep).join("/"));
    hash.update("\0");
    hash.update(readFileSync(file));
    hash.update("\0");
  }
  return hash.digest("hex");
}

/** 读取 dist/build-meta.json（构建时由 ensureBuild 写入）；缺失返回 null。 */
export function readBuildMeta() {
  if (!existsSync(BUILD_META_PATH)) return null;
  try {
    return JSON.parse(readFileSync(BUILD_META_PATH, "utf8"));
  } catch {
    return null;
  }
}

/** 写入 dist/build-meta.json（Git SHA + 源码 SHA-256 + dist 资源哈希），供 capture/visual:diff 追溯实际构建来源。 */
export function writeBuildMeta() {
  const meta = {
    ...gitRevision(),
    sourceHash: sourceHash(),
    assetHash: distAssetsHash(),
    builtAt: new Date().toISOString(),
  };
  writeFileSync(BUILD_META_PATH, `${JSON.stringify(meta, null, 2)}\n`);
  return meta;
}

/** 校验 dist 构建元数据是否与当前 Git 提交、当前源码与 dist 资源哈希一致。 */
export function verifyBuildMeta() {
  const meta = readBuildMeta();
  if (!meta) return { ok: false, reason: "缺少 dist/build-meta.json，请先执行构建（visual:diff --capture 会自动构建）" };
  const revision = gitRevision();
  const currentHash = sourceHash();
  if (meta.sourceHash !== currentHash) {
    return { ok: false, reason: "dist 构建所对应的源码与当前源码不一致（构建后源码已修改），请重新构建" };
  }
  if (!meta.assetHash || meta.assetHash !== distAssetsHash()) {
    return { ok: false, reason: "dist 资源文件哈希与构建元数据不一致（构建产物被修改或缺失），请重新构建" };
  }
  if (revision.gitCommit && meta.gitCommit && meta.gitCommit !== revision.gitCommit) {
    return { ok: false, reason: `dist 构建提交 ${meta.gitCommit} 与当前提交 ${revision.gitCommit} 不一致` };
  }
  return { ok: true, meta };
}

export const QUALITY_TIERS = ["low", "med", "high"];

/** 读取当前 Git 提交信息（专家意见3 八：基准/截图报告写入源码 SHA）。 */
export function gitRevision() {
  const run = (args) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    return result.status === 0 ? result.stdout.trim() : null;
  };
  const commit = run(["rev-parse", "HEAD"]);
  const branch = run(["rev-parse", "--abbrev-ref", "HEAD"]);
  // 只检查已跟踪文件的修改（--untracked-files=no）：未跟踪的本地文档/参考目录不影响“是否脏”；
  // 仓库中预先存在的 docs/专家意见*.md 增删是使用者提供的评审材料，同样不计入代码脏状态；
  // baselines/ 是截图/基准脚本自身的产物（重跑基线会改写其中的 PNG 与 JSON），不代表源码被改动。
  const status = run(["-c", "core.quotepath=false", "status", "--porcelain", "--untracked-files=no"]);
  const dirtyLines =
    status === null
      ? null
      : status
          .split("\n")
          .map((line) => line.trim())
          .filter(
            (line) =>
              line.length > 0 &&
              !/^[ADMR?]+\s+docs\/专家意见\d*\.md$/.test(line) &&
              !/^[ADMR?]+\s+baselines\//.test(line),
          );
  return {
    gitCommit: commit,
    gitBranch: branch,
    gitDirty: dirtyLines === null ? null : dirtyLines.length > 0,
  };
}

export function parseOption(argv, name) {
  const prefix = `--${name}=`;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === `--${name}`) {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) return next;
      return "";
    }
    if (arg.startsWith(prefix)) return arg.slice(prefix.length);
  }
  return null;
}

/** capture/bench 必须显式传入 --quality=low|med|high，缺参或非法值直接抛错。 */
export function requireQualityArg(argv, scriptName = "script") {
  const value = parseOption(argv, "quality");
  if (value === null || value === "") {
    throw new Error(`${scriptName}: 必须显式传入 --quality=low|med|high`);
  }
  const normalized = value.trim().toLowerCase();
  if (!QUALITY_TIERS.includes(normalized)) {
    throw new Error(`${scriptName}: 无效 --quality=${value}，可选 low|med|high`);
  }
  return normalized;
}

export function findBrowser() {
  const candidates = [
    process.env.SMOKE_BROWSER,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

export function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      child.kill("SIGKILL");
    }
  } catch {
    // 忽略清理失败，不覆盖主流程结果。
  }
}

export class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.ws.addEventListener("message", (event) => this.handle(event.data));
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
  }

  handle(raw) {
    const message = JSON.parse(typeof raw === "string" ? raw : raw.toString());
    if (message.id) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`));
      else pending.resolve(message.result);
      return;
    }
    const handlers = this.listeners.get(message.method);
    if (handlers) {
      for (const handler of handlers) handler(message.params);
    }
  }

  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(handler);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description || result.exceptionDetails.text;
      throw new Error(`page eval failed: ${detail}`);
    }
    return result.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // 忽略关闭异常。
    }
  }
}

export async function waitFor(cdp, expression, timeoutMs, label) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await cdp.eval(expression);
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(200);
  }
  throw new Error(`等待超时: ${label}${lastError ? ` (${lastError.message})` : ""}`);
}

export async function ensureBuild(log = () => {}) {
  if (!existsSync(viteBin)) {
    throw new Error("未找到 node_modules/vite，先执行 npm install");
  }
  log("构建 dist ...");
  const build = spawnSync(process.execPath, [viteBin, "build"], { cwd: root, stdio: "inherit" });
  if (build.status !== 0) throw new Error(`vite build 失败，退出码 ${build.status}`);
  const meta = writeBuildMeta();
  log(`构建完成：commit=${meta.gitCommit ?? "unknown"} sourceHash=${meta.sourceHash.slice(0, 12)}`);
}

export async function startPreview(log = () => {}) {
  if (!existsSync(viteBin)) {
    throw new Error("未找到 node_modules/vite，先执行 npm install");
  }
  const port = await freePort();
  const server = spawn(
    process.execPath,
    [viteBin, "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
  );
  server.stderr.on("data", (chunk) => process.stderr.write(`[preview] ${chunk}`));
  const baseUrl = `http://127.0.0.1:${port}/`;
  await waitFor(
    { eval: async (expr) => (await fetch(expr)).ok },
    baseUrl,
    15000,
    "vite preview 启动",
  );
  return { server, baseUrl };
}

export async function launchBrowser(
  log = () => {},
  { windowSize = "1280,800", extraArgs = [], software = true } = {},
) {
  const browserPath = findBrowser();
  if (!browserPath) return null;
  const debugPort = await freePort();
  const userDataDir = mkdtempSync(path.join(tmpdir(), "snow-cdp-"));
  const rendererArgs = software
    ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
    : ["--ignore-gpu-blocklist"];
  const browser = spawn(
    browserPath,
    [
      "--headless=new",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--metrics-recording-only",
      "--mute-audio",
      ...rendererArgs,
      `--window-size=${windowSize}`,
      ...extraArgs,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const version = await waitFor(
    { eval: async (expr) => (await fetch(expr)).json() },
    `http://127.0.0.1:${debugPort}/json/version`,
    20000,
    "浏览器 DevTools 就绪",
  );
  log(`浏览器: ${version.Browser}`);
  return { browser, browserPath, debugPort, userDataDir, version };
}

export function attachErrorCollectors(cdp, pageErrors) {
  cdp.on("Runtime.exceptionThrown", (params) => {
    const detail = params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || "unknown";
    pageErrors.push(`exception: ${detail}`);
  });
  cdp.on("Runtime.consoleAPICalled", (params) => {
    if (params.type !== "error") return;
    const text = (params.args || []).map((arg) => arg.value ?? arg.description ?? "").join(" ");
    pageErrors.push(`console.error: ${text}`);
  });
  cdp.on("Log.entryAdded", (params) => {
    if (params.entry?.level === "error") {
      pageErrors.push(`log: ${params.entry.text}${params.entry.url ? ` [${params.entry.url}]` : ""}`);
    }
  });
}

export async function openCdpPage(debugPort, pageUrl, { pageErrors = [], log = () => {} } = {}) {
  const target = await fetch(
    `http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(pageUrl)}`,
    { method: "PUT" },
  ).then((response) => response.json());
  if (!target.webSocketDebuggerUrl) throw new Error("未获取到页面调试 WebSocket 地址");
  const cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.open();
  attachErrorCollectors(cdp, pageErrors);
  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");
  await cdp.send("Page.enable");
  log(`页面已打开: ${pageUrl}`);
  return cdp;
}

/** smoke / capture / bench 共用的无头浏览器会话：本地 preview + 系统 Edge/Chrome + CDP。 */
export class BrowserSession {
  constructor({ log = () => {}, windowSize = "1280,800", extraArgs = [], software = true } = {}) {
    this.log = log;
    this.windowSize = windowSize;
    this.extraArgs = extraArgs;
    this.software = software;
    this.pageErrors = [];
    this.server = null;
    this.browser = null;
    this.debugPort = 0;
    this.userDataDir = null;
    this.baseUrl = "";
    this.cdp = null;
  }

  async start() {
    try {
      const preview = await startPreview(this.log);
      this.server = preview.server;
      this.baseUrl = preview.baseUrl;
      const launched = await launchBrowser(this.log, {
        windowSize: this.windowSize,
        extraArgs: this.extraArgs,
        software: this.software,
      });
      if (!launched) {
        throw new Error("未找到系统 Edge/Chrome；可设置 SMOKE_BROWSER 指向浏览器，或安装 Chromium 后重试");
      }
      this.browser = launched.browser;
      this.debugPort = launched.debugPort;
      this.userDataDir = launched.userDataDir;
      this.browserVersion = launched.version;
      return this;
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  async open(url) {
    if (this.cdp) {
      this.cdp.close();
      this.cdp = null;
    }
    this.cdp = await openCdpPage(this.debugPort, url, { pageErrors: this.pageErrors, log: this.log });
    return this.cdp;
  }

  async close() {
    if (this.cdp) {
      try {
        await Promise.race([this.cdp.send("Browser.close"), sleep(1500)]);
      } catch {
        // 浏览器可能已关闭。
      }
      this.cdp.close();
      this.cdp = null;
    }
    killTree(this.browser);
    killTree(this.server);
    if (this.browser || this.server) await sleep(500);
    this.browser = null;
    this.server = null;
    if (this.userDataDir) {
      try {
        rmSync(this.userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // 临时目录清理失败不影响结果。
      }
      this.userDataDir = null;
    }
  }
}
