# 性能人工检查清单（非阻断项）

> 性能与功能验收分离：`npm test`、`npm run build`、`npm run smoke`、`npm run smoke:high` 不设帧时间门槛；本清单由人工在真实设备上执行并记录结论。原页面无法在 Gate 0 做性能实测，因此不与原版做数值对比。

## 1. 记录环境

- 设备 / CPU / GPU / 内存 / 操作系统。
- 浏览器与版本（Chrome / Edge / 移动浏览器）。
- 画质档位与进入方式：桌面精细指针默认 `med`（DPR 上限 2）；`high` 仅显式 `?quality=high`（DPR 上限 2，EffectComposer 4× MSAA + RenderPass + GTAOPass + UnrealBloomPass + 调色/暗角/速度线 ShaderPass + OutputPass；软件渲染器下自动跳过 GTAO/Bloom）；`low` 兜底（DPR 上限 1，跳过 PMREM/阴影）。粗指针或视口短边 `<720px` 默认 `low`，可用 `?quality=` 手动覆盖。`low/med` 启用自适应分辨率（120 帧窗口 p95 > 22 ms 时 DPR 系数 ×0.85，下限 0.75；连续 300 帧 < 14 ms 后 +0.05，上限 1），`?dpr=0.5–3` 可覆盖并关闭自适应，`?time=day|dawn|dusk&weather=clear|flurries|storm` 组合切换时间与天气（兼容旧 `?weather=day|dusk|dawn|snow`，1.5 s 插值）。
- 分辨率与 `devicePixelRatio`；桌面 1280×800 与移动窄屏（如 390×844、DPR 3）各测一次。
- 是否插电、电源模式（节能/平衡/性能）、后台是否运行其他 GPU 应用。

## 2. 自动基准（npm run bench）

`npm run bench -- --quality=low|med|high` 必须显式传 `--quality`（缺参/非法值退出 1），使用 `scripts/lib/cdp.mjs` 的预览 + 系统 Edge/Chrome 无头 CDP，输出 `baselines/<quality>/bench.json`（按档分目录）。采集内容：

- `raf`：页面 `requestAnimationFrame` 帧间隔的 p50 / p95 / p99 / min / max（默认 45 帧，可用 `--raf-frames=` 调整）。
- `finishMs`：同步 render + `gl.finish()` 的墙钟 p50 / p95 / min / max（默认 16 帧，可用 `--frames=` 调整）。
- `timerQuery` / `gpuTimerMs`：若存在 `EXT_disjoint_timer_query_webgl2`，用 GPU timer query 测一帧耗时（毫秒）；否则 `gpuTimerMs=null`。
- `rendererInfo` / `software`：渲染器字符串与软件渲染器判定（`/swiftshader|llvmpipe|software/i`）。
- `render`：`renderer.info` 的 calls / triangles / points / lines / geometries / textures（`autoReset=false`，按帧累计，composer 多 pass 也计入）。
- `gitCommit` / `gitBranch` / `gitDirty`：本批数据对应的源码提交（专家意见3 八）；`gitDirty` 只统计源码/脚本等已跟踪改动，忽略 `baselines/` 产物与 `docs/专家意见*.md`。`capture.json` 同样写入该组字段及 `time/weather/width/height/seed`。
- 最近一次基线（2026-12-22，提交 `7287c7c`，`gitDirty=false`，swiftshader 单次采样）：`low` calls=223 / triangles≈343k / textures=6；`med` calls=376 / triangles≈424k / textures=8；`high` calls=377 / triangles≈424k / textures=10。较 E18 的 205/332/334 calls 增加约 18–44 次，来自 600 棵树实例化分段、远景二维山体网格、骑手细节网格与织物/环境贴图；`high` 额外包含后处理 pass。

度量口径差异（对比数据时必须注明）：

| 环境 | `gl.finish()` 语义 | 推荐主指标 |
|---|---|---|
| 无头 swiftshader | 阻塞至软件 GPU 完成该帧 | `finishMs` 近似端到端帧耗时 |
| 真实 GPU（无 timer query） | 只保证命令提交/同步结束，不等价 GPU 帧耗时 | `raf.p95` + `renderer.info` |
| 真实 GPU（有 `EXT_disjoint_timer_query_webgl2`） | 作为回退交叉检查 | `gpuTimerMs`（GPU 时间）+ `raf.p95` |

- 无头 swiftshader 数值只用于同机回归/脚本自检，不代表真机帧率；真实设备仍需按第 3 节人工采样。
- `scripts/capture.mjs` 用于三档观感 PNG 基线（`gl.readPixels`，非性能工具）；支持 `--time/--weather/--width/--height/--out` 生成变体基线（med 已存 `dusk/storm/1024x768/720x1280`）。`scripts/visual-diff.mjs`（`npm run visual:diff -- --quality=... [--variant=...] --capture`）自动构建并校验 `dist/build-meta.json`（Git SHA + 源码 SHA-256 + dist 资源 `assetHash`），重新捕获并自解码 PNG 逐像素比对，阈值除 `meanAbsDiff ≤ 6/255` 且 `changedRatio ≤ 20%`（单通道差 > 24 记 changed）外，新增四区域独立检测（天空/远山、雪坡、骑手、森林，区域 mean ≤ 8/255、区域 changed ≤ 35%）与全局/区域 SSIM ≥ 0.9（`evaluateImageComparison` 对局部超限即使全图均值合格也判失败），可 `--max-region-mean/--max-region-changed/--min-ssim/--report/--save-golden/--compare-golden/--strict-build`（黄金基线不覆盖已有，`--compare-golden` 输出前后差异指标，`--strict-build` 在 `--actual-dir` 模式也校验构建元数据），`--self-test` 自检。`Page.captureScreenshot` 仅用于人工检查 HUD/布局。
- `scripts/bench.mjs` 支持 `--width/--height`、`--out=<json>`、`BENCH_TIMEOUT_MS` 与 `--gpu`（不加 swiftshader 参数，报告 `requestedGpu/width/height/software/rendererInfo/outputPath/sourceHash/buildMeta`）；默认 1280×800 软件档仍写 `baselines/<quality>/bench.json`，非默认分辨率/真机 GPU 自动落 `baselines/<quality>/<variant>/bench.json`（如 `720x1280`、`gpu`、`gpu-1920x1080`）避免覆盖基线；真机建议重点采样 1920×1080 med、2560×1440 high、720×1280 low/med 以及森林最密/喷雪最强动态段。

## 3. 采样协议（Chrome/Edge DevTools）

1. 打开 `npm run dev` 或 `npm run preview` 的本地地址，固定 `?seed=20261219`（对比时用同一 seed、规则版本与显式 `?quality=med|high|low`；high 仅经 URL 显式进入）。
2. 打开 DevTools → Performance，勾选 **Screenshots 关闭**（减少额外开销），Memory 可关。
3. 开始录制，按 `R` 重开，让角色无输入自然滑行 0–400 m（约 20 s），期间不移动鼠标、不改变窗口大小。
4. 停止录制，导出结果，记录：
   - FPS 面板与 Frames 轨道的 **p99 帧时间**（或 99th percentile）、最长帧、掉帧数/长帧（> 50 ms）数量。
   - Main 线程长任务（Long Tasks）与脚本耗时占比；GC 次数/停顿。
   - GPU 是否使用硬件加速（`chrome://gpu`），WebGL 渲染器字符串。
5. 在高负载段（约 300–400 m，速度 100+ km/h）单独再取样一次。
6. 重复 3 次取中位数；记录异常值。

建议记录表：

| 场景 | 设备/浏览器 | p50 帧时间 | p99 帧时间 | 最长帧 | >50ms 帧数 | 结论/备注 |
|---|---|---|---|---|---|---|
| 桌面 1280×800，0–400 m | | | | | | |
| 移动视口（DPR 钳制 2），0–400 m | | | | | | |

## 4. 判读注意

- 高刷新率屏幕（120/144 Hz）下 `requestAnimationFrame` 间隔不同，不能直接拿 60 Hz 的 16.7 ms 当目标；应同时看帧预算占比（p99 帧时间 / 屏幕刷新间隔）与是否掉帧，并在记录中注明刷新率与是否开启 VSync/省电。
- 无头 swiftshader（`scripts/smoke.mjs` / `smoke-high.mjs` / `bench.mjs`）仅用于功能冒烟与同机回归，其帧时间不能作为真机性能结论。
- 观察项：固定步长 `1/120` 单帧最多 8 步；长卡顿后是否出现死亡螺旋（当前有时间钳制）；雪粒按档 340/520/900 个 Points（不透明度 0.72）、喷雪池 256 粒、刻滑轨迹 1216 个实例（容量按 `MAX_SPEED`/间距/寿命/双板数推导，沿运动向量插值）、森林 600 棵（4 分区 + 群落中心，宽/倾斜变化，近景多层树冠、中远景合并 LOD）与岩石/跳台/旗杆实例化、地形 ±90 m 侧向裙边与程序化法线/粗糙度贴图（线性 + mipmap + 各向异性）+ 宏观雪面 Shader 注入（大尺度雪包/两侧积雪/中心平整/压雪低频，仅片元着色与法线扰动）、天空 ShaderMaterial 穹顶（渐变/光晕/2D FBM 薄云/输出抖动）、远景二维山体网格（151×33 顶点 + 顶点色重算）、3 层山脊（近密远疏，裸岩/悬崖噪声按列间距带限；纵向锚定相机，裙边融入天空地平线）、高/中档程序化户外环境场景 PMREM（low 跳过）、90 m 阴影贴图 2048、high 的 MSAA RT + GTAO/Bloom + 调色 ShaderPass + OutputPass 开销；骑手新增织物法线/粗糙度贴图、服装细节管/板刃/板面装饰网格与二级运动（数量少，主要为 draw call +3~4）；移动端触屏控件是否遮挡主视野。
- 人工体验项：高速段转向/落地是否有明显输入延迟或抖动；触屏摇杆拖动与多指按刹车/跳跃是否误触；窄屏 HUD 与摇杆/按钮是否重叠；`?time=day|dawn|dusk` × `?weather=clear|flurries|storm` 各组合氛围是否正常（晴天薄云少雪、阴天低对比薄雾、暴雪冷色高密度短能见度且远山淡入雾中）且 1.5 s 切换无跳变；按 `F` 拍照 2× 导出是否生成 2560×1600 PNG；弱机低/中档自适应 DPR 降档后帧率是否改善且画面不过糊（`?dpr=` 可锁定对照）。
- 画质验收项（2026-12-22 用提交 `7287c7c` 重新生成并人工检查）：三档 `baselines/{low,med,high}/` 各 7 张 PNG（5 个沿程机位 + `replay-carve-mid`/`replay-carve` 滑行回放，1280×800 swiftshader），med 另含 `dusk/`（黄昏）、`storm/`（暴雪）、`1024x768/`、`720x1280/` 各 7 张，共 49 张；`npm run visual:diff -- --quality=... [--variant=...] --capture` 逐一重捕获比对全部 PASS（`mean≤6/255`、`changed≤20%`）。人工检查要点：天空 Shader 连续渐变无水平色带/8-bit 阶梯（白天/黄昏）、z≈760/z≈830 后段山体与天空之间无水平雾色横带或浮空山体、黄昏 z≈140 远山雪峰/冷蓝阴影与暖色地平线自然过渡、暴雪低对比短能见度且背景山体淡入雾中、竖屏 720×1280 不出现天空/地形接缝异常；三档同机位色温/明暗一致性（med↔high 均值差 0.2–0.6/255；low 与 med 均值差约 2.0–3.1/255（陡坡雪面略暗））；z≈830 雾/天空过渡柔和；z≈140 可见树/石投影；回放机位可见连续双板滑痕与刻滑喷雪；骑手为平滑旋转体/倒角造型并带织物法线、肩缝/拉链/口袋/雪裤接缝、雪板板面装饰与金属板刃、镜片环境反射，背包随压刃轻微跟随；雪面可见两侧略高的积雪堆积与中间平整压雪纹理（无贴图重复感/摩尔纹）。真机 GPU 与其他分辨率仍需抽查。

## 5. 结论与升级条件

- 无阻断性硬门槛；若人工发现持续掉帧、明显卡顿或输入延迟，记录为问题单再决定是否优化（例如降低 DPR 上限、减少雪粒、渲染插值或实例化优化）。
- 只有明确同意引入性能基线后，才把 p99/掉帧阈值写成自动阻塞项；届时同步更新 README 与测试脚本。
