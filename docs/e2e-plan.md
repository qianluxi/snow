# 浏览器冒烟与 E2E 升级计划

## 1. 首期阻断项：可重复浏览器冒烟（已实现，不依赖 Playwright）

- 载体：`scripts/smoke.mjs`（主冒烟）、`scripts/smoke-high.mjs`（high 短冒烟）、`scripts/capture.mjs`（三档 PNG 基线）、`scripts/bench.mjs`（帧时间/`renderer.info` 基准），全部使用 Node 24 内置 `fetch` / `WebSocket` + Chrome DevTools Protocol；公共逻辑抽到 `scripts/lib/cdp.mjs`（`Cdp`、`BrowserSession`、`waitFor`、`ensureBuild`、`requireQualityArg`、`parseOption`）。
- 入口：`npm run smoke`；`npm run smoke:high`（或 `npm run smoke -- --high`，由 `smoke.mjs` 委托 `smoke-high.mjs`）；`npm run capture -- --quality=low|med|high`；`npm run bench -- --quality=low|med|high`。`capture`/`bench` 缺 `--quality` 或非法值直接退出 1。
- 浏览器来源：优先环境变量 `SMOKE_BROWSER`；否则按顺序查找本机已安装的 Microsoft Edge / Google Chrome（Windows 常见路径、`/usr/bin/google-chrome`、`/usr/bin/chromium`、macOS Chrome）。不联网下载浏览器。
- 无头 WebGL 参数：`--headless=new --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`（若本机版本不识别，优先确认 `--use-gl=swiftshader` 是否可用，并记录实际参数）。
- 网络/依赖降级：脚本只使用本地 `vite build` + `vite preview`；主冒烟未找到浏览器或缺少 `node_modules/vite` 时输出 `[smoke] SKIP: ...` 并以 0 退出，记录原因；`node scripts/smoke.mjs --strict` 可把 SKIP 也视为失败（CI 用）；`smoke:high` 缺浏览器/依赖按失败处理。不需要网络安装 Playwright。
- 失焦自动暂停处理：`src/main.ts` 中当 URL 含 `?test=1` 时不再注册 `blur` / `visibilitychange` 自动暂停，避免无头/后台窗口导致测试卡在暂停态；正常运行路径不变。
- 画质入口：主冒烟与触屏用例显式 `?quality=low&test=1&seed=…`（不依赖 swiftshader 自动降档）；`smoke:high` 显式 `?quality=high&test=1&seed=…`。`?touch=1` 仍只强制显示触屏控件、不改变画质；`quality.ts` 与 `touch.ts` 不共享判定。
- 全局钩子边界：`__snowTest` 仅 `?test=1` 挂载（并带 `.bench()` 供 bench 使用）；`__snowCapture` 仅 `?capture=1` 挂载；普通模式两者均为 `undefined`，`?test=1` 下 `__snowCapture` 必须为 `undefined`（已在主冒烟/high 冒烟断言）。
- 触屏 UI 检查：`?touch=1` 强制显示 `.touch-controls.on`（正常由 `(pointer: coarse)` 或 `navigator.maxTouchPoints > 0` 触发），冒烟检查控件挂载、`#hud-root` 仍为 `pointer-events: none`、摇杆/按钮 `pointer-events: auto` 与 `touch-action: none`；并用合成 PointerEvent 推摇杆右上方向，断言 `edge`/`weight` 计量条同时 > 5%、松手回中，刹车按钮按下/松开状态切换，跳跃按钮产生腾空。
- 主冒烟路线：不缩短赛道，不新增测试专用终点；使用 `?quality=low&seed=20261219&test=1`，短程 `KeyA` 输入验证 HUD `edge` 计量与距离/时间推进，方向遥测验证左右转，按 `R` 重开后无输入自然滑到 `z ≥ 830`（实测约 34 s，脚本上限 120 s）。如需更快，可在后续审批后增加显式测试配置（例如 `stepSki` 注入 `finishZ`、HUD 读取同一配置、相关单测），首期不做。
- high 短冒烟路线（CI 必跑，不参与主冒烟 120 s 终点逻辑）：`?quality=high&seed=20261219&test=1`，断言遥测 `quality === "high"`、`__snowCapture === undefined`、首帧 `renderer.info.render.calls > 0`；随后以 15 个 rAF 采样断言渲染帧推进落在 `10–20` 帧区间（N=15，本机实测 15/15），再做 3–5 s 自然短滑行并断言位移 `Δz > 8 m`（N2 覆盖“玩家移动后”状态）；全程零 error。总 watchdog 180 s。
- capture/bench 基线：`capture` 通过 `__snowCapture` 同步渲染 + `gl.readPixels` 取像素（不经 `Page.captureScreenshot`），固定 DPR=1、PNG 垂直翻转，覆盖 5 个机位：z≈20（出发）、z≈140（近树石投影/阴影验收）、z≈350（edge/weight 姿态 + 跳台）、z≈760（腾空 + blob 缩放淡出）、z≈830（终点地平线/雾接缝），输出 `baselines/<quality>/*.png` 与 `capture.json`；三档 PNG 已生成并人工检查（med↔high 平均像素差 0.2–0.6/255，low 与 med 约 2.0–3.1/255；z≈140 可见树石投影；z≈830 雾化接缝柔和）。`bench` 输出 `baselines/<quality>/bench.json`（rAF p50/p95/p99、finishMs、timer query、renderer.info，口径见 `docs/perf-checklist.md`）。`Page.captureScreenshot` 仅用于人工检查 HUD/布局。
- 版本键不硬编码：脚本用 `readFileSync` 解析 `src/config.ts` 的 `RULESET_VERSION` 与 `TRACK_ID`，生成期望存档键（`snow-learning:save:v2:seed=<seed>:track=<track>:tune=<version>`）与 HUD 规则文案；递增规则版本后只需同步更新真实行为即可，不会因脚本写死 `tune=2` 产生假失败。
- 主冒烟覆盖断言：
  1. 页面加载、HUD 与 WebGL canvas 创建、seed 显示正确、规则版本显示与 `RULESET_VERSION` 一致、空存档不显示 v1 历史成绩。
  2. `__snowTest().quality === "low"`，且 `?test=1` 不挂 `__snowCapture`。
  3. 模拟计时启动；`KeyA` 按下驱动 edge 计量、距离与时间推进。
  4. `KeyR` 重开后时间/距离回落；左右键屏幕方向遥测与松键稳定。
  5. 自然滑行到终点，弹窗出现「抵达终点」。
  6. `localStorage` 存在当前 `RULESET_VERSION` 对应的 v2 存档键，字段与版本正确，不含 `muted`，未写 v1 旧键。
  7. `Page.reload` 后当前 seed 与最佳成绩保持显示（非 `--:--.-`）。
  8. 向 `localStorage` 注入 v1 旧键（`bestTime: 30`、`bestScore: 500`、`muted: true`）后重载：HUD 显示「历史 v1 成绩不可比：00:30.0 · 500 分」，当前最佳仍为 v2 成绩且不含 `00:30.0`，旧键字符串保持逐字节不变。
  9. `?quality=low&touch=1` 触屏控件 DOM 与指针样式正确，摇杆同时驱动 `edge`/`weight` 并松手回中，刹车按钮按下/松开状态切换，跳跃按钮产生腾空；加速按钮多指针与暂停 `reset()` 状态清空；360×640 布局无重叠。
  10. 普通模式 `__snowTest` 与 `__snowCapture` 均为 `undefined`。
  11. 全程 `console.error`、未捕获异常、`Log.entryAdded` error 为零。
- 已知限制：无头 swiftshader 性能不代表真实 GPU；浏览器参数随 Edge/Chrome 版本可能需调整；冒烟不替代真实设备手动试玩；`capture` 的 PNG 验收基于 1280×800 swiftshader 人工检查，真机 GPU/其他分辨率仍需抽查，low 无 PMREM 在陡坡略暗于 med。

## 2. 升级项：Playwright（条件触发，不计入首期阻断）

仅在明确批准安装浏览器工具链后启用：

1. 浏览器来源：
   - 方案 A（推荐内网/离线优先）：`playwright-core` / `playwright` 使用系统已安装 Chrome 或 Edge 的 `executablePath`，不额外下载浏览器。
   - 方案 B：显式执行 `npx playwright install chromium`（需网络）；安装失败或离线时不得作为阻断项，输出 SKIP 并记录。
2. 无头 WebGL 参数：Chromium 启动参数加入 `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`（或等价 `--use-gl=swiftshader`）；通过 `page.goto(..., { waitUntil: "domcontentloaded" })` 后等待 HUD 计时启动。
3. 测试模式：沿用 `?test=1` 禁用失焦自动暂停；`?quality=low|med|high` 显式固定画质（主冒烟低档、short high 显式 high）；`?touch=1` 用于触屏控件用例且显式 low；`?seed=<n>` 固定世界；`?capture=1` 仅用于 capture 用例。
4. 用例迁移：将 `scripts/smoke.mjs` 的加载/输入/存档/触屏/布局断言与 `scripts/smoke-high.mjs` 的 high 短冒烟（15 个 rAF 采样断言 10–20 帧 + 短滑行位移 >8 m + 遥测 + 零 error）迁移为 Playwright 测试，共享 `scripts/lib/cdp.mjs` 的浏览器查找/参数约定；可增加 `browserContext` 隔离 localStorage、移动端视口 + touch 模拟、`page.on("console")` / `page.on("pageerror")` 错误断言。
5. 短赛道可选：若需把单测时长压到秒级，需单独评审并列出改动范围：`config`/`heightfield`/`world`/`hud`/`ski` 的终点配置化或 `StepOptions.finishZ`、URL 显式测试参数、对应单测；不得影响正常成绩存档键的可比性（若终点变化必须 bump `RULESET_VERSION`）。
6. 性能与 E2E 分离：Playwright/冒烟只做功能与可重复性；性能按 `docs/perf-checklist.md` 的 `npm run bench -- --quality=…` 与人工采样执行，不纳入自动阻断。
