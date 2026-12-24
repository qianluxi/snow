# 雪岭刻滑 · 程序化 3D 滑雪学习版

一个本地可运行的低多边形 3D 滑雪小游戏，用于学习“三维地形 + 换刃刻滑 + 重心 + 刹车 + 收身加速 + 起跳 + 速度感 + 种子山 + 跳台评分 + HUD + 触屏输入 + 版本化存档”这一组核心机制。

> 定位声明：本项目是**机制学习版**，**不是 1:1 复刻**，也不是任何商业滑雪游戏的完整复刻。B 站参考页 `https://www.bilibili.com/toy/hemu-ski`（标题「禾木滑雪模拟器」）的壳页指向官方 iframe `https://www.bilibilitoy.com/toy/hemu-ski/62068468480000-v118166/index.html`（v1.6.58）；Gate 0 从官方 iframe 静态 DOM 读到操作/触屏/视角/种子/计分文案，并从公开镜像 `https://eric1hua.github.io/hemu-ski/` 补充到触屏布局、步行/上下板、Realistic riding/Ragdoll falls 等证据（镜像与官方是否同版未证实），详见 `docs/reference-notes.md`。所有山体、树木、岩石、跳台、骑手、HUD 与标题均由本项目代码程序化生成或原创设计；不包含任何原版 JS、DEM/高程数据、OSM/雪道数据、地名、美术、音频、Logo 或标题资源。

## 双击启动（Windows）

需要 Node.js 20.19+ 或 22.12+（Vite 7 要求），首次使用先执行 `npm install`。

1. 双击 `build.cmd`：等价于 `tsc --noEmit && vite build`，类型检查或构建失败时窗口会停留显示原因。
2. 双击 `start_game.cmd`：检测并复用 5173 上已运行的 dev/preview 服务，否则启动 `vite preview` 并打开浏览器；失败时窗口停留并给出中文提示。

- 缺少 `dist/index.html` 时会提示先运行 `build.cmd`。
- 源码比 `dist/index.html` 新时会打印「dist 可能过时」警告，仅为提醒、不阻塞；若因整目录拷贝/解压导致时间戳重置出现误报可忽略，以 `build.cmd` 结果为准。
- 5173 被 dev 服务占用时直接复用并打开浏览器，不检查 dist；被其他程序占用或对端无响应时给出中文错误并提示用 `netstat -ano | findstr :5173` 排查。

## 运行与验证

环境：Node.js 24（原生 TypeScript 测试链路）、npm。

```bash
npm install
npm run dev        # 本地开发：浏览器打开 Vite 输出的地址
npm run build      # tsc --noEmit && vite build
npm run preview    # 预览 dist
npm test           # node --test tests/*.test.ts
npm run typecheck  # tsc --noEmit
npm run smoke      # 构建后启动 preview + 系统 Edge/Chrome 无头 CDP 主冒烟（显式 ?quality=low）
npm run smoke:high # high 短冒烟（显式 ?quality=high，15 个 rAF 采样断言 10–20 帧 + 3–5 s 短滑行，CI 必跑）
npm run capture -- --quality=low|med|high   # 三档同机位 PNG 基线（gl.readPixels），缺 --quality 失败
npm run bench -- --quality=low|med|high     # 帧时间 / renderer.info 采样；加 --gpu 使用真实 GPU，可 --width/--height/--out（非默认参数按变体子目录落盘）
npm run visual:diff -- --quality=low|med|high --capture   # 自动构建、校验构建元数据并做区域/SSIM 差异检测（--variant=dusk|storm|1024x768|720x1280，--save-golden 保留黄金基线）
npm run visual:diff -- --self-test          # PNG 解码/区域差异/SSIM 自检（无需浏览器）
npm run docs:check                          # 校验 README/graphics-plan 的测试统计与源码声明数一致
```

- 默认固定种子为 `20261219`，可用 `?seed=12345` 覆盖（示例：`http://127.0.0.1:5173/?seed=12345`）。同一种子下地形高度场与树石跳台布置一致。
- `npm run smoke` 不联网下载浏览器：自动查找系统 Edge/Chrome（或 `SMOKE_BROWSER`）；找不到浏览器时输出 `SKIP` 并以 0 退出（`node scripts/smoke.mjs --strict` 则视为失败）。主冒烟显式使用 `?quality=low&seed=…&test=1`（触屏用例也显式 `quality=low`），从 `src/config.ts` 读取 `RULESET_VERSION`/`TRACK_ID` 生成期望键，覆盖 v1 旧键只读/不可比提示、触屏加速按钮多指针/`pointercancel`/`lostpointercapture`/`reset()` 状态清空、360×640 窄屏下摇杆/三个按钮/HUD 无重叠，并断言 `__snowTest().quality === "low"`、`test=1` 不挂 `__snowCapture`、普通模式两者均不挂载。详细步骤与升级项见 `docs/e2e-plan.md`。
- `npm run smoke:high`（等价 `npm run smoke -- --high`）显式进入 `?quality=high&test=1`：加载后以 15 个 rAF 采样断言渲染帧推进落在 `10–20` 帧区间（N=15），再做 3–5 s 自然短滑行并断言位移 `Δz > 8 m`、遥测与 `renderer.info` 非空、零 error；不参与主冒烟 120 s 终点逻辑。冒烟/捕获/基准共用 `scripts/lib/cdp.mjs` 的无头 BrowserSession。
- 调试参数：`?test=1` 禁用失焦/隐藏标签自动暂停（供无头冒烟/基准使用）；`?touch=1` 只强制显示触屏控件，不改变画质档位；`?quality=low|med|high` 显式指定画质（high 仅经此参数进入，不加 HUD 按钮）；`?capture=1` 仅挂载 `window.__snowCapture`（不挂 `__snowTest`，除非同时 `?test=1`）；`?time=day|dawn|dusk&weather=clear|flurries|storm` 组合选择时间 × 天气（默认 `day` + `clear`，二者独立可组合，切换在 1.5 s 内插值天空/雾/灯光与雪粒外观），并兼容旧 `?weather=day|dusk|dawn|snow`（`snow` = 白天 + 暴雪）；`?dpr=0.5–3` 覆盖像素比用于排查（优先于自适应分辨率）。

### 画质档位与判定优先级

| 优先级 | 来源 | 规则 |
|---|---|---|
| 1 | 显式 `?quality=low\|med\|high` | 任何设备/渲染器下都生效；非法值视为未指定 |
| 2 | 软件渲染器自动降档 | try/catch 探测渲染器字符串，匹配 `/swiftshader\|llvmpipe\|software/i` → `low`；渲染器信息缺失/异常视为非软件 |
| 3 | 设备默认 | 只看 `matchMedia('(pointer: coarse)')` 与视口短边 `<720px`：任一成立 → `low`，否则 `med`；`matchMedia` 缺失/异常按 `med`；不看 `maxTouchPoints`；`?touch=1` 不改档 |

- 桌面精细指针默认 `med`；`high` 仅显式 `?quality=high` 进入（不自动升档、不加 HUD 按钮，避免 360×640 重叠断言）；`low` 为兜底。`src/quality.ts` 与 `src/touch.ts` 各自独立判定，不共享逻辑。
- 若隐私模式/掩码渲染器字符串导致软件检测失效，可在 URL 手动加 `?quality=low` 兜底。
- 档位预算（`QUALITY_PROFILES`，`src/quality.ts`）：

| 档位 | DPR 上限 | PMREM | 太阳阴影 | 雪粒 | 后处理 |
|---|---|---|---|---|---|
| `low` | 1 | 跳过（使用 `style.ts` 的 `LOW_LIGHT_TOKENS` hemi/sun/雾；P0-4 校准 hemi 2.10 / sun 2.30 / fill 1.50） | 无（blob 接触阴影，腾空随离地高度缩小淡出） | 340 | 无（直出 + NeutralToneMapping） |
| `med`（默认） | 2 | 有（程序化户外环境场景经 PMREM，强度 0.25） | 90 m 正交相机 / 2048 贴图 | 520 | 无（直出 + NeutralToneMapping） |
| `high`（仅显式） | 2 | 有（程序化户外环境场景经 PMREM） | 90 m / 2048 | 900 | `EffectComposer` + 4× MSAA HalfFloat RT + `RenderPass` + `GTAOPass` + `UnrealBloomPass` + 调色/暗角/速度线 `ShaderPass` + `OutputPass`；软件渲染器（swiftshader/llvmpipe）下自动跳过 GTAO/Bloom 以保证冒烟可完成 |

- 雪粒世界尺寸三档 `0.15 / 0.17 / 0.18`（不透明度 0.72）；`low/med` 启用自适应分辨率（最近 120 帧 p95 > 22 ms 时 DPR 系数 ×0.85，下限 0.75；连续 300 帧 < 14 ms 后 +0.05，上限 1；不写入 `QualityProfile`），`high` 与 `?dpr=` 覆盖时不参与。

### 颜色 token、色调映射与捕获/基准契约

- 颜色统一收进 `src/style.ts` 的 **sRGB hex** token（注释标注）；原树/岩石 `setHSL` 已迁移为 sRGB 端点色渐变。**P1 已按三档截图 + 改造前同机位临时基线校准**：雪面 token 由 `#f6fbff/#cfe6f8` 调为 `#eef6fc/#b9d5e9`，树冠/岩石端点压深；同时压低 med/high 的 hemi/环境光占比、按截图补偿 `LOW_LIGHT_TOKENS`，使雪面高光不再贴顶（z≈20 雪面底部均值：改造前 `[244,254,255]` → med `[231,238,241]` / high `[231,239,241]` / low `[225,235,242]`）。`low` 跳过 PMREM 时的 hemi/sun/雾值独立为 `LOW_LIGHT_TOKENS`。
- **N1 统一方案**：天空改为 `ShaderMaterial` 穹顶（`sky-dome`）：片元按视线方向连续计算天顶→地平线渐变（`uHorizon`→`uZenith`，地平线以下 `skyNadir` 与雾同色）、柔和太阳光晕、2D FBM 高空薄云，并在输出末尾加入 1/255 抖动消除 8-bit 量化色带；与雾共用 `STYLE.skyHorizon`/`fogColor` token。三档统一 `THREE.NeutralToneMapping` + sRGB 输出（med/low 直出、high 由 `OutputPass`），雾与天空走同一色调映射链路。E20 复检：三档 med↔high 同机位全图平均像素差 `0.2–0.6/255`、low↔med 约 `2.0–3.1/255`；`z≈830` 终点地平线接缝柔和；`z≈140` 可见树/石投影；`z760-air` 天空连续渐变、无水平色带。
- 画面改进（`docs/graphics-improvement-plan.md` P0–P2）：雪面三频起伏 + 低频压雪带顶点色（方向性光照交给方向光/法线/阴影）、程序化法线/粗糙度贴图（线性 + mipmap + 各向异性，周期噪声无接缝）；相机相对 3 层远山脊（次级山峰、噪声裸岩、局部悬崖、近密远疏；裸岩/悬崖噪声按列间距带限，背面带先于前坡绘制，避免规则锯齿与竖条）+ 地平线暖光带 + 地形 ±90 m 侧向裙边；双板刻滑轨迹（实例池容量按 `MAX_SPEED`/间距/寿命/双板数推导为 1216，10 s 淡出，沿运动向量插值）；转弯喷雪 + 落地雪爆（256 粒池）；树雪顶/岩石雪帽/分段变色旗门/跳台入口旗杆与程序化雪面曲面；骑手部件化姿态（压刃滚转、上身反倾、躯干前倾、植杖、落地压缩）与相机侧倾/落地回弹；骑手造型改为平滑旋转体/倒角挤出/放样雪板 + PBR 材质对比（织物绒面、头盔清漆、镜片反光、雪杖金属），接触阴影改柔边径向渐变、双板滑痕改带状柔边重叠印章（借鉴 `ref/pinecrest-plow` 的建模与贴图手法）；时段天气预设（`?weather=`）；渲染副本插值；HUD 圆角/渐变数字/内联 SVG 触屏图标与精简提示。**E20（专家意见3）**：天空 ShaderMaterial 连续渐变/光晕/薄云 + 输出抖动；远景二维程序化山体（多峰 + 多尺度噪声高度场，按坡度/海拔/太阳方向着雪/岩/背光冷蓝）与三层山脊纵向锚定相机、前坡行展开、裙边与天空地平线融合，修复后段/黄昏雾色横带与浮空山体；森林扩至 600 棵（宽度/倾斜/树种变化）；雪面四层材质（大尺度雪包、雪道两侧积雪堆积与中心平整、压雪纹理低频打破重复、动态层，Shader 注入只改着色不改 `heightAt`）；骑手织物法线/粗糙度、肩部/袖口/拉链/口袋/雪裤接缝、镜片 iridescence 环境反射、雪板装饰与金属板刃、背包压刃跟随；程序化户外环境场景 PMREM 取代 `RoomEnvironment`；时间（day/dawn/dusk）× 天气（clear/flurries/storm）拆分可组合，阴天/暴雪背景山体能见度衰减；`bench/capture` 报告写入 Git SHA，新增 `visual:diff` 截图差异检测与多时段/天气/宽高比变体基线。
- `window.__snowCapture(options?)` 契约（仅 `?capture=1` 挂载）：参数 `{ z?, x?, heading?, edge=0, weight=0, grounded=true, speed=0, width?, height? }`（缺省取当前 state / 视口）；同步渲染后在同一任务内 `gl.readPixels`（不依赖 `preserveDrawingBuffer`），PNG 垂直翻转、固定 DPR=1，返回 `{ width, height, png, quality, pose }`（`width/height` 为实际像素尺寸）。捕获时 `snapCamera()`、角色倾斜/下蹲/俯仰阻尼、相机侧倾/落地回弹、FOV、阴影 target 与 `needsUpdate` 一并 snap，并跳过轨迹/喷雪发射；`grounded=false` 按离地高度抬起并驱动 blob 缩放淡出。`edge/weight/grounded/speed` 已参数化（不写死默认）。
- `npm run capture -- --quality=...` 必须显式传 `--quality`（缺参/非法值退出 1）；覆盖沿程机位 `z≈20`（出发/地平线）、`z≈140`（近树石投影）、`z≈350`（换刃/重心姿态 + 跳台）、`z≈760`（腾空）、`z≈830`（终点地平线/雾接缝）与滑行回放 `replay-carve-mid`/`replay-carve`，输出 `baselines/<quality>/*.png` 与 `capture.json`（含 `gitCommit/gitBranch/gitDirty/sourceHash/buildMeta/time/weather/width/height/seed/shots/rendererInfo`）。支持 `--time=day|dawn|dusk`、`--weather=clear|flurries|storm`、`--width/--height`（默认 1280×800）、`--out=<dir>` 与 `--no-build`（两/多个变体组合自动落子目录，如 `baselines/med/dusk`、`baselines/med/storm`、`baselines/med/1024x768`、`baselines/med/720x1280`）。不使用 `Page.captureScreenshot`；HUD/布局人工检查时才用浏览器截图。
- `npm run bench -- --quality=...` 必须显式传 `--quality`；记录 rAF p50/p95/p99、同步 render + `gl.finish()` 的 `finishMs`、`EXT_disjoint_timer_query_webgl2` GPU 计时（可用时）与 `renderer.info`，输出 `baselines/<quality>/bench.json`（同样写入 `gitCommit/gitBranch/gitDirty`；`gitDirty` 仅统计源码/脚本等已跟踪改动，忽略 `baselines/` 产物与仓库既有评审文档 `docs/专家意见*.md`）。度量差异：swiftshader 下 `gl.finish()` 计入 GPU 完成时间；真机 `gl.finish()` 仅结束提交/同步，不等价 GPU 帧耗时，优先 timer query，降级看 rAF p95 + `renderer.info`；详见 `docs/perf-checklist.md`。

## 操作

| 输入 | 作用 |
|---|---|
| `A` / `D`（或左右方向键） | 换刃 `edge`，控制转向方向与刻滑强度 |
| `W` / `S`（或上下方向键） | 重心 `weight`：前压提高转向权重与抓地，后坐减弱转向 |
| `C` | 刹车 `brake`：增大沿板摩擦与侧滑耗散 |
| 左 / 右 `Shift` | 收身加速 `tuck`：地面且未刹车时把二次阻力 `DRAG_QUAD` 乘以 `TUCK_DRAG_FACTOR (0.75)`；空中无效，刹车优先（`↓S` 加速待定，`S`/`↓` 仍只控制重心） |
| `Space` | Ollie 小跳 `jump`（`v += n * vJump`，单次冲量，禁止二段跳） |
| `P` / `Esc` | 暂停 / 继续（窗口失焦或标签页隐藏会自动暂停，`?test=1` 除外） |
| `R` | 重新开始本局 |
| `F` | 拍照：复用 `captureFrame` 以视口 2× 尺寸（1280×800 → 2560×1600）导出当前画面 PNG（仅显式按键触发，不影响正常渲染） |
| 触屏左下摇杆 | 左右（X 轴）→ `edge`；上下（Y 轴，向上为前压）→ `weight` |
| 触屏右下「加速」/「刹车」/「跳跃」 | 按住加速 → `tuck`；按住刹车 → `brake`；点按跳跃 → 单次 `jump` |

触屏与键盘最终都映射到同一个 `SkiInput { edge, weight, brake, jump, tuck }`，不使用新的动作集；触屏控件自身开启指针事件，`#hud-root` 仍保持 `pointer-events: none`，支持多点触控、`pointercancel`/`lostpointercapture` 与 `touch-action: none`，并适配安全区与窄屏（触屏/窄屏显示居中触屏提示、缩小摇杆与按钮到约 60–112 px、缩放顶部面板，保证 360 px 宽时摇杆与三个按钮及 HUD 不重叠；按钮含内联 SVG 图标）。

与原版对照（据 `docs/reference-notes.md`）：官方 v1.6.58 帮助的底栏键位与本片段一致（`A/D 换刃 · W/S 移动重心 · C 刹车 · 空格起跳`），触屏也是「左右拖动换刃、上下拖动移重心、屏幕按钮起跳/刹车」。差异：原版 `空格` 可按住蓄力、另有 `Shift`/`↓S` 压低加速与触屏独立加速键、`V` 切换视角、右键拖动/IJKL/双指环顾；本片段 `Space` 为单次 Ollie，已实现 `Shift`/触屏加速按钮的有界收身减阻（`↓S` 加速待定），仍未实现自由视角与蓄力。

界面显示速度、距离、落差、时间、腾空评分、滞空时间、换刃/重心条、当前种子、规则版本与对应最佳成绩。速度低于 0.5 m/s 持续 3 秒会提示按 `R` 回顶；冲出雪道走廊会自动重置到边界内 ≥2 m 处；到达 `z = 830` 的终点结束本局。

## 核心机制拆解

- **地形**：`heightAt(x,z) = base(z) + shaping(z) * (side(x,z) + detail(x,z))`。`base(z)` 是唯一主降坡，z 越大越低；出发平台 `z ≤ 30` 平坦，主坡 800 m 内坡度由 19° 平滑变化到 28°，终点在 `z = 830`。`side` 与 `detail` 产生侧坡、雪包和低频细节，同时限制幅度与 z 向梯度，保证主坡走廊内不出现逆坡。
- **雪道走廊**：`|x| ≤ corridorHalfWidth(z)`，顶部半宽 40 m，线性增至底部约 70 m；渲染网格与物理采样共用同一个 `heightAt`，渲染采样间距 2 m。
- **物理循环**：固定步长 `1/120 s`；渲染跟随 `requestAnimationFrame`，`FixedLoop.frame` 返回的 `alpha` 用于在渲染副本上插值 `x/y/z/heading/edge/weight`（不动物理状态），单帧累计时间钳制并限制最多 8 步，防止卡顿后的“死亡螺旋”。
- **输入映射**：`Input` 产出键盘 `edge/weight/brake/jump/tuck`（左右 `Shift` → `tuck`）；`TouchControls` 单摇杆 X→`edge`、Y（向上为 +1）→`weight`，配加速/刹车/跳跃按钮，加速按钮用 `Set<pointerId>` 支持与刹车同时按住。两者经 `combineSkiInput` 合并：连续轴相加并夹取到 `[-1,1]`，布尔量取或；死区 `0.15`，`weight` 始终保留。
- **换刃与重心**：输入经 `dEdgeRate = 7 /s`、`dWeightRate = 5 /s` 平滑到目标值。地面转向 `dHeading/dt = -Kturn · e · f(speed) · (0.5 + 0.5·w)`，`f(speed) = 1 / (1 + speed/vRef)`。相机沿 `+z` 看，屏幕右对应 `-x`，因此 `e>0`（`D`/右方向键/摇杆右推）使 `heading` 减小、向屏幕右侧转，身体绕 z 轴正向旋转（右倾）。
- **空中**：`grounded = false` 时转向系数为 0，只受重力与空气阻力；不能换刃转向，也不能再次起跳。
- **抓地与刹车**：地面速度分解为沿板头 `v∥` 与侧滑 `v⊥`，`v⊥` 按 `exp(-grip(|e|,w)·dt)` 衰减；`C`/刹车按钮增大摩擦与侧滑耗散。
- **重力与阻力**：重力投影到地形切平面；滚动/刹车阻力与二次空气阻力均用指数解析衰减，速度上限 44 m/s。收身 `tuck` 仅在接地分支且未刹车时把 `DRAG_QUAD` 乘以 `TUCK_DRAG_FACTOR (0.75)`，不直接注入速度、不改 `MAX_SPEED`/抓地/转向；刹车覆盖 `tuck`，腾空仍用 `AIR_DRAG_QUAD`。
- **起跳与落地**：`Space`/跳跃按钮为 `v += n · vJump` 的单次小冲量；跳台按速度追加竖直速度；ollie 与跳台共用 `jumpGuard` 互斥状态，落地前禁止再次触发。跳台为圆形触发区（`radius/kick/speedFactor` + `rampArmed` 一次性守卫），仅当玩家高度满足 `|y - ramp.y| ≤ RAMP_TRIGGER_HEIGHT (3)` 时触发；落地条件 `y ≤ heightAt(x,z) + ε` 且 `vy ≤ 0`，落地回地表并按板头与速度方向夹角扣速。
- **三维树石碰撞**：物理与渲染共用 `src/world/geometry.ts` 的几何定义，不把 Three.js 常量抄进物理层。玩家胶囊脚底 `state.y`、头顶 `state.y + PLAYER_HEIGHT (1.9)`、半径 `PLAYER_RADIUS (0.6)`；树干圆柱 `[tree.y, tree.y+1.1*scale]` 半径 `0.26*scale`；树冠圆锥底 `tree.y+1.0*scale`、顶 `tree.y+4.4*scale`、底半径 `1.35*scale`；岩石中心 `rock.y+0.45*radius`、竖半高 `0.85*radius*scale`、水平包围半径 `1.25*radius`。仅当竖直范围与玩家胶囊相交时推出并乘 `COLLISION_SLOW (0.55)`、可继续滑行；腾空飞越不拦截；空中碰撞不强制贴地；落地后恢复贴地碰撞判定。首期不设 `crashed`/摔倒状态。
- **单局规则**：结束条件只认 `z ≥ finishZ (830)`，不设 `finishY` 兜底；没有撞树/撞石失败条件；越界重置到边界内侧 2.5 m、速度清零、朝向沿滚落线；低速卡死 3 秒提示；本地保存最佳用时、最佳腾空分与最佳距离。
- **相机**：第三人称沿滚落线后上方跟随，不随 `heading` 旋转，带轻微肩部偏移、弹簧阻尼和速度相关 FOV，且高度不低于相机处地面 +2 m；入弯按 `edge` 轻微侧倾（`rotateZ`），落地按 `landings` 递增触发下沉回弹（≤0.22 m），快照模式清零。
- **种子世界**：`mulberry32` PRNG 生成树、石与跳台；`seed` 只改变实体布置，不改变 830 m 终点与地形公式。固定种子也用于可重复测试。
- **存档与规则版本**：`RULESET_VERSION = 3`、`TRACK_ID = "hemu-main"` 定义在 `src/config.ts`（没有单独的 `tuning.ts`）；碰撞、世界生成或规则变化都必须递增 `RULESET_VERSION`。v2 存档键为 `snow-learning:save:v2:seed=<seed>:track=<track>:tune=<RULESET_VERSION>`（当前为 `tune=3`），同一 seed 不同规则版本的旧成绩不会混用；升级到 `tune=3` 后旧 `tune=2` 最佳成绩不再显示。v1 旧键 `snow-learning-save-v1` 只读、不迁移、不写回；v1 成绩仅在 HUD 标为「历史 v1 成绩不可比」，不作为当前最佳。`muted` 是全局设置，存于独立键 `snow-learning-settings-v1`，不随 seed 复制（首次可只读继承 v1 的 `muted` 初值）。HUD 显示当前 seed、规则版本、当前 scope 的最佳成绩与（如有）v1 历史提示。
- **与原版对照**：Gate 0 官方 iframe 静态文案确认原版是「吉克普林 · 立体雪场」多山雪场（`#seed-编号` 分享、今日之山北京时间零点、缆车/地图/路段）、支持 `Shift`/`↓S` 压低加速、`V` 视角切换与右键/IJKL/双指环顾、双板/单板、换装、时间/天气（T/X），跳台路线按动作难度 45 / 滞空 30 / 落地 25 计分并取全线平均、绕过台口计零分；本学习版只保留「解析坡面 + 换刃/重心/刹车/起跳 + 种子树石 + 单段终点」骨架，其余按下方差异表裁剪或列为升级项。

### 坐标与契约措辞对齐说明

契约文字中同时出现了“`base(z)` 随 z 单调下降”“结束条件 `z ≥ finishZ`（830）”与“朝向沿 `-z`”。这三者在右手/左手坐标下无法同时成立：既然 z 增大方向是下坡且终点 z 更大，滚落线只能是 `+z`。实现选择保持可玩性与可验证的结束条件：**下坡方向为 `+z`，`heading = 0` 朝向下坡（+z）**，越界重置朝向为 `0`。所有测试与文档均按此坐标约定验证。相机航向契约：官方 iframe 静态帮助显示原版支持 `V` 切换视角、右键拖动/IJKL 环顾与触屏双指环顾；本片段选择固定沿滚落线后上方跟随（不随 `heading` 旋转）作为明确简化，差异见下方复刻取舍表。

## 复刻取舍映射（差异声明）

| 参考游戏机制 | 本学习版实现 | 取舍 / 未做部分 |
|---|---|---|
| 真实 DEM 山体与雪道 | 解析高度场 + 种子布置 | 不做真实 DEM/OSM/地名，低多边形观感与原版写实画面差距较大 |
| 换刃刻滑 | `edge/weight` 平滑输入 + 转向-速度衰减 + 侧滑指数抓地 | 参数为调参起点，不声称与原版数值一致 |
| 重心与刹车 | 前压影响转向权重与抓地，`C`/触屏刹车增大摩擦耗散 | 已实现多关节姿态动画（压刃滚转、躯干前倾、植杖、落地缓冲），人物主体为平滑旋转体/倒角几何与 PBR 材质（仍为程序化静态部件，无蒙皮/物理驱动动画） |
| 起跳 / 跳台 | Ollie 法线冲量 + 跳台速度加成 + 落地夹角扣速 + 滞空评分；跳台为圆形触发区 + 高度窗口 | 原版 `空格` 可按住蓄力、有跳台路线与台口判定；本片段为单次 Ollie、无抓板/翻转技巧、**无实体坡面碰撞**（后续升级项） |
| 跳台评分 / 赛事 | 近似 `jumpScore`（滞空 + 跳台加成 + 速度系数） | 原版跳台路线按动作难度 45 / 滞空 30 / 落地 25 计分、总评取全线平均、绕过台口计零分；本片段未实现该口径 |
| 速度感 | 下坡切向重力、二次阻力、速度上限、FOV 随速变化、雪粒 | 无动态模糊/景深等后处理 |
| 种子山 | `mulberry32` 固定/URL 种子，地形解析确定 | 地形本身不含随机相位差异，种子主要体现在实体布置；seed 不缩短赛道 |
| 树木岩石碰撞 | 共享几何 + 玩家胶囊三维判定：竖直交叠才推出减速，腾空可飞越 | 不做实体网格碰撞、破碎、软雪物理；无“撞树即摔倒” |
| 本地成绩 | `localStorage` v2 版本化 JSON，按 seed/track/ruleset 隔离；v1 旧键只读提示不可比 | 无云端排行榜；v1 不迁移 |
| 触屏 | 单摇杆 X→edge、Y→weight + 加速/刹车/跳跃按钮，映射到既有 `SkiInput` | 官方帮助为左右拖动换刃、上下拖动移重心、屏幕按钮起跳/刹车、另有独立加速键；镜像 DOM 为左下浮动摇杆 + 右侧按钮组。本片段已提供加速按钮（`Set<pointerId>` 多指针），仍无环顾手势，未在真实手机做人工手感验收 |
| 独立加速（Shift / ↓S / 触屏加速） | 键盘左右 `Shift` 与触屏「加速」按钮实现有界收身减阻：`tuck` 仅在地面且未刹车时把二次阻力 `DRAG_QUAD` 乘以 `TUCK_DRAG_FACTOR = 0.75`；不注入速度、不改上限，`brake` 覆盖，腾空无效；`RULESET_VERSION` 升至 3 | `↓S` 加速待定（`S`/`↓` 保持重心语义）；不实现“慢速撑杖”，避免向物理系统注入能量；官方「压低加速，慢的时候撑杖」的撑杖分支仅列为后续升级项 |
| 相机 / 视角 | 固定第三人称沿滚落线后上方跟随 | 官方 v1.6.58 支持 `V` 切换视角、右键拖动/IJKL 环顾、触屏双指环顾与鼠标灵敏度/反转；公开镜像有 Mouse look；本片段未实现自由环顾 |
| 联机 / 排行榜 | 未实现（路线图外） | 公开镜像与 B 站视频标题显示原版/相关版本有好友邀请/加入与换装；本片段无多人同步、幽灵、服务器成绩 |
| Ragdoll / 摔倒失败 | 未实现；首期只有到达终点结束，碰撞仅擦撞减速 | 官方 v1.6.58 静态文案未找到失败/摔倒说明；公开镜像（版本对齐未证实）有 `Realistic riding` 与 `Ragdoll falls` 选项。若确认失败规则，再单列 `crashed` 状态、阈值、HUD 与测试扩展 |
| 换装 / 换板 | 未实现 | 官方/镜像确认原版有双板/单板、男女角色、头盔/雪服/雪裤/雪板皮肤与换装；本片段无外观自定义与装备系统 |
| 天气 / 昼夜 | 已实现时间（`day/dawn/dusk`）× 天气（`clear/flurries/storm`）可组合（`?time=&weather=`，兼容旧 `?weather=day\|dusk\|dawn\|snow`；1.5 s 内插值天空/雾/灯光/雪粒与雪面色调，太阳高度联动方向光与山体明暗面；阴天薄雾、暴雪冷色高密度短能见度并对背景山体做能见度衰减） | 官方 v1.6.58 有 `T` 换时间、`X` 换天气；本片段只提供 URL 参数切换，无游戏内切换键，暂无动态云层/极光 |
| 步行（W walk / Shift run / F 上下板） | 未实现 | 公开镜像确认 on-foot 步行/奔跑与 `F switch board / on foot`；本片段仅骑行滑行 |
| 多赛道 / 多山 / 每日山 / 缆车 / 小地图 | 未实现（stretch） | 官方 v1.6.58 有 `#seed-编号` 分享同山、今日之山（北京时间零点）、换山 `R`、雪场地图 `B`、缆车 `E`、路段 `N`；本片段只有单条 `hemu-main` 解析赛道与 HUD |
| 分享与每日种子 | 未实现（stretch） | 官方 v1.6.58 有 `#seed-编号` 分享同山与「今日之山」每日种子（北京时间零点）；本片段为 `?seed=<n>` 单山，可后续补齐 |
| WebAudio 合成音效与静音 | 未实现（stretch） | 持久化预留全局 `muted` 设置（独立设置键）；原版有 `M` 静音与音效/音乐设置 |
| `V` 视角切换 | 未实现（stretch） | 官方支持 `V` 切换、右键/IJKL/双指环顾；当前固定第三人称跟随 |
| 渲染状态插值 | 已实现：`FixedLoop.frame` 的 `alpha` 在渲染副本上插值 `x/y/z/heading/edge/weight`（不动物理状态） | 性能按人工清单评估 |

## 测试覆盖

`npm test` 使用 Node 原生 TypeScript 类型擦除与 `node:test`，当前共 142 项，覆盖：

- `tests/heightfield.test.ts`：出发平台平坦、主降坡单调、走廊平均坡度 15°–32°、走廊内无逆坡、侧坡 ≤4 m、细节 ≤0.4 m、法线单位化、剖面采样一致；雪道横向起伏与大尺度雪包 `snowPackHeight` 进入 `heightAt()`（中央相对平整、两侧抬升成雪堆、外缘回落、左右对称、幅度有界、雪堆外缘带风吹雪脊沿程起伏 `snowBankWindFactor`，渲染地形与 `normalAt` 同步）。
- `tests/ski.test.ts`：平坡不异常下滑、下坡加速、刹车减速、收身 `tuck` 在解析斜坡直滑 5 s 后末速度/位移更大且速度 ≤`MAX_SPEED`、机械能不增（并校验不按加速时与改动前基线逐值一致）、刹车优先于收身（`tuck+brake` 与单纯 `brake` 逐值一致）、ollie 腾空后 `tuck` 与不 `tuck` 轨迹逐值一致、`e=±1` 曲率符号与速度相关转向、空中不转向且禁止二段跳、ollie 起跳与落地、跳台与 ollie 互斥、越界重置内缩 ≥2 m 并清零速度、结束条件仅认 `z ≥ finishZ`、低速 3 秒卡死与解除、固定种子随机输入 60 s（无 NaN、速度 ≤45 m/s、机械能不增）、ollie 冲量能量有界、固定种子 120 s 固定步长循环仿真（单帧步数上限、位置越界重置、实体数量不增长）。
- `tests/mountain.test.ts`：同种子高度场/布置一致、不同种子布置不同、树石碰撞阻挡减速、PRNG 确定性、森林四分区共 600 棵（雪道边缘 22 / 近侧 196 / 中景 252 / 远景 130，54 近侧群落 + 56 中景群落 + 46 远景林线群落，`forestDensityAt`/`forestBandAt` 形成密集/稀疏/裸岩带，近侧与山脚林线纵向连续，树宽/倾斜/树种有多种变化）。
- `tests/collision.test.ts`：共享树干/树冠/岩石竖直范围与玩家胶囊偏移；树冠宽度 `width` 与倾斜 `tilt` 通过 `treeVisualWidth/treeVisualTilt` 与渲染侧共用同一夹取范围（0.7–1.3 / ±0.2 rad），写入碰撞包围半径和水平偏移，远近 LOD 使用同一碰撞约束；竖直范围外不碰；岩石与树木贴地推出减速、腾空飞越不拦截、落地后仍被阻挡；跳台高度窗口外不触发、正常触发一次并落回地表。
- `tests/input.test.ts`：键盘 `edge/weight/brake/jump/tuck` 语义、失焦清键；左右 `Shift` 映射 `tuck`、松开/失焦清空且 `S`/`↓` 仍只影响 `weight`；单摇杆 X→edge、Y→weight、死区与夹取；触屏采样（含 `tuck`）与键盘合并时 `weight` 不丢失、布尔量取或。
- `tests/touch.test.ts`：用轻量 DOM 桩直接验证 `TouchControls` 多指针 `Set` 行为（加速 + 刹车并行、同键多指）、`pointerup`/`pointercancel`/`lostpointercapture` 释放、`reset()` 与 `dispose()` 后 `readInput().tuck` 归零且 `.active` 清空、销毁后不再响应事件。
- `tests/persistence.test.ts`：v2 键格式（seed/track/tuningVersion）、同 scope 读回与跨 seed/track/tune 隔离、v1 旧键只读且不成为当前最佳、`muted` 全局独立、损坏/错误版本/不可用存储降级。
- `tests/quality.test.ts`：显式 `?quality` 最高优先级与非法值回落；mock renderer 字符串（SwiftShader/llvmpipe/software/缺失/硬件）→ 软件降档或非软件；粗指针/视口短边阈值（<720 与 =720）/`matchMedia` 缺失或抛错；`?touch=1` 不改档；三档 profile 预算（med DPR 上限 2 且无后处理、low 跳过 PMREM、阴影 90 m/2048、high 后处理、雪粒数量/尺寸逐档递增）；`style.ts` 全 sRGB hex 与 low 灯光/雾 token 齐备；`?dpr=` 解析与自适应分辨率纯函数（降档/回升阈值与上下限）。
- `tests/renderer.test.ts`：天空 Shader（顶点/片元含连续渐变、增强太阳宽晕/窄核/大气散射、2D FBM 主薄云 + 不同方向尺度的细长高空卷云、输出抖动/色调映射 include）；远景二维程序化山体（181×41 网格/间距 12.5 m、多峰确定性、坡度/海拔/太阳方向着色、几何噪声带限 λ_min ≥ 4×12.5 m、`applyDistantMountainDetailShader` 片元级岩石/雪脊细节与坡度明暗、几何索引与从后向前输出、远景参数夹取）；背景纵向锚定（视差 y≥0.95 且 <1、山体前坡行展开到 0 m 以下）与天气能见度衰减 `backdropWeatherHaze`（晴天 0、阴天薄雾、暴雪远山融入雾色）；雪面宏观着色注入（`terrainMacroNoise`/`terrainBankFactor`/`terrainRunFactor`、±8% 雪包与 +12% 两侧雪堆、局部冰面区域、法线/粗糙度扰动，Shader 注入变量）；天气全矩阵（三时间 × 三天气 × 三画质合法、low 档 dawn/dusk 也做同等间接光补偿并保留时间基色）；户外环境贴图复用实际天空 Shader（云色/太阳光晕强度与主渲染同一公式）、四向共享同一份 `distantMountainGeometry` 环状远山（按旋转实例化、按引用去重释放）与 `heightAt` 采样雪面；骑手新细节（织物法线/粗糙度可平铺、雪板金属板刃几何、压刃/落地次级跟随 `riderSecondaryMotion`、`SKIER_MATERIAL_SPECS` 环境反射强度）；`leanTarget` 符号/数值约定；`poseTargets` 直立/压刃/重心/腾空姿态参数；`polePlantDue` 过零滞回窗口与周期；雪板板身侧切分段与板头/固定器锚点；`terrainColorFactors` 多频雪包范围与「不再烘焙固定太阳方向」；程序化雪面高度场确定性、周期连续性及法线/粗糙度字节范围；雪面贴图过滤（线性 + mipmap + 各向异性）与顶点色压雪带限；山体次级山峰/裸岩噪声/局部悬崖/分层几何与天气明暗面、山体噪声带限（按列间距降频后相邻列不再逐列跳变）与背面带先绘制的索引顺序；滑痕沿运动向量插值与实例池容量推导；喷雪 Shader `smoothstep` 边界静态校验、粒子透明度衰减、扇形对称与板尾交替；跳台雪面曲面几何；四组天气预设 token 合法性与 `resolveWeatherTokens` 低/中档解析；骑手平滑造型（雪板放样截面侧切/连续上翘、顶点色涂装与法线归一；旋转体躯干/肢体、倒角背包/雪靴包围盒；PBR 材质粗糙度/金属度/清漆/绒面规格对比）。
- `tests/visual-acceptance.test.ts`：视觉验收三类——材质（贴图接缝/过滤/顶点色欠采样）、动态（60/30/15/10 FPS 滑痕连续性、喷雪对称、落地雪雾与粒子消失）、画面（山体纵深、森林分区密度、人物/雪板/跳台成形）。
- `tests/visual-diff.test.ts`：视觉差异脚本纯函数——PNG 区域检测（天空/远山、雪坡、骑手、森林独立命中）与 SSIM 识别局部结构变化；`evaluateImageComparison` 在全局均值低于阈值时仍由局部区域/SSIM 单独拦截；源码/`dist` 资源哈希确定且 `verifyBuildMeta` 可校验 `sourceHash`/`assetHash` 并报告缺失/过期构建。
- `tests/visual-review.test.ts`：高画质后处理（显示空间调色避免深蓝黑暗部、`--force-postfx` 强制软件渲染走 GTAO+Bloom、天空/远山从 GTAO 深度法线缓冲排除）；终点构图（z830 镜头沿坡下压/前移 + 终点门，z830 天空空旷改善）；远山细分/带限、森林连续林线/终点段覆盖、雪包幅度有界；`snowPackHeight` 启停固定输入轨迹对比（slalom/tuck 双输入，落差/均速/弯道半径/最大水平偏差阈值内）；`scripts/lib/metrics.mjs` 指标（空旷天空/远山边缘/雪面变化/森林连通性）可复现。
- `node scripts/visual-metrics.mjs <png...>`：输出每张截图的 `emptyUpper`（上半画面低梯度空旷占比）、`mountainEdge`（远山带边缘能量）、`snowStd`（雪面亮度标准差）、`forestGreen`/`forestRowCoverage`（侧边松林覆盖与纵向连续性），用于前后基线量化对照。
- `tests/bench-output.test.ts`：`benchVariantName`/`benchOutputRelativePath` 默认 1280×800 软件档写 `baselines/<quality>/bench.json`，非默认分辨率与 `--gpu` 自动落独立变体子目录，`--out` 可显式覆盖，避免真机/高分辨率采样覆盖仓库基线。
- `npm run smoke`（`scripts/smoke.mjs`，显式 `?quality=low&test=1`）：加载、短程输入驱动 edge 计量与距离/时间、`R` 重开、方向遥测、自然滑行到终点、v2 存档读回、重载后当前 seed 最佳成绩保持、注入 v1 旧键后的只读/不可比提示与当前最佳保持、触屏控件 DOM/指针样式与摇杆/加速/刹车/跳跃交互、加速按钮多指针（与刹车并行）及 `pointerup`/`pointercancel`/`lostpointercapture`/暂停 `reset()` 后 `.active` 清空、CDP 模拟 360×640 视口下摇杆/三个按钮/HUD 面板无重叠且按钮 ≥44 px、`test=1` 不挂 `__snowCapture`、普通模式 `__snowTest`/`__snowCapture` 均不挂载、控制台零错误；期望版本键由 `src/config.ts` 读取。
- `npm run smoke:high`（`scripts/smoke-high.mjs`，显式 `?quality=high&test=1`）：加载 + 15 个 rAF 采样断言渲染帧推进 10–20 帧 + 3–5 s 短滑行位移 >8 m（覆盖玩家移动后状态）+ 遥测/`renderer.info` 非空 + 零 error；CI 必跑，不参与主冒烟 120 s 逻辑。
- `npm run capture` / `npm run bench`：必须显式 `--quality`，基线按档写入 `baselines/<quality>/`；`capture` 支持 `--force-postfx`（软件渲染也强制走 high 档 GTAO+Bloom 完整后处理链，`capture.json` 记录 `forcePostfx`/`postfxPasses`）；`bench` 支持 `--gpu`（不加 swiftshader 参数，测真实 GPU）、`--width/--height`、`--out=<json>` 与 `BENCH_TIMEOUT_MS`（默认 180000 ms），默认 1280×800 软件档写 `baselines/<quality>/bench.json`，非默认分辨率/真机 GPU 自动落 `baselines/<quality>/<variant>/bench.json`（如 `720x1280`、`gpu`、`gpu-1920x1080`），避免覆盖基线，报告记录 `requestedGpu/width/height/software/rendererInfo/outputPath/sourceHash/buildMeta`。旧 `7287c7c` 的各档截图作为前后对照保存在 `baselines/golden/{low,high}/` 与 `baselines/golden/med/`（含 `dusk/`、`storm/`、`1024x768/`、`720x1280/` 变体）；`baselines/med/` 已用当前 HEAD（`857ccba`，工作树源码 `sourceHash` 记录在 `capture.json`）重新生成根目录及 `dusk`/`storm`/`1024x768`/`720x1280` 五组各 7 张 PNG（5 个沿程机位 + 滑行回放 `replay-carve-mid`/`replay-carve`）。
- `npm run visual:diff -- --quality=... [--variant=...] --capture`：`--capture` 不再传 `--no-build`，会自动执行 `vite build` 并在捕获后校验 `dist/build-meta.json` 的 Git 提交、源码内容 SHA-256（`sourceHash`）与 `dist` 资源哈希（`assetHash`）一致，同时把实际捕获的 `sourceHash/forcePostfx/postfxPasses/gtaoBackdropMasked` 写入报告 `captureInfo`；`--force-postfx` 若未实际启用 GTAO+Bloom 或未排除天空/远山 AO 则 `capture` 直接失败；与基线逐像素比较（PNG 自行解码：RGBA 8-bit / 5 种行滤波 / `inflateSync`），默认阈值 `meanAbsDiff ≤ 6/255` 且 `changedRatio ≤ 20%`（单通道差 > 24），`evaluateImageComparison` 新增区域独立检测（天空/远山、雪坡、骑手、森林，区域 mean ≤ 8/255、区域 changedRatio ≤ 35%、区域 SSIM ≥ 0.9，可 `--max-region-mean`/`--max-region-changed`/`--min-ssim` 调整，局部超限即使全图均值合格也失败）；`--save-golden` 将当前基线快照到 `baselines/golden/<quality>/<variant>`（已存在则保留历史，需 `--force-golden` 覆盖），`--compare-golden` 额外输出实际截图相对历史黄金基线的前后差异/SSIM 指标；`--force-postfx` 重捕获时强制覆盖 high 档完整后处理路径；`--strict-build` 在 `--actual-dir` 模式下也强制校验当前 `dist/build-meta.json`（Git 提交/`sourceHash`/`assetHash`）；`--report=<json>` 含阈值、构建元数据、SSIM、区域结果与可选 golden 段；`--self-test` 做 1×1 PNG 解码/区域/SSIM 自检；`--actual-dir=` 可指定已捕获目录跳过重捕获。
- 性能结论按 `docs/perf-checklist.md` 记录，swiftshader 数值不代表真机帧率。
- 无头软件渲染器较慢的机器上，主冒烟「自然滑行到终点」可能超过单步等待默认 120 s（本机 swiftshader 约需 150 s，整脚本约 3–4 分钟）：`SMOKE_TIMEOUT_MS` 调整单步等待上限，`SMOKE_WATCHDOG_MS` 调整总超时（默认 300 s，示例 `SMOKE_TIMEOUT_MS=420000 SMOKE_WATCHDOG_MS=420000 npm run smoke`）；`smoke:high` 同样支持 `SMOKE_WATCHDOG_MS`。属环境耗时而非功能回归。
- 非阻断人工/升级项：性能按 `docs/perf-checklist.md` 人工/bench 执行；Playwright 迁移方案见 `docs/e2e-plan.md`，均不纳入首期自动阻断。

说明：60 s 能量不增测试使用换刃/重心/刹车随机输入，不含主动 ollie 或跳台，因为起跳冲量与跳台加成属于有意注入的外部机械能；另设用例验证 ollie 能量增量有界，避免“永动机”。独立加速（`tuck`）只缩减既有二次阻力、不向速度注入增量，并已有独立用例断言 5 s 收身直滑的机械能不增、速度不超上限；`S`/`↓` 加速与慢速撑杖仍未实现。

## 文档

- `docs/reference-notes.md`：Gate 0 实测/镜像实证、推断与本片段自定的分栏记录，含未确认项。
- `docs/plan-baseline.md`：现有代码基线、最小切片改动清单、保留语义、升级项与验收对照。
- `docs/e2e-plan.md`：浏览器冒烟载体、测试模式参数、无网络降级与 Playwright 升级计划。
- `docs/perf-checklist.md`：人工性能采样协议、自动基准（含 Git SHA）与截图差异检测说明。
- `docs/graphics-improvement-plan.md`：画面改进方案与各轮（含专家意见 3 / E20）落实与验证记录。

## 资源来源与合规

- 依赖：`three`（WebGL 渲染）、`vite`、`typescript`、`@types/node`、`@types/three`，均来自 npm 公共仓库并锁定在 `package-lock.json`。
- 地形、树、石、跳台、骑手几何体、HUD 与页面样式全部由本项目代码生成或手写。
- 不加载任何外部模型、贴图、字体、音频、CDN 或在线资源；无远程请求；favicon 使用内联 `data:` 占位避免额外网络请求。
- 未使用、未下载、未内置任何原版游戏代码、数据、地名、美术、音频、Logo 或标题。

## 已知风险与未解决分歧

- Gate 0 第一轮只能静态读取 B 站壳页标题；第二轮定位到官方 iframe（v1.6.58）并读取静态 DOM 帮助，确认 `A/D`、`W/S`、`C`、`空格`、触屏拖动/按钮、`Shift`/`↓S` 压低加速、`V` 视角与自由环顾、`#seed-编号`/每日山、跳台路线 45/30/25 评分等；公开镜像补充了 on-foot 步行/奔跑、`F` 上下板与 `Realistic riding`/`Ragdoll falls` 选项（版本是否与官方同版未证实）。仍未实证：S 在重心/加速间的上下文优先级、加速收益曲线、失败/摔倒阈值与流程、跳台是否实体坡面；这些按 `docs/reference-notes.md` 标注，未确认项只进入升级项。
- 三维碰撞几何与渲染共用常量，但树冠为圆锥体、岩石为带旋转椭球，物理使用竖直范围 + 水平包围半径的保守近似；可能比视觉略早擦碰。调整这些常量会改变手感，需要同步跑单测与冒烟。
- 无头 swiftshader 冒烟只验证功能与可重复性，不代表真实 GPU 帧率；真实设备性能按人工清单另行记录，移动端触屏手感仍需真机确认。
- 存档版本化后，v1 旧成绩默认视为历史版本、不参与当前最佳比较，需在 UI 中向用户明示（HUD 已显示不可比提示）；修改 `RULESET_VERSION` 后同 seed 旧 v2 成绩也会因键变化而不再显示，符合预期但需在发版说明中提示。本次因收身加速升至 `RULESET_VERSION = 3`（键 `tune=3`），旧 `tune=2` 最佳成绩不再显示，未做 tune 历史提示。
- 低多边形程序化画面与原版写实 DEM/多山雪场（吉克普林、87 条雪道与 10 条索道等第三方摘要描述）差距较大，属于定位内的明确取舍；未实现项见差异表。
- 官方 v1.6.58 帮助确认存在骑行压低加速（`Shift`/`↓S`/触屏加速）；本片段已用 `Shift` 与触屏加速按钮实现有界收身减阻（`TUCK_DRAG_FACTOR = 0.75`），不直接注入速度，`↓S` 加速与慢速撑杖待定。5 s 直滑的加速收益约 1–3 m/s，属可感知但不夸张；若试玩后觉得过弱/过强，调整 `TUCK_DRAG_FACTOR` 需再次递增 `RULESET_VERSION` 以隔离旧成绩。
- 默认起点带 8 m/s 初始滑行速度以跨过平坦出发平台；若在平台区故意冲出边界，重置会按契约速度清零，此时需按 `R` 重新开始。
- 软件渲染器检测依赖浏览器暴露的渲染器字符串：隐私模式/掩码字符串可能失效导致真实设备未自动降档；单测只覆盖字符串映射，真机覆盖有限，必要时手动 `?quality=low` 兜底。自动降档只覆盖粗指针与短边阈值，不给“强 GPU 自动 high”（high 仅显式）。
- **视觉验收范围有限**：已生成并逐张检查 `baselines/{low,med,high}/` 的 7 张 PNG（5 个沿程机位 + 2 张滑行回放，1280×800 swiftshader，2026-12-22 用提交 `7287c7c` 最新构建重新生成）及 med 的黄昏/暴雪/1024×768/720×1280 变体各 7 张；`visual:diff --capture` 复跑 49 张全部在阈值内（`mean≤6/255`、`changed≤20%`）。已修复 E20 期间发现的背景问题：三层山脊背面雾色带遮挡天空 Shader、相机下降后山体相对抬升导致后段出现水平雾色横带与浮空山体（改为背景纵向锚定 + 山体前坡行向下展开 + 裙边与天空地平线融合），以及暴雪时背景山体过清晰（新增天气能见度衰减）。残余风险：未在真机 GPU/其他分辨率人工复核；low 无 PMREM，陡坡机位（z≈830）雪面仍比 med 略暗约 10–13/255；`visual:diff` 阈值对不同 GPU 驱动的浮点差异可能偏紧，必要时用 `--max-mean/--max-changed` 调整。
- high 短冒烟在 swiftshader 下需编译 PMREM/阴影/后处理与 composer：N=15 的 rAF 采样稳定落在 10–20 帧区间；短滑行在软件渲染器下按帧钳制推进，墙钟耗时可能略超 5 s；总超时默认 300 s，可用 `SMOKE_WATCHDOG_MS` 调整；`smoke:high` 不参与主冒烟终点逻辑。
- 性能度量口径：swiftshader 下 `gl.finish()` 计入 GPU 完成时间；真机 `gl.finish()` 仅结束提交/同步，优先 `EXT_disjoint_timer_query_webgl2`，降级用 rAF p95 + `renderer.info`；`baselines/<quality>/bench.json` 记录上述字段，不把无头数值当作真机帧率结论。
- 未解决阻断性分歧：无。若后续更偏向轻量 2D 或其他类型，应显式修改文档与契约。
