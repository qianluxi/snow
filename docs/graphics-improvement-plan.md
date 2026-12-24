# 画面改进方案：B 站 hemu-ski 风格学习（仅方案，不落码）

> 文档日期：2026-12-21
> 状态：**方案文档**。本次只新增本文件，未改动任何游戏源码、资源、配置或测试。
> 适用仓库：`F:\PyProjects\race\snow`
> 说明：任务方案里“pygame / canvas 2D / sprite 帧动画”的示例假设**不适用于本仓库**；实测技术栈为 **Vite + TypeScript + Three.js（WebGL）**，详见第 1 节。

---

## 0. 参考来源与可信度声明

本次通过 `webfetch` 访问 B 站 hemu-ski 页面时，只返回了页面标题「禾木滑雪模拟器」，**没有可用的视觉内容（截图、配色、模型、粒子、UI 样式均不可见）**。因此：

| 标记 | 含义 | 本文用法 |
|---|---|---|
| **实证转引** | 来自本仓库 `docs/reference-notes.md` 已记录的官方 iframe 静态 DOM 文案（功能/文案层面，非本次直接观察，且不含视觉参数） | 只用于“功能方向可借鉴”，不写成视觉事实 |
| **通用惯例推断** | 依据低多边形/扁平风滑雪小游戏的通用做法归纳（**未实地观察该页视觉**） | 所有具体色值、数量、速度均为**本方案建议值**，不是原页实测值 |
| **本仓库事实** | 本次实际读取源码/执行命令得到的证据 | 问题清单与现状的依据 |

**不会编造**：原页面的具体配色、角色造型、粒子数量、山体样式、镜头参数。方案中所有数值均标注为“建议/起调值”，实施时以本仓库截图对比为准。

---

## 1. 现状盘点（本次实际检查）

### 1.1 仓库状态与检查命令

| 检查 | 命令/方式 | 结果 |
|---|---|---|
| 项目结构 | `Get-ChildItem -Recurse -File` | 单页 Vite 应用：`src/`、`scripts/`、`tests/`、`docs/`、`baselines/`、`dist/`、`node_modules/`；根目录有 `index.html`、`package.json`、`vite.config.ts`、`README.md` 等 |
| Git 状态 | `git status --porcelain` / `git log --oneline -5` | `fatal: not a git repository (or any of the parent directories): .git`；**本目录不是 git 仓库**，无法用 `git status` 作为改动判据 |
| 内容搜索 | 内置 Grep 工具（`rg` 命令在本机不可用） | 见下文各项证据 |
| 外部参考 | `webfetch` 页面标题 | 仅返回「禾木滑雪模拟器」，无视觉信息 |
| 运行/浏览器 | **未执行** | 按约束未启动 dev server、浏览器、截图或任何常驻进程 |

### 1.2 技术栈与入口

- 依赖：`three ^0.180.0`、`vite ^7.0.0`、`typescript ^5.9.0`（`package.json:18-25`）。脚本有 `dev/build/preview/typecheck/test/smoke/smoke:high/capture/bench`（`package.json:7-16`）。
- 入口：`index.html:343-345` 挂载 `#app` 与 `#hud-root`，加载 `src/main.ts`；Vite 配置 `base: "./"`、`127.0.0.1:5173`（`vite.config.ts:3-11`）。
- `src/main.ts:59-61` 创建世界、`Renderer`、`Hud`、`TouchControls`；渲染循环在 `src/main.ts:130-191`，`renderer.render(state, dt, now / 1000)` 位于 `src/main.ts:189`。
- 项目自述定位为“本地可运行的低多边形 3D 滑雪小游戏”，且不加载任何外部模型/贴图/字体/音频（`README.md:3`、`README.md:163-166`）。

### 1.3 渲染管线一览（代码事实）

| 环节 | 当前实现 | 证据 |
|---|---|---|
| 渲染器 | `WebGLRenderer({ antialias: !profile.postprocess })`，sRGB 输出、`NeutralToneMapping`、曝光 1.0 | `src/view/renderer.ts:240-245`、`src/style.ts:111-113` |
| 画质档 | low / med / high 三档；DPR 上限 1/2/2；low 无阴影、无 PMREM、无后处理；med 无后处理；high 有 composer；粗指针或短边 <720 默认 low，high 只能显式 `?quality=high` | `src/quality.ts:39-80`、`src/quality.ts:118-139` |
| 相机 | `PerspectiveCamera(62, aspect, 0.1, 900)`；跟随偏移 `camX = x - 1.9`、`camZ = z - 10.5`，高度 `y + 5.6 + speed*0.045`，FOV 随速度 62→73 | `src/view/renderer.ts:266`、`src/view/renderer.ts:828-863` |
| 天空/雾 | 半径 600 的球体，顶点色一次性烘成“地平线 #b8d7ee → 天顶 #4f86c6”渐变；线性雾 60–340，背景=雾色 | `src/view/renderer.ts:387-421`、`src/view/renderer.ts:261-264`、`src/style.ts:15-18`、`src/style.ts:84-86` |
| 光照/阴影 | 半球光 + 太阳方向光（#fff4e2，强度 2.0）+ 补光（#9fc4e8，0.25）；med/high 使用 `RoomEnvironment` PMREM（强度 0.25）；方向光阴影正交盒 90 m、2048 贴图、PCFSoft、跟随玩家 | `src/view/renderer.ts:31`、`src/view/renderer.ts:268-308`、`src/view/renderer.ts:805-812`、`src/style.ts:76-90` |
| 地形 | 程序网格：x∈[-170,170]、z∈[-40,1400]、步长 2 m；每顶点按 `heightAt` 与 `normalAt` 计算**顶点色**，仅一个正弦 `ripple` 混合亮/暗雪色与岩石色；`MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.94 })` | `src/view/renderer.ts:25-29`、`src/view/renderer.ts:450-516` |
| 物件 | 树 190 次尝试（`InstancedMesh` 6 边锥体 + 可选顶锥 + 5 边树干）；岩石 72 次尝试（`IcosahedronGeometry(1,0)` 实例 + 可选雪帽）；旗门为等距盒体；跳台为盒体组合，倾角固定 -0.24 | `src/world/mountain.ts:54-98`、`src/view/renderer.ts:518-691` |
| 角色 | 纯盒体 + 1 个 `IcosahedronGeometry(0.31,1)` 头盔，约 30 个 `Mesh`；无骨骼/无部件分组动画 | `src/view/renderer.ts:693-767` |
| 角色动画 | 仅 `playerBody.rotation.z = damp(…, edge*0.28, 10, 1/60)` 与 `scale.y` 小幅蹲缩；阻尼步长写死 `1/60`，不读帧 dt | `src/view/renderer.ts:101-103`、`src/view/renderer.ts:769-783` |
| 雪粒 | 全局环境落雪 `THREE.Points`：low/med/high = 260/520/900 个，世界尺寸 0.2/0.23/0.24，32px 程序径向渐变贴图；随玩家移动的局部体积 ±45~50 m、y<28 循环下落 + 正弦摆动 | `src/view/renderer.ts:72-92`、`src/view/renderer.ts:328-354`、`src/view/renderer.ts:785-803`、`src/quality.ts:50-51`、`src/quality.ts:64-65`、`src/quality.ts:78-79` |
| 玩家阴影 | med/high 有实时阴影；所有档都有贴地椭圆 blob 阴影（随离地高度缩小淡出） | `src/view/renderer.ts:423-438`、`src/view/renderer.ts:814-826` |
| 后处理 | 仅 high：`EffectComposer` + `RenderPass` + `OutputPass`，RT `samples: 4`；无 bloom / AO / 调色 / 暗角 / 速度线 | `src/view/renderer.ts:356-366` |
| 循环 | 物理固定 1/120 s、每帧最多 8 步；`FixedLoop.frame` 返回 `alpha`，但调用方丢弃，不做渲染插值 | `src/config.ts:1-3`、`src/core/loop.ts:39-62`、`src/main.ts:168`、`README.md:90`、`README.md:133` |
| HUD | DOM/CSS：圆角半透明面板、backdrop-filter、系统字体；提示区在底部固定 3 行；提示文案**未列出 Shift 加速**（Shift 实际已绑定 `getTuck`） | `index.html:26`、`index.html:45-51`、`src/ui/hud.ts:50-84`、`src/input.ts:113-115`、`src/input.ts:134-150` |

### 1.4 资源盘点

- 仓库内**没有** `public`、`assets` 资源目录；未发现被引用的外部图片、模型、字体、音频（经目录列举与 Grep 检查；`README.md:163-166` 亦声明不加载外部资源）。
- 仅有的位图是 `baselines` 目录下 low/med/high × 5 机位的验收 PNG（由 `scripts/capture.mjs` 生成：`scripts/capture.mjs:8-14`、`scripts/capture.mjs:42-60`）。
- 运行时生成的资源只有：雪粒 32×32 渐变 `CanvasTexture`（`src/view/renderer.ts:72-92`）与 `RoomEnvironment` PMREM（`src/view/renderer.ts:296-303`）。
- 结论：**画面完全依赖程序化几何 + 顶点色 + 少量灯光/雾**，没有任何表面贴图细节，这是“粗糙感”的结构性来源之一。

### 1.5 已有验收能力与已知边界

- 自动验证：`npm test`、`npm run typecheck`、`npm run smoke`、`npm run smoke:high`（`package.json:8-15`）；视觉捕获 `node scripts/capture.mjs --quality=low|med|high`（质量参数必须显式传，`scripts/lib/cdp.mjs:28-39`），基准/性能 `node scripts/bench.mjs --quality=…`。
- 捕获机位固定 5 个（z≈20/140/350/760/830），输出到 `baselines`（`scripts/capture.mjs:8-14`）；注意 `__snowCapture` 是**单姿态快照**，不会回放滑行历史，因此依赖运动历史的刻痕/喷雪只能人工游玩验收（`src/view/renderer.ts:916-996`）。
- 现有视觉验收全部在 swiftshader + 1280×800 完成；未覆盖真机 GPU 与其他分辨率；low 档在 z≈830 陡坡比 med 暗约 10–13/255（`README.md:178`）。

### 1.6 第二轮复核新增证据（本次实际验证）

- **地形与相机高度**（`node --input-type=module` 直接导入 `src/sim/heightfield.ts` 计算）：`heightAt(0,20)=0.0`、`heightAt(0,830)=-349.2`、`heightAt(0,1400)=-652.4`；按 `src/view/renderer.ts:830-836` 的公式，起点相机高度约 5.6 m、终点约 -338.1 m。这解释了为什么“固定世界坐标的远山”从起点到终点仰角会大幅变化，P1-3 因此改为**相机相对的背景山脊带**。
- **雾因子估算**：线性雾 60–340（`src/style.ts:84-86`），横向 170 m 处雾因子约 0.393；终点附近相机 x 可达约 ±67 m（`src/sim/ski.ts:142-146`、`src/sim/heightfield.ts:78-81`），按 244 m 视线距离雾因子约 0.657，仍有约 34% 地形颜色残留，侧向收边有必要。
- **光照方向**：`SUN_OFFSET = (-70,140,-50)`（`src/view/renderer.ts:31`）相对沿 +z 滑行方向位于**身后左侧**；因此不在前方天空放太阳圆盘（会与受光方向矛盾），P1-3 改为地平线暖色渐变带。
- **low/med 灯光 token 对比**：low 的 `hemiIntensity 1.75 / sunIntensity 2.25 / fillIntensity 1.15` 本已高于 med 的 `0.85 / 2.0 / 0.25`（`src/style.ts:97-108` 对 `src/style.ts:76-87`），low 偏暗主因是缺 PMREM（`src/quality.ts:42,56`）；P0-4 的校准方向必须是把 low **提亮**而非压低。
- **后备模块可用性**：`node_modules/three/examples/jsm/postprocessing/` 已包含 `UnrealBloomPass.js`、`GTAOPass.js`、`SSAOPass.js`、`SMAAPass.js`、`FXAAPass.js`、`ShaderPass.js`、`OutputPass.js`，P1-6/P2-3 不需新增 npm 依赖。
- **测试约束**：`tests/quality.test.ts:135-157` 断言 med/high `shadowRange === 90`、low `dprCap === 1`、med/high `dprCap === 2`、med/high `postprocess` 分别为 false/true、`snowCount/snowSize` 逐档递增；改动 `QualityProfile` 字段或雪粒尺寸顺序时必须同步更新该测试与 `README.md`。`tests/renderer.test.ts:10` 锁定 `leanTarget(1) === 0.28`。
- **冒烟选择器**：`scripts/smoke.mjs:398-417` 断言 `.touch-controls` 及 `.touch-stick` 等触屏控件、`pointer-events`/`touch-action`；没有断言 `.hud-hint` 文案（Grep 未命中），所以 P0-6 改提示文案风险低，但不得改 `.touch-*` 结构。
- **落地检测字段**：`landings` 只在实际腾空 `airTime > 0.08` 着陆时递增（`src/sim/ski.ts:181-189`），随后 `airTime` 清零；P0-3/P1-2 的“落地”触发应比较帧间 `state.landings` 变化，而不是直接读 `airTime`。
- **交付方式限制**：`__snowCapture` 为单姿态快照（`src/view/renderer.ts:916-996`，每次 `snapCamera()` 后同步渲染），不能验证轨迹/粒子历史；刻痕与喷雪必须人工游玩或后续专门加录制钩子验证。

---

## 2. 问题清单（画面为什么“粗糙”）

> 每条至少一个真实文件位置。优先级列指向第 4 节方案项。

| 编号 | 问题 | 代码证据 | 造成的视觉后果 | 改进项 |
|---|---|---|---|---|
| R1 | **表面无任何贴图细节**：无 normal/roughness/bump 贴图，材质参数恒定 | `src/view/renderer.ts:72-92`、`src/view/renderer.ts:296-303`、`src/view/renderer.ts:506-511`（Grep 无 TextureLoader/GLTFLoader/normalMap/roughnessMap） | 雪面像纯色塑料板，近景没有颗粒、波纹、高光变化 | P2-2 |
| R2 | **雪面颜色只用单频正弦 + 坡度三档混合** | `src/view/renderer.ts:474-479`（`ripple` 只有一个 `sin(x*0.08+z*0.05)`）、`src/view/renderer.ts:506-511` | 明暗呈规则条带，缺乏雪包的随机起伏与迎光/背光方向感 | P0-1 |
| R3 | **远景只有天空渐变**：无远山剪影、无云、无太阳/光晕；天空球顶点色是静态烘死的 | `src/view/renderer.ts:387-421`（无其他远景网格）；`src/style.ts:15-18` | 地平线空旷、像测试场景；镜头一抬就没有“雪场/山谷”空间层次 | P1-3 |
| R4 | **地形侧向边界可能露出**：地形 x 仅 ±170 m，雾远端 340 m；横向 170 m 雾因子仅 (170-60)/(340-60)≈0.393；考虑终点附近相机 x 可偏到约 ±67 m（`src/sim/ski.ts:142-146`），244 m 视线距离处雾因子约 0.657，仍有约 34% 地形色残留 | `src/view/renderer.ts:25-29`、`src/view/renderer.ts:266`、`src/style.ts:84-86`、`src/sim/ski.ts:142-146` | 侧向视角下可能看到地形“切割边”与纯雾色背景的硬过渡（数值推断，未目视确认） | P1-3（背景带 + 侧向收边） |
| R5 | **没有滑行刻痕**：Grep `Trail/track/carv` 只命中 `addTrailMarkers`，那是静态旗门杆，不是雪面轨迹 | `src/view/renderer.ts:314`、`src/view/renderer.ts:518-541` | 换刃、横滑、刹车后雪面毫无变化，缺少滑雪最核心的反馈与速度感 | P1-1 |
| R6 | **粒子只有环境落雪**：没有转弯喷雪、刹车雪雾、落地雪爆、速度线；落雪仅在局部体积循环下落并绕玩家 | `src/view/renderer.ts:328-354`、`src/view/renderer.ts:785-803` | 高速转弯/起跳落地没有“扬雪”的冲击力；雪粒近镜头无淡出，可能变成大白斑（代码推断：`PointsMaterial` 常透明度 0.85、世界尺寸约 0.2 m、无逐粒淡出/近裁淡出） | P1-2、P0-5 |
| R7 | **角色是刚体摆件**：仅整体绕 z 倾斜（最大 0.28 rad≈16°）与 y 轴缩放 0.08；无压刃、反弓、撑杖、腾空姿态；阻尼用固定 1/60 不随帧率 | `src/view/renderer.ts:693-767`、`src/view/renderer.ts:769-783`、`tests/renderer.test.ts:5-11` | 身体像一块斜着的方盒，转弯只看到整体侧倒，没有运动员的重心变化；高刷/掉帧下动画速度不一致 | P0-2、P2-1 |
| R8 | **相机只有一个硬编码跟随位**：无速度侧倾、无落地压缩、无转向预判偏移（仅速度 FOV 变化） | `src/view/renderer.ts:828-863` | 转弯/落地画面没有重量感，镜头永远“端着” | P0-3 |
| R9 | **画质低档落差大，而移动端默认低档**：low 关掉阴影/PMREM/后处理/物件细节，像素比上限 1，且 low 陡坡雪面比 med 暗约 10–13/255 | `src/quality.ts:39-52`、`src/quality.ts:118-131`、`src/style.ts:97-108`、`README.md:178` | 手机/粗指针用户看到的是最弱的雪面明暗与最简单的树石，第一印象更“粗” | P0-4 |
| R10 | **阴影/接触感有上限**：实时阴影仅 med/high，正交盒 90 m、2048 贴图（约 4.4 cm/texel）；低档只有玩家 blob 阴影；无 AO | `src/view/renderer.ts:274-290`、`src/view/renderer.ts:423-438`、`src/quality.ts:42` | 树根、岩石、跳台与雪面接触处发飘，坡面起伏缺少自阴影层次 | P2-3、P1-4 |
| R11 | **后处理几乎为空**：high 只有 RenderPass+OutputPass；med/low 无后处理，且 `antialias` 仅在不走 composer 时开启 | `src/view/renderer.ts:240`、`src/view/renderer.ts:356-366` | 没有高光泛光、没有接触阴影/调色，画面显得“平、干、塑料” | P1-6、P2-3 |
| R12 | **物件重复与可读性弱**：旗门每 40 m 一对完全相同的盒杆；树是 6 边圆锥（低档连顶锥都关闭）；跳台是同样的橙色盒体、无入口标识；旗面不会动 | `src/view/renderer.ts:518-541`、`src/view/renderer.ts:543-606`、`src/view/renderer.ts:608-659`、`src/view/renderer.ts:661-691`、`src/quality.ts:49` | 赛道缺少节奏与地标，远处跳台/旗门不醒目，树石像同模复制 | P1-4 |
| R13 | **模拟与渲染不同步**：`FixedLoop.frame` 已返回 `alpha`，调用方丢弃；渲染直接用最新物理状态 | `src/core/loop.ts:60-61`、`src/main.ts:168`、`src/main.ts:189`、`README.md:133` | 高刷新率屏幕上 120 Hz 物理与 rAF 相位不一致，角色/相机可能出现轻微抖动或顿挫 | P1-5 |
| R14 | **HUD 信息文案有遗漏、提示块偏重**：底部提示固定 3 行且不含已实现的 Shift 加速；窄屏靠 `transform: scale(0.68)` 整体缩小；系统字体无等宽数字 | `src/ui/hud.ts:75-80`、`index.html:124-135`、`index.html:297-339`、`index.html:26` | HUD 抢走底部视觉重心，操作提示与实际按键不一致 | P0-6、P2-5 |

---

## 3. 参考页面学习点对照表

> 可信度说明见第 0 节：本次未能取得参考页视觉内容；第 2 列凡“通用惯例推断”均为视觉做法归纳，不是对原页的实测描述。

| # | 参考点 | 来源与可信度 | 本仓库现状 | 可执行改法（含起调参数） | 对应方案项 |
|---|---|---|---|---|---|
| 1 | 低多边形 + 柔和雪色板、冷阴影暖高光 | **通用惯例推断**（未实地观察） | 已有 `STYLE` 色板与 NeutralToneMapping（`src/style.ts:13-56`、`src/view/renderer.ts:244`），但雪面色阶与方向感不足 | 雪亮 `#eef6fc`、雪暗 `#b9d5e9` 保留；新增迎光项与三频雪包噪声；岩色 `#6f879f` 仅陡坡混入 | P0-1 |
| 2 | 层叠远山剪影 + 雾化地平线 | **通用惯例推断** | 仅单层地形（x±170、z≤1400）+ 线性雾 + 纯渐变天空（`src/view/renderer.ts:25-29`、`src/view/renderer.ts:387-421`） | 相机相对的 3 层背景山脊带（近/中/远预混色 `#8fb0cd` / `#a4c1da` / `#b3cfe4`，`fog:false`、先画不写深度）+ 地平线暖色渐变带 + 地形侧向 90 m 收边；不改相机 far、不放与光照矛盾的太阳圆盘 | P1-3 |
| 3 | 雪地刻滑沟槽（转弯留下两道痕） | **通用惯例推断**（刻滑主题核心反馈） | 无任何雪面轨迹（Grep 仅命中旗门函数 `src/view/renderer.ts:518-541`） | 实例化双条带轨迹池：每 0.9 m 落一段、宽 `0.10+0.14·|edge|` m、8–10 s 淡出、256 段环形复用 | P1-1 |
| 4 | 转弯/落地喷雪与速度感 | **通用惯例推断** | 只有环境落雪 260–900 粒（`src/view/renderer.ts:328-354`、`src/quality.ts:50-79`） | 独立粒子池 192 粒：按 `speed·|edge|` 发射，落地时爆发 28 粒，生命 0.35–0.7 s | P1-2 |
| 5 | 角色压刃、收身、腾空姿态；换装与双板/单板差异 | 功能层面为**实证转引**（`docs/reference-notes.md:25` 列出换装/头盔/雪服/雪板皮肤、双板/单板）；视觉姿态为**通用惯例推断** | 方盒刚体，只有整体倾斜与蹲缩；配色 token 已集中在 `src/style.ts:39-50` | 先做姿态参数（P0-2），再做部件化姿态（P2-1）；换色复用 `STYLE` token，不引入外部模型 | P0-2、P2-1 |
| 6 | 环境/时段/天气（晴、晨昏、降雪） | **实证转引**（`docs/reference-notes.md:25` 记录参考页有“环境/时段/天气”入口）；具体画面为**通用惯例推断** | 单一光照/雾/天空，无天气或时段变化（`src/view/renderer.ts:261-308`） | 在 `style.ts` 增 4 组时段预设（day/dusk/dawn/snow），插值天空/雾/三盏灯；雪天只改粒子透明度/尺寸与雾距，不重建几何 | P2-4 |
| 7 | 圆润半透明 HUD、超大速度数字 | **通用惯例推断**（现有 HUD 已具备圆角+毛玻璃：`index.html:45-51`） | HUD 已是圆角半透明；提示区 3 行、缺 Shift、数字非等宽 | 提示压成 1 行 + 8 s 自动折叠；数字 `font-variant-numeric: tabular-nums`；补 `Shift 加速` | P0-6、P2-5 |
| 8 | 视角切换/自由环顾/拍照 | **实证转引**（`docs/reference-notes.md:12` 记录参考页 V 视角与右键环顾，`docs/reference-notes.md:25` 记录拍照入口） | 固定跟随相机；已有 `captureFrame` 可按任意宽高出图（`src/view/renderer.ts:916-996`） | **本画面方案不实现自由视角**（属交互范围）；仅留可选扩展：拍照复用 `captureFrame` 以 2× 视口输出 | P2-5（可选） |

**明确不采纳/不编造的“参考点”**：原页面的真实主色值、角色模型风格、山脉轮廓、UI 布局像素参数、粒子数量、是否使用写实贴图——本次均无可靠视觉证据，不写入方案，也不作为目标承诺。

---

## 4. 分阶段改进项

> 约定：每项给出「文件 + 改法 + 参数 + 预期视觉 + 验证」。参数均为**起调建议值**，实施后按 `baselines` 对比微调；**验证均为后续实现时的人工/脚本流程，不是本次执行结果**。

### P0：低成本、高收益（单项 1 个文件内的局部小改）

#### P0-1 雪面多频起伏 + 迎光/背光方向明暗
- **文件**：`src/view/renderer.ts`（`buildTerrain`，`src/view/renderer.ts:450-516`）
- **改法**：把单一 `ripple` 正弦（474 行）换成 3 频叠加，并用 `SUN_OFFSET`（`src/view/renderer.ts:31`）方向与 `normalAt` 求迎光项，重映射明暗混合系数；色 token 不变。
- **参数**：
  - `ripple = 0.50 + 0.50 * (0.55*sin(x*0.08 + z*0.05) + 0.30*sin(x*0.21 - z*0.13) + 0.15*sin(z*0.37 + x*0.19))`
  - `sunDir = normalize(-70, 140, -50)`；`facing = clamp(nx*sunDir.x + ny*sunDir.y + nz*sunDir.z, 0, 1)`
  - `mix = clamp(0.30 + 0.55*ripple + 0.15*facing - 0.15*steep, 0, 1)`；其余 `snowLight/snowShade/rockTint` 沿用 `#eef6fc / #b9d5e9 / #6f879f`
- **预期视觉**：雪面出现不规则雪包明暗，迎光坡偏亮白、背光坡偏淡蓝，规则条带消失。
- **验证**：实现后 `npm run typecheck`；`node scripts/capture.mjs --quality=med` 对比 `baselines` 中 z≈140、z≈350 机位（人工观察纹理是否自然、无摩尔纹）；不纳入 CI 判定。

#### P0-2 骑手姿态参数化（不改模型结构）
- **文件**：`src/view/renderer.ts`（`updatePlayer` 769-783 行、`updateFrame` 866-871 行）
- **改法**：`updatePlayer(state, dt)` 接收真实 `dt`；删除写死的 `1/60` 阻尼步长；在现有 `leanTarget` 基础上增加俯仰/收身目标，不改 `leanTarget` 返回值以免破坏 `tests/renderer.test.ts:10` 的 0.28 断言。
- **参数**：
  - 倾角：`targetLean = leanTarget(state.edge) * 1.5`（最大 0.42 rad ≈ 24°），`damp(…, 12, dt)`
  - 收身：`targetScaleY = state.grounded ? 1 - Math.max(0, state.weight)*0.10 - Math.abs(state.edge)*0.04 : 1.03`，`damp(…, 10, dt)`
  - 俯仰：`targetPitch = state.grounded ? 0.06 + 0.10*Math.max(0, state.weight) : -0.15`，`damp(…, 8, dt)`，作用在 `playerBody.rotation.x`
- **预期视觉**：压刃更深，按压重心时下蹲、腾空时收身后仰；高刷与低帧下姿态速度一致。
- **快照兼容**：`snapPose` 分支目前只写 `rotation.z` 与 `scale.y`（`src/view/renderer.ts:775-778`），新增俯仰时必须同步 snap `playerBody.rotation.x`，否则 `__snowCapture` 与捕获基线会残留旧姿态。
- **验证**：`npm test`（现有 `tests/renderer.test.ts` 不受影响）、`npm run smoke`；人工运行普通模式观察 A/D、W/S、Space 的姿态变化。

#### P0-3 相机侧倾与落地压缩回弹
- **文件**：`src/view/renderer.ts`（`updateCamera` 828-863 行、`snapCamera` 371-374 行）
- **改法**：新增 `camRoll`、`camDip`、`lastLandings`、`prevAirTime` 字段；`camera.lookAt` 之后调用 `camera.rotateZ(camRoll)` 叠加滚转；每帧比较 `state.landings`（只在腾空 `airTime>0.08` 着陆时递增，`src/sim/ski.ts:181-189`）：递增即判定一次落地，用上一帧记录的 `prevAirTime` 计算下沉量，再阻尼回零并叠加到相机 y（保留现有地面高度下限钳制）。`snapCamera()` 中把 `camRoll/camDip` 清零并把 `lastLandings` 同步为当前 `state.landings`，避免 `__snowCapture` 快照带入历史回弹。
- **参数**：
  - 滚转：`rollTarget = state.grounded ? -state.edge*0.045 : -state.edge*0.02`（最大约 ±2.6°），`damp(camRoll, rollTarget, 4, dt)`
  - 落地：`camDip = min(0.22, 0.08 + prevAirTime*0.12)`，`damp(camDip, 0, 6, dt)`；`camPos.y -= camDip`
  - 每帧末 `prevAirTime = state.airTime`（快照模式置 0）
- **预期视觉**：入弯时地平线轻微侧倾，落地有“砸下去再回弹”的重量感；现有速度 FOV 拉伸保留。
- **验证**：`npm run typecheck`、`npm run smoke`；人工从跳台落地观察有无眩晕或过冲；`node scripts/capture.mjs --quality=med` 复查 z≈760（腾空）与 z≈830（落地后）无姿态残留。

#### P0-4 low 档雪面明暗校准（移动端默认档）
- **文件**：`src/style.ts`（`LOW_LIGHT_TOKENS`，`src/style.ts:97-108`）；如第一步不够，再动 `src/view/renderer.ts`（灯光创建段 268-294 行）
- **改法（第二轮已修正方向）**：low 现有 hemi/fill 强度本来就高于 med（1.75/1.15 对 0.85/0.25，`src/style.ts:79-83` 对 `src/style.ts:100-104`），偏暗主因是 low 跳过 PMREM（`src/quality.ts:42,56`）；因此校准必须**提高** low 补光而不是压低。仅改 low 档三盏灯强度，不启用阴影/PMREM，保持低档性能定位。
- **参数（起调）**：`hemiIntensity 1.75 → 2.10`、`sunIntensity 2.25 → 2.30`、`fillIntensity 1.15 → 1.50`；颜色与雾不变。若提亮后高光发白（`NeutralToneMapping` 压平），回退到 `hemi 1.95 / fill 1.30`，或在 `Renderer` 为 low 档追加低强度 `AmbientLight`（`#dbe8f5`，强度 0.20）作为第二步（仍不新增资源/依赖）。
- **预期视觉**：low 档陡坡雪面不再比 med 暗 10–13/255（`README.md:178` 记录），目标 z≈830 机位均值差 ≤5/255；暗部仍保留层次。
- **验证**：实现后分别运行 `node scripts/capture.mjs --quality=low` 与 `--quality=med` 对比 z≈830/z≈140；若过亮先回调 `fillIntensity`。`tests/quality.test.ts:160-176` 只校验 token 结构与 hex 合法性，调强度不破坏测试；真机 GPU 需补测。

#### P0-5 环境雪粒近景参数微调
- **文件**：`src/quality.ts`（雪粒参数 50-51、64-65、78-79 行）；`src/view/renderer.ts`（雪粒材质 342-351 行）
- **改法**：缩小世界尺寸并降低不透明度，减轻靠近镜头时雪粒变成大块白斑的问题；low 档略增数量弥补密度。保持 `snowCount`、`snowSize` 逐档递增，满足 `tests/quality.test.ts:156-157`。
- **参数**：`snowSize` low/med/high `0.20/0.23/0.24 → 0.15/0.17/0.18`；`snowCount` low `260 → 340`（med 520、high 900 不变）；`PointsMaterial.opacity 0.85 → 0.72`（`src/view/renderer.ts:347`）；`sizeAttenuation` 保持 true。真正的逐粒近裁淡出留给后续 `ShaderMaterial` 方案，不在本项范围。
- **预期视觉**：近镜头雪花更小、更轻，不再遮挡视线；low 档雪量不减少。
- **验证**：`npm test`（`tests/quality.test.ts` 顺序约束）；人工在出发/高速/腾空视角看近镜头有无白块；`node scripts/capture.mjs --quality=low` 对比 z≈20。

#### P0-6 HUD 提示清理与操作文案对齐
- **文件**：`src/ui/hud.ts`（提示模板 75-80 行）、`index.html`（`.hud-hint` 124-135 行）
- **改法**：提示压缩为 1 行桌面版（补充 `Shift 加速`），触屏说明仅在 `@media (pointer: coarse), (max-width: 720px)` 下显示；完整提示改为 8 s 后自动淡出，仅保留角落小字入口（可先用纯 CSS 动画，不加键位）。
- **参数**：桌面提示文案 `A/D 换刃 · W/S 重心 · C 刹车 · Space 跳跃 · Shift 加速 · P 暂停 · R 重开`；触屏提示仅 `左摇杆换刃/重心 · 右下刹车/跳跃`；淡出延迟 8 s，过渡 0.4 s，`opacity: 0.55`。
- **预期视觉**：底部不再被 3 行文字占据，画面更干净，操作提示与实际绑定一致（`src/input.ts:113-115`）。
- **验证**：人工检查桌面/窄屏布局；`npm run smoke`。已确认 `scripts/smoke.mjs:398-417` 的触屏断言只依赖 `.touch-controls`/`.touch-stick` 与 `[data-touch=...]` 结构，不读 `.hud-hint` 文案；改模板时不要动触屏控件 DOM。

### P1：中等成本（1–3 个文件、新增轻量渲染子系统或管线调整）

#### P1-1 双板刻滑轨迹（ribbon 实例池）
- **文件**：`src/view/renderer.ts`（字段、初始化、`updateFrame` 869 行调用、新 `updateTrail(state)`）；`src/style.ts`（新增 `snowTrack: "#9db9d2"`）
- **改法**：用 `InstancedMesh(PlaneGeometry(1,1).rotateX(-π/2), MeshBasicMaterial({ transparent:true, opacity:0.38, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-2 }), 256)` 做环形缓冲；接地且 `speed>3`、`|edge|>0.12` 时按累计位移每 0.9 m 落两段（左右板各一）；位置用 `heightAt` + `normalAt` 贴坡，朝向 = 板头方向并叠加 `edge*0.25` 的板刃偏转；过期段移到屏幕外复用。
- **参数**：段长 0.95 m；宽 `0.10 + 0.14*|edge|` m（全压刃约 0.24 m）；横向偏移 ±0.30 m；离地 +0.035 m；寿命 10 s，最后 2 s 每段用 `instanceColor` 从 `#9db9d2` 线性插回雪色 `#eef6fc` 模拟淡出；最多 256 段（约 2×115 m 轨迹）；材质 `color: #ffffff`，由实例色承担雪痕颜色；`renderOrder = 1`。**注意**：`MeshBasicMaterial` 不支持逐实例透明度，淡出只能用颜色趋近雪色 + 末段缩宽近似；若要真正 alpha 淡出，需后续换 three 自带 `ShaderMaterial`（不新增依赖）。
- **预期视觉**：转弯后雪面留下两条淡蓝沟槽，压刃越深越宽，直线滑行自然断续，刻滑轨迹一眼可读。
- **验证**：人工游玩绕弯/刹车观察（`captureFrame` 为单姿态快照，无法体现轨迹历史）；`npm run typecheck`；`node scripts/bench.mjs --quality=med` 与改前对比 p95 增幅应 <5%。

#### P1-2 喷雪粒子池 + 落地雪爆
- **文件**：`src/view/renderer.ts`（复用 `createFlakeTexture` 72-92 行；新增第二个 `Points` 粒子池与 `updateSpray(state, dt)`）
- **改法**：独立粒子池（上限 192，CPU 更新 position 属性；死亡粒子移到 y=-9999，`frustumCulled = false`）；从玩家板尾发射；用帧间 `state.landings` 递增（`src/sim/ski.ts:181-189`）触发一次落地雪爆，用上一帧 `prevAirTime` 决定规模。粒子速度含前向继承、侧向 `edge` 分量、向上分量与重力。
- **参数**：
  - 发射率：`rate = min(150, speed * (0.9*|edge| + 0.25*max(0, weight)))` 粒/秒（接地且 `speed>4`）；每帧按 `rate*dt` 累积取整
  - 初速：沿滑行反方向 `-0.4~-0.8 m/s`，侧向 `edge * (1.2~2.4) m/s`，向上 `1.2 + 0.08*speed`（上限 3.2）m/s；继承玩家速度 25%；重力 6 m/s²
  - 寿命 0.35–0.7 s；`PointsMaterial({ map: flakeTexture, color:#ffffff, size:0.18, transparent:true, opacity:0.9, depthWrite:false, sizeAttenuation:true })`；**`PointsMaterial` 只有统一 size，没有逐粒尺寸/透明度**——先按统一 0.18 m 实现；若需要 0.12–0.24 m 逐粒大小与寿命淡出，改用 three 自带 `ShaderMaterial`（`size`/`alpha` 作为顶点属性），不引入依赖
  - 落地爆发：`state.landings` 增加时一次 28 粒，向上 1.8–3.0 m/s、水平随机 0–1.6 m/s（仅当上一帧 `prevAirTime>0.2` 时按满额，否则减半）
  - 上限 192，超出覆盖最旧；位置世界固定（不跟玩家平移）
- **预期视觉**：转弯时板尾拖出雪雾，落地炸开一圈雪点，速度越快喷得越远，显著增强速度感与操作反馈。
- **验证**：人工游玩急弯/跳台落地；`npm run typecheck`；`node scripts/bench.mjs --quality=med` 观察 p95 与 `renderer.info.render.points` 增量；`__snowCapture` 为单姿态快照，不能体现连续喷射，不用于本项判定。

#### P1-3 远景三层山脊背景带 + 地平线暖光 + 地形侧向收边
- **文件**：`src/view/renderer.ts`（`buildSkyDome` 387-421 行、`draw` 873-877 行、`buildTerrain` 450-516 行）；`src/style.ts`（新增远山三色 token）
- **改法（第二轮已重写）**：
  1. **背景山脊带（相机相对，不改相机 far）**：新增 3 层山形条带 `BufferGeometry`，在相机局部空间 z=+520/+600/+700、x∈[-900,900]、64 列；下沿 y=-160，上沿按 3 频正弦 + `mulberry32` 抖动生成山峰（`src/view/renderer.ts:23` 已引入该函数）。材质 `MeshBasicMaterial({ vertexColors:true, fog:false, depthTest:false, depthWrite:false })`，`renderOrder` 分别 -950/-940/-930（天空球 -1000 先画）；在 `draw()` 中与天空球一样跟随相机位置（对应 `src/view/renderer.ts:874`），保证地平线构图在起点与终点一致。**不采用固定世界坐标远山**：实测 z=830→1400 地形再降约 303 m（`heightAt(0,830)=-349.2`、`heightAt(0,1400)=-652.4`），固定山脊的仰角会从起点到终点大幅漂移。
  2. **配色与山高**：三层用预混色（不再受雾影响）近 `#8fb0cd`、中 `#a4c1da`、远 `#b3cfe4`，下沿渐变到雾色 `#b8d7ee`；山峰高度（相对相机眼高）近 60–90 m、中 80–125 m、远 100–160 m，在 520/600/700 m 处约 6.6–9.8° / 7.6–11.8° / 8.1–12.9° 仰角。
  3. **地平线暖光带（可选）**：不画太阳圆盘（`SUN_OFFSET=(-70,140,-50)` 位于滑行方向身后左侧，见 1.6 节），改为同坐标系 z=+760 的竖直渐变带（宽 ±900、高 -40~+180），顶点色底部 `#b8d7ee` 向中心上方 `#f2efe2` 过渡，`fog:false`、`depthTest:false`、`renderOrder -925`，绘制在背景山脊之前形成薄暖雾。
  4. **地形侧向收边**：在 `buildTerrain` 的 ±170 m 边界外各加 90 m 裙边（x 170→260 与 -170→-260，6 列、z 步长 2 m，约 +17k 三角形 / +7%）；内缘颜色复用原顶点色公式，外缘顶点色=雾色 `#b8d7ee` 并受雾，使侧向切割边最终融入背景；只改渲染网格，`heightAt` 与物理边界不动。
- **参数**：山脊 3 层、64 列（x 采样间隔约 28 m）；山脊上沿噪声振幅按层 30/45/60 m 叠加；`renderOrder` 依次 -950/-940/-930/-925；裙边 6 列 × 90 m，顶点色由内到外按 `t∈[0,1]` 线性过渡到 `#b8d7ee`。
- **预期视觉**：地平线出现近中远三层青蓝山脊与薄暖雾光；起点和终点天际线都稳定；侧向不再出现地形“切边”。
- **验证**：人工查看 z≈20 与 z≈830；`node scripts/capture.mjs --quality=med` 对比 z≈830 地平线；确认背景带不遮挡赛道物件（先画、不写深度）且 `bench` p95 增幅可接受；不改相机 far，无新增深度精度风险。

#### P1-4 物件可读性：树雪顶、岩石雪帽、旗门节奏、跳台标识
- **文件**：`src/view/renderer.ts`（`addTrailMarkers` 518-541、`addTrees` 543-606、`addRocks` 608-659、`addRamps` 661-691）；`src/style.ts`（可选 `rampDeck` 提亮）
- **改法**：
  - 树顶锥混雪比例从 `0.26 + tone*0.14` 提到 `0.50 + tone*0.22`；顶锥半径比 0.72→0.78；保持 `sceneryDetail` 开关不改资产结构。
  - 岩石雪帽脚半径比 0.68→0.78、高度比 0.26→0.34。
  - 旗门：杆高 1.9→2.2 m；旗面 0.52×0.30→0.72×0.42 m；按 `floor(z/80) % 2` 交替红/蓝段，旗面绕 y 轴朝内偏 `side*0.35 rad`。
  - 跳台：甲板色 `#ffb03a → #ffc04d`（或用 `emissive #ff8a2a, emissiveIntensity 0.25`），入口两侧加 2 根高 2.2 m 的白色旗杆（复用 `markerFlag`）。
- **参数**：如上；树/岩实例数量与碰撞几何不变（`src/world/mountain.ts:54-98`、`src/world/geometry.ts` 不动）。
- **预期视觉**：树冠顶部有清晰积雪层、岩石像戴雪帽；旗门成段变色形成赛道节奏；跳台在远处更醒目。
- **验证**：人工查看 z≈140（树石）、z≈350（旗门/跳台）；`npm run smoke` 确认碰撞/存档语义未受渲染改动影响。

#### P1-5 渲染插值（只插值渲染副本，不动物理）
- **文件**：`src/main.ts`（`frame` 130-191 行）
- **改法**：保留上一帧渲染用的 `prevRenderState`，`const { alpha } = loop.frame(now)`；在调用 `renderer.render` 前构造插值副本（`x/y/z/heading/edge/weight` 按 `alpha` 在 prev 与 current 间插值），仅用于渲染；`startRun`/越界重置（`src/main.ts:134-138`）时清空 prev，首帧 alpha=1 直接使用当前状态。`steps===0` 的帧复用上一份副本。
- **参数**：`alpha` 直接取 `FixedLoop.frame` 返回值（`src/core/loop.ts:60-61`，已钳制在 [0,1]）；插值字段 6 个；`y` 用线性插值即可；相机由插值后的状态驱动。
- **预期视觉**：高刷新率屏幕与低帧率场景下角色和相机移动更顺滑，消除 120 Hz 物理与 rAF 的相位抖动。
- **验证**：`npm test`、`npm run smoke`；人工在高刷屏或 DevTools CPU 降速下对比有无顿挫；物理测试不受影响。

#### P1-6 high 档轻量 Bloom（可选，先测量再决定保留）
- **文件**：`src/view/renderer.ts`（composer 356-366 行）
- **改法**：在 `RenderPass` 与 `OutputPass` 之间加入 three 自带 `UnrealBloomPass`（`node_modules/three/examples/jsm/postprocessing/UnrealBloomPass.js` 已存在，不新增 npm 依赖），仅 `high` 档启用；`resize` 时同步 `composer.setSize` 已有逻辑（`src/view/renderer.ts:222-233`）。
- **参数**：`strength 0.22`、`radius 0.35`、`threshold 0.92`；在色调映射前的线性 HDR 目标上工作。
- **预期视觉**：雪面高光、太阳光晕和跳台亮面出现克制的柔光溢出，画面更通透（非泛光糊成一片）。
- **验证**：`node scripts/bench.mjs --quality=high` 对比改前 p95 增幅 ≤10%；人工查看是否发灰；若 swiftshader 短冒烟超时则回退该项。

### P2：高成本（结构升级或新增完整子系统）

#### P2-1 骑手部件化/姿态系统（不引入外部模型）
- **文件**：`src/view/renderer.ts`（`buildSkier` 693-767、`updatePlayer` 769-783、`updateFrame`）；`src/style.ts`（换色 token）；`tests/renderer.test.ts`（纯函数姿态测试）
- **改法**：把现有盒体拆成命名枢轴组（骨盆、躯干、头、左右上臂/前臂、左右腿、双板、雪杖），保持低多边形盒体/低面数几何与现有 `STYLE` 配色；抽出纯函数 `poseTargets(state, time)` 返回各关节目标角，渲染层只做阻尼与赋值；雪板单独绕前进轴滚转模拟压刃，上身反向配重；雪杖在 `edge` 符号翻转且接地时做 0.18 s 前摆植杖；落地后 0.25 s 内由 0.86 倍身高恢复。保持 `window.__snowTest` 遥测字段与 `leanZ` 语义不变，避免破坏 `scripts/smoke.mjs`。
- **参数**：板刃滚转 `edge*0.42 rad`；上身反倾 `-edge*0.15 rad`；躯干前倾 `0.15 + 0.25*max(0, weight)`（腾空 -0.25）；植杖触发窗口 `edge 过零 ±0.05`、周期 ≥0.4 s；落地压缩 `scaleY 0.86 → 1.0`，时长 0.25 s；阻尼 λ 10–14。
- **预期视觉**：角色能看出压刃、反弓、撑杖、收身与落地缓冲，不再是“斜着的盒子”；也可通过 `STYLE` token 快速做雪服/雪板换色。
- **验证**：`poseTargets` 补纯函数单测并纳入 `npm test`；`npm run smoke`/`smoke:high` 确认遥测字段与 `leanZ` 符号不回归；人工游玩观察各姿态无穿模。

#### P2-2 程序化雪面法线/粗糙度贴图与地形材质细节
- **文件**：`src/view/renderer.ts`（`buildTerrain` 450-516、材质 506-511）；`src/style.ts`
- **改法**：运行时用 `mulberry32` 生成 512×512 高度噪声（4 层 fbm + 细颗粒），中心差分生成法线 `DataTexture`；另生成 256×256 粗糙度噪声图映射到 0.78–0.96；挂到地形 `MeshStandardMaterial` 的 `normalMap`（repeat 按 16 m 一格平铺）与 `roughnessMap`；**保留 `flatShading: true` 以维持三档一致的低多边形风格**（法线贴图会在面法线基础上扰动，仍然生效）；若想试验 high 平滑法线，仅作为独立开关并需人工对比后再决定。
- **参数**：`normalScale (0.35, 0.35)`；贴图平铺 `repeat (21, 90)`（约 16 m/格）；`roughness 0.94 → 0.86` 并叠加 `roughnessMap` 0.78–0.96；噪声种子固定；`flatShading` 保持 true（实验项 `flatShading: false` 仅 high 单独评估）。内存约 1.3 MB（RGBA 512² + 256²）。
- **预期视觉**：近景雪面出现细颗粒与风蚀波纹，光照下滑动的高光变化，不再像一整块纯色塑料；配合 P1-6 有细微闪光。
- **验证**：`node scripts/capture.mjs --quality=high` 与 `--quality=med` 对比 z≈140/z≈350；`node scripts/bench.mjs --quality=high` 确认 p95 增幅可接受；人工在真机 GPU 检查高光是否过噪。

#### P2-3 high 档完整后处理栈（AO + 调色 + 暗角，可选速度线）
- **文件**：`src/view/renderer.ts`（356-366 行）；`src/style.ts`（调色参数）
- **改法**：high 档链路调整为 `RenderPass → GTAOPass → UnrealBloomPass → 调色 ShaderPass → OutputPass`；`GTAOPass` 与 `ShaderPass` 使用已确认存在的 three 自带 examples 模块（`node_modules/three/examples/jsm/postprocessing/GTAOPass.js`、`node_modules/three/examples/jsm/postprocessing/ShaderPass.js`，不新增依赖）；继续复用现有 `qualityProfile("high").postprocess === true` 开关，不改 `QualityProfile` 字段与 `tests/quality.test.ts:135-157` 的断言；速度线可做成按 `speed` 控制强度的屏幕空间径向条纹 ShaderPass（仅高速时出现）。真实方向光阴影盒仍保持 90 m（`src/quality.ts:59,73`），本项不偷偷扩大阴影范围。
- **参数**：GTAO `radius 0.35 m`、`samples 16`、`thickness 1`、`distanceExponent 1`；Bloom `threshold 0.90 / strength 0.30 / radius 0.4`；调色 `lift (0.98, 1.00, 1.03)`、`gain (1.03, 1.00, 0.97)`、饱和度 1.05、对比 1.03；暗角强度 0.16；速度线强度 `clamp((speed-20)/24, 0, 1) * 0.12`（只在 `speed>20` 时出现）。
- **预期视觉**：树根/岩石/跳台与雪面有接触阴影，画面有冷暖层次与轻微镜头暗角；高速时边缘有速度线，整体从“测试场景”变为“有摄影感的雪场”。
- **验证**：`node scripts/bench.mjs --quality=high` 设定 p95 预算（如 1080p 真机 ≤16.7 ms 为目标，不把无头数值当结论）；人工对比开关后画面；med/low 不受影响。

#### P2-4 时段/天气氛围预设（对齐参考页功能方向）
- **文件**：`src/style.ts`（新增 `SKY_PRESETS`）；`src/view/renderer.ts`（`buildSkyDome`、灯光/雾/背景初始化）；`src/main.ts`（可选按键/URL 参数）；`docs/reference-notes.md` / `README.md`（差异与操作说明更新）
- **改法**：把现有 day 光照/雾/天空 token 收进预设表，新增 dawn / dusk / snow 三组；切换时在 1.5 s 内插值天空顶点色、`scene.fog` 颜色/起止、三盏灯颜色与强度、`scene.background` 和粒子透明度/尺寸；雪天只调整粒子外观，不重建几何。交互层可先仅支持 URL 参数（如 `?weather=snow`）再考虑键位，避免扩大输入契约；若新增键位或影响规则，按仓库约定评估 `RULESET_VERSION` 与冒烟（`README.md:101`、`docs/plan-baseline.md:28`）。
- **参数**：day 沿用现值；dusk：太阳 `#ffb27a / 1.7`、雾 `#d9c2c2`、`fogFar 300`、天顶 `#35578c`、地平 `#f4c7a3`；dawn：太阳 `#ffd2a8 / 1.8`、雾 `#c9d9ef`、天顶 `#5d86b8`、地平 `#f4dcc9`；snow：太阳 `1.3`、半球 `1.1`、雾 `#cfdbe6`、`fogNear 30 / fogFar 190`、雪粒透明 0.95、尺寸 ×1.25。插值时长 1.5 s。
- **预期视觉**：傍晚暖光、清晨冷雾、降雪低能见度三种氛围；对应参考页“环境/时段/天气”的功能方向（**实证转引** `docs/reference-notes.md:25`，具体画面为通用惯例推断）。
- **验证**：人工逐预设查看 z≈20/z≈350/z≈830；`npm run smoke`（若加键位或 URL 参数需同步冒烟与 README）；性能不得低于原 day 预设的 p95 预算。

#### P2-5 HUD 精修与拍照模式（可选）
- **文件**：`index.html`、`src/ui/hud.ts`、`src/view/renderer.ts`（`captureFrame` 916-996 行）
- **改法**：HUD 面板圆角 10→14 px、背景 `rgba(10,22,38,0.55)`、边框 `rgba(255,255,255,0.14)`；速度/时间数值加 `font-variant-numeric: tabular-nums`、字重 800 与浅蓝渐变文字；触屏按钮加内联 SVG 图标（不引入外部字体/图片）；拍照复用 `captureFrame` 以 2× 视口尺寸输出 PNG（现有捕获固定 DPR=1，可直接传 `width/height` 为视口的 2 倍），仅作为显式操作入口，不影响正常渲染。
- **参数**：面板圆角 14 px；速度字号保持 34 px；HUD 缩放在 420 px 宽以下改为 0.78（现 0.68 过小）；拍照输出 2560×1600（1280×800 视口的 2×）。
- **预期视觉**：HUD 更精致、数字不跳动、底部更清爽；高清出图可用于分享与对比。
- **验证**：人工检查 1280×800 与手机宽度布局；`npm run smoke`（HUD 文本断言）；拍照功能补一次本地导出检查（不纳入 CI）。

#### P2-6 自适应分辨率与真机验收（性能护栏）
- **文件**：`src/quality.ts`、`src/view/renderer.ts`（`onResize` 222-233、`draw`）；`docs/perf-checklist.md`（补人工清单）
- **改法**：渲染器内维护最近 120 帧 rAF 间隔中位数/p95，自适应结果保存为 `Renderer` 私有字段（如 `adaptiveScale`），**不写入 `QualityProfile`**；p95 > 22 ms 时把 DPR 乘以 0.85（下限 0.75），连续 300 帧 < 14 ms 再按 0.05 回升到档位上限；仅在 low/med 生效，high 保持显式；不跨档切换后处理，避免突跳。注意 `onResize`（`src/view/renderer.ts:222-233`）会按 `profile.dprCap` 重设 pixelRatio，必须把 `adaptiveScale` 一并乘入并同步 `composer.setPixelRatio`。新增 `?dpr=` 覆盖用于排查。
- **参数**：DPR 范围 0.75–档位 `dprCap`（`src/quality.ts:41,55,69`，`tests/quality.test.ts:135-157` 锁定 low=1、med/high=2，不改这些字段）；统计窗口 120 帧；降档阈值 p95 22 ms；升档阈值 p95 14 ms 且持续 300 帧；`?quality=` 优先级不变（`src/quality.ts:134-139`）。
- **预期视觉**：弱机自动牺牲分辨率保帧率，强机保持清晰；画面“粗糙”不再由卡顿/掉帧放大。
- **验证**：`npm test`（quality 单测）、`npm run smoke:high`；真机 GPU 记录帧率与清晰度；按 `docs/perf-checklist.md` 补记录。

---

## 5. 实施顺序、依赖与验收约定

- **建议顺序**：P0-1 → P0-4 → P0-2 → P0-3 → P0-5 → P0-6 → P1-5 → P1-1 → P1-2 → P1-3 → P1-4 → P1-6 → P2-2 → P2-1 → P2-3 → P2-4 → P2-5 → P2-6。
- **依赖关系**：P1-2 复用现有雪粒贴图与 `landings` 计数（`src/sim/ski.ts:181-189`）；P1-3 为相机相对背景带 + 地形裙边，不依赖相机 far 调整；P1-6 依赖 `UnrealBloomPass`（已确认存在于 `node_modules/three/examples/jsm/postprocessing/`）；P2-3 复用现有 `postprocess` 开关并依赖 P2-2 的高光层次；P2-6 放最后做性能护栏，注意 `onResize` 会重设 pixelRatio。
- **自动门禁（沿用仓库现有，不新增 CI 判定画面）**：`npm run typecheck`、`npm test`、`npm run smoke`、`npm run smoke:high`；`node scripts/capture.mjs --quality=…` 只生成人工对比图，`node scripts/bench.mjs --quality=…` 只做性能记录。
- **人工视觉验收**：实现后运行 dev 服务器，用普通模式检查出发、弯道、跳台腾空、落地、终点 5 个场景；对比 `baselines` 现有 5 机位截图。**不把“打开窗口/截图”作为当前方案的完成判据**。
- **测试同步约定**：只改渲染内部字段/参数且不动 `QualityProfile`、`leanTarget` 时无需改测试；若改动这些导出值或 HUD/触屏 DOM，需同步 `tests/quality.test.ts:135-157`、`tests/renderer.test.ts:5-11`、`scripts/smoke.mjs:398-417` 与 `README.md`。
- **改动约束（给后续实现）**：
  - 纯渲染改动不触碰物理参数与 `RULESET_VERSION = 3`（`src/config.ts:5`）；若引入新键位/规则（如 P2-4 的天气交互）需按 `README.md:101` 的约定评估版本递增、存档键与冒烟。
  - 不改 `src/world/geometry.ts` 的碰撞几何；渲染层的树/岩视觉变化不得改变物理包围范围。
  - 保持 `window.__snowTest`、`window.__snowCapture` 契约与 `tests/renderer.test.ts` 的 `leanTarget` 符号/数值约定，除非同步更新测试与脚本。
  - 不新增 npm 依赖、不引入外部图片/模型/字体/音频。

---

## 6. 本次执行记录（方案边界证明）

- **实际读取的文件**：`package.json`、`vite.config.ts`、`index.html`、`src/main.ts`、`src/style.ts`、`src/config.ts`、`src/quality.ts`、`src/input.ts`、`src/core/loop.ts`、`src/sim/heightfield.ts`、`src/sim/ski.ts`（1–120、138–207 行及 Grep 命中）、`src/view/renderer.ts`（全 1082 行）、`src/world/geometry.ts`、`src/world/mountain.ts`、`src/ui/hud.ts`、`tests/renderer.test.ts`、`tests/quality.test.ts`（Grep 命中断言 135-176 行）、`scripts/capture.mjs`、`scripts/lib/cdp.mjs`（1–45 行）、`scripts/smoke.mjs`（398–442 行及 Grep 命中）、`docs/reference-notes.md`、`docs/plan-baseline.md`、`README.md`（相关段落）；目录列举 `node_modules/three/examples/jsm/postprocessing`。
- **实际执行的命令**：`Get-ChildItem -Recurse -File`（项目结构、资源盘点）、`Get-ChildItem -Force`（确认无 `.git`）、`git status --porcelain` 与 `git log --oneline -5`（均报非 git 仓库）、`Get-Content vite.config.ts`、内置 Grep 工具（`rg` 在本机不可用）；第二轮追加 `node --input-type=module -e "...heightAt/corridorHalfWidth..."`（只读导入 `src/sim/heightfield.ts` 计算高度、相机高度与雾因子）、`Get-ChildItem node_modules\three\examples\jsm\postprocessing`（确认后处理模块存在）。`webfetch` 访问参考页仅返回标题「禾木滑雪模拟器」。
- **未执行**：`npm run dev`、`npm run build`、`npm test`、`npm run smoke`、`capture`/`bench`、浏览器启动、截图生成/读取、任何 `git add/commit`。
- **文件变更**：第一轮新增 `docs/graphics-improvement-plan.md`；第二轮仅在同一文件上复核修订（见第 7 节）。未修改任何 `.py/.ts/.js/.html/.json/.css/.cmd` 或资源文件。因本目录不是 git 仓库，无法给出 `git status --porcelain`；可按文件修改时间复核：两轮累计只有本 md 变化。
- **结论**：本方案为后续实现用，**本次不落码**。

---

## 7. 第二轮复核修订记录（相对第一版）

1. **修正 P0-4 方向性错误**：第一版把 low 档 hemi/fill 从 1.75/1.15 压到 1.35/0.70，但 low 的强度本来就高于 med，偏暗是因为缺 PMREM（`src/quality.ts:42,56`、`src/style.ts:97-108`）；现已改为**提高** low 补光（2.10/1.50），并把 low 档追加低强度 `AmbientLight` 列为第二步。
2. **修复编号引用错位并补 P0-5**：第一版 R6 指向并不存在的“雪粒 P0-5”（当时 P0-5 实际是 HUD）；现新增“环境雪粒近景参数微调”为 P0-5（`snowSize 0.15/0.17/0.18`、`opacity 0.72`、low 数量 340，保持 `tests/quality.test.ts:156-157` 的逐档递增），HUD 项改为 P0-6，并同步 R14、对照表与实施顺序。
3. **重写 P1-3**：第一版“固定 z≈1500–2250 的远山 + 相机 far 提到 2400 + 太阳圆盘”存在三处问题——①实测起点到终点相机高差约 343.7 m（`heightAt(0,830)=-349.2`、`heightAt(0,1400)=-652.4`），固定远山仰角会明显漂移；②`SUN_OFFSET` 指向滑行方向身后左侧，前方太阳圆盘与受光方向矛盾；③未处理 x±170 m 地形横向边界（雾因子仅约 0.39–0.66）。现改为**相机相对 3 层背景山脊带 + 可选地平线暖光带 + 地形侧向 90 m 裙边**，不改相机 far。
4. **粒子与落地触发纠正**：第一版给 `PointsMaterial` 写了“逐粒尺寸 0.12–0.24 m”和空中时间启发式；现明确 `PointsMaterial` 只有统一 size，先统一 0.18 m，逐粒大小/淡出需 `ShaderMaterial`；落地触发统一改为比较 `state.landings`（`src/sim/ski.ts:181-189`）。
5. **补齐快照确定性**：为 P0-2 补 `snapPose` 需同步写 `playerBody.rotation.x`（`src/view/renderer.ts:775-778`）；为 P0-3 补 `snapCamera()` 需复位 `camRoll/camDip/lastLandings/prevAirTime`，避免 `__snowCapture` 捕获到历史姿态。
6. **补充素材与测试边界证据**：确认 `UnrealBloomPass.js`、`GTAOPass.js`、`SSAOPass.js`、`SMAAPass.js`、`FXAAPass.js`、`ShaderPass.js`、`OutputPass.js` 均在 `node_modules/three/examples/jsm/postprocessing/` 内（无需新依赖）；补充 `tests/quality.test.ts:135-157` 对画质档字段的锁定（med/high `shadowRange=90`、low `dprCap=1`、med/high `dprCap=2`、`postprocess` 值、`snowCount/snowSize` 递增）与 `scripts/smoke.mjs:398-417` 的触屏选择器范围；P2-3 复用现有 `postprocess` 开关不改 profile 字段；P2-6 明确 `onResize` 重设 pixelRatio 时需同步 `adaptiveScale`，且不改测试锁定的 `dprCap/shadowRange`。
7. **修正 P2-2 风格一致性**：第一版写 `flatShading: quality !== "high"` 会让 med/high 表面风格分叉；现改为保留 `flatShading: true`（三档一致），平滑法线仅作为 high 独立实验开关评估。
8. **保留第一版已通过内容**：参考点可信度声明（未实地观察参考页视觉）、14 条带证据问题清单、P0/P1/P2 结构与每项“文件+改法+参数+预期+验证”、人工验证约定与“不落码”边界均保留；本轮只修订 `docs/graphics-improvement-plan.md`，未触碰源码与资源。

---

## 8. 专家意见2 落实记录（2026-12-22）

> 本节记录 `docs/专家意见2.md` 逐条落实情况。前 15 条已在 E1–E15 提交中完成；本轮补齐“四-1 基准未更新”“四-2 文档数字”“五-1 截图复检发现的渲染伪影”。

| 意见条目 | 落实方式 | 位置 |
|---|---|---|
| P0-问题一 DataTexture 过滤 | 法线/粗糙度贴图改线性 + mipmap + 各向异性（上限 8） | `createTerrainNormalTexture` / `createTerrainRoughnessTexture` |
| P0-问题二 高度场周期连续 | 逐像素随机细节改为按 size 回绕的哈希噪声 `terrainGrainHeight` | `createTerrainHeightField` |
| P1 压雪纹理混叠 | 顶点色压雪带降到低频（波长 ≈ 11.4 m ≥ 4×顶点间距），高频条纹只留法线贴图；裙边按 1-t 衰减 | `terrainGroomedBand` / `terrainColorFactors` |
| P1 滑痕断裂/重叠 | `trailSamplesForStep` 沿上一帧→当前帧运动向量按间距插值 | `updateTrail` |
| P1 滑痕容量 | `trailCapacityFor(MAX_SPEED, 间距, 寿命, 双板数)` 推导为 1216，取代写死的 512 | `TRAIL_CAPACITY` |
| P1 喷雪 Shader | `smoothstep` 边界改升序 `1.0 - smoothstep(0.08, 0.5, x)` | `SPRAY_FRAGMENT_SHADER` |
| P1 喷雪消失跳变 | `sprayVisual` 透明度随剩余寿命线性衰减到 0 | `sprayVisual` |
| P1 天气与雪面方向性光照 | 方案 A：移除顶点色固定迎光/背光项，交给方向光 + 法线 + 阴影 | `terrainColorFactors` |
| 三-1 山体 | 次级山峰/山脊分叉、噪声裸岩、局部悬崖、近密远疏分层几何、明暗面随天气太阳方向 | `ridgeHeightAt` / `ridgeLayerGeometry` / `ridgePaintParams` |
| 三-2 森林 | 四分区（雪道边缘 22 / 近侧 96 / 中景 150 / 远景 92）共 360 棵，中景 34 个群落中心 + 近侧 16 个 | `src/world/mountain.ts` |
| 三-3 跳台 | 程序化雪面曲面（平缓过渡 → 弧形抬升 → 上翘唇口 + 两侧积雪切面与雪脊），只改渲染几何 | `rampSurfaceData` / `addRamps` |
| 五-3 雪板几何 | 板身侧切分段（板腰收窄、板尾上翘）并与板头相接 | `skiBoardLayout` / `skiTipLayout` |
| 四-3 视觉验收测试 | 材质 / 动态 / 画面三类验收（命令行可执行） | `tests/visual-acceptance.test.ts` |
| 四-2 文档同步 | README 测试数、粒子池/轨迹池容量、渲染插值、天气预设、姿态动画现状 | `README.md` |

### 8.1 本轮新增修复（截图复检发现）

重新生成三档基线后逐张检查，发现右侧山体存在**规则锯齿尖刺与竖直条带**，与“裸岩按噪声分布而不是整齐过渡”的目标相反，定位到两个成因并修复：

1. **噪声采样混叠**：裸岩/悬崖噪声的波长（最细一层约 2.5–12 m）小于山体列间距（近景 18.75 m、远景 37.5 m），逐列采样退化为“每列一个随机值”——相邻列裸岩强度平均跳变 0.17、悬崖最大跳变 1.0。
   - 新增纯函数 `ridgeColumnSpacing()` 与 `ridgeNoiseBandLimit()`，按列间距降频，使噪声最细一层波长至少覆盖 4 列；`ridgeRockNoise` / `ridgeCliffFactor` 增加可选 `columnSpacing` 参数，`ridgeLayerGeometry` 与 `ridgePaintParams`（经 `spec.segments`）传入。
   - 效果：近景层相邻列平均跳变 0.171 → 0.023（裸岩）、0.344 → 0.069（悬崖），同时保留裸岩疏密变化（幅度 0.26–0.63）与成段悬崖/平缓雪坡。
2. **同网格内绘制顺序**：山体材质关闭深度测试，索引按“列 → 行”生成时，每列的背面（峰线 → 后坡底）三角形画在该列正面之后、却盖住前一列的正面。
   - `ridgeLayerGeometry` 改为先输出背面带、再输出前坡各带（三角形总数与顶点不变），尖刺与竖条完全消失。

两条均有回归测试（`tests/renderer.test.ts`：「山体噪声带限」「山体网格绘制顺序」）。

### 8.2 本轮验证记录（实际执行）

- `npm run typecheck` / `npm run build`：通过。
- `npm test`：119 项全部通过。
- `npm run smoke`：PASS（seed=20261219，34.2 s 到达终点，pageErrors=0）。本机 swiftshader 下自然滑行到终点约需 150 s 墙钟，超过默认 120 s 上限，用 `SMOKE_TIMEOUT_MS=420000` 放宽；属环境耗时，非功能回归。
- `npm run smoke:high`：PASS（framesΔ=15/15，Δz=8.2 m，pageErrors=0）。
- `npm run capture -- --quality=low|med|high`：三档各 7 张（5 机位 + `replay-carve-mid`/`replay-carve`），`capture.json` 已更新为 2026-12-22。
- `npm run bench -- --quality=low|med|high`：`bench.json` 已更新（swiftshader：low rAF p50≈100 ms / med≈167 ms / high≈651 ms；**软件渲染数值不代表真机帧率**，真机仍按 `docs/perf-checklist.md` 人工采样）。
- 人工复检：三档起点/近景/刻滑/腾空/终点/回放共 21 张，山体锯齿与竖条消失、雪面无接缝与摩尔纹、回放机位可见连续双板滑痕与刻滑喷雪。

### 8.3 仍未完成 / 后续建议

- 真机 GPU 性能数据仍缺失：本轮 bench 全部为 swiftshader 软件渲染，无法推断真实显卡表现。
- 山体经带限后裸岩/悬崖过渡更平滑，近景山体的明暗面对比偏淡，可按需调高 `RIDGE_SPECS[].rock` 或 `ridgeFacetContrast`。
- 滑痕由独立实例段拼成，转弯处近看仍可见分段台阶；第 9 节已改为带状柔边重叠印章显著缓解，彻底连续仍需条带网格。
- 森林 360 棵在中远景仍偏疏，远景低细节树轮廓可继续加量。
- 复检中发现的既有问题（与本轮改动无关，三档一致）：`z760-air` / `z830-horizon` 机位的天空区域可见数条水平条带，疑为地平线暖光带（8×4 网格）或天穹顶点渐变分段不足所致，建议后续单独处理。

---

## 9. 借鉴参考项目 pinecrest-plow 的人物与贴图改进（2026-12-22）

> 需求：吸收 `ref/pinecrest-plow`（同主题雪地游戏，仅阅读源码借鉴思路，不引入依赖/资源）的画面优化手法，重点解决专家意见2 指出的“滑雪者主体轮廓仍偏几何拼装”。

### 9.1 参考项目可借鉴手法盘点

| 参考项目做法 | 本游戏对应问题 | 本游戏落地方式 |
|---|---|---|
| 平滑倒角挤出 + 平滑着色（`ExtrudeGeometry` bevel、细分足够） | 骑手用 `flatShading` 的 6 边圆柱/二十面体/方块，棱面与拼缝明显 | 骑手所有材质去掉 `flatShading`；改用旋转体（躯干/四肢）、放样曲面（雪板）、倒角挤出（雪靴/背包/固定器/雪扣）与球形关节无缝衔接 |
| PBR 粗糙度/金属度对比 + 清漆/玻璃特殊材质（`MeshPhysicalMaterial` clearcoat） | 骑手材质清一色 `MeshStandardMaterial`，缺少布料/硬壳/镜片/金属质感区分 | `SKIER_MATERIAL_SPECS`：织物哑光 + sheen 绒面、头盔/雪靴清漆、护目镜镜片低粗糙高金属清漆、雪杖/固定器金属、雪板清漆 + 顶点色涂装 |
| 径向渐变接触阴影贴片（`contactShadow`，柔边、`depthWrite:false`） | 玩家脚下是硬边圆片，像深色贴纸 | `createSoftRadialTexture()` 作为 `map` 的 alpha，柔边径向衰减 + 1.2× 不透明度补偿中心浓度 |
| 程序化 Canvas 贴图补充细节（雪地 bump、木纹、石板） | 滑痕由硬边矩形实例拼接，低帧率转弯处呈阶梯/鱼鳞 | `createTrailStampTexture()` 带状柔边印章 + `TRAIL_LENGTH=1.9`（≥2.5×间距）重叠融合为连续雪槽 |
| 暖色主光 + 冷色轮廓补光的层次 | 人物背面明暗偏平 | 沿用现有 3 灯（已有暖太阳 + 冷补光 + 半球光）与 PMREM，改由材质粗糙度/清漆产生高光层次，不改全局灯光基准 |

### 9.2 骑手重建要点（`buildSkier`）

- **雪板**：`skiSectionAt(z)` 平滑放样截面（板腰 0.08 → 板头过渡 0.106 → 圆弧收尖、板头连续上翘 0.42 m、板尾微翘 0.055 m），`createSkiGeometry()` 单一连续网格（35 站位 × 23 点圆角截面环，顶点色：深色板面 + 双条奶油色条 + 金属色板刃），取代原 9 段方块。
- **雪靴/固定器**：雪靴由侧面轮廓（平鞋底、上翘圆鞋头、脚背弧线、高帮鞋舌）倒角挤出并合并顶点平滑法线；圆角趾/跟固定器座、释放杆、两道鞋扣、鞋帮侧拉片。
- **四肢**：`taperedLimbGeometry()` 两端半球收口的旋转体（中段微鼓），肩/肘/膝用球形关节覆盖接缝；骨盆椭球 + 腰带环。
- **躯干**：`createTorsoGeometry()` 旋转体（下摆外张、胸腰饱满、肩部圆收，z 向压扁 0.68），贴合曲面的胸条色带、立领环、兜帽、沿曲面走的拉链管；背包 = 圆角主包 + 顶盖 + 外袋 + 拉链 + 双肩带（`TubeGeometry` 贴肩胸曲线）。
- **头颈**：清漆球壳头盔 + 顶部撞色脊线 + 环绕式护目镜（开口圆柱弧形镜框/镜片/头带弧 + 头带后扣 + 侧扣）+ 耳罩 + 护颈 + 下巴托。
- **雪杖**：锥形金属杖身 + 旋转体握把 + 雪轮环/盘 + 腕带环 + 拇指手套。
- 保留原有 `torsoGroup/headGroup/armLeft/armRight/forearmLeft/forearmRight/legLeft/legRight/skiLeft/skiRight` 枢轴与 `poseTargets` 全部动画通道，未改物理/姿态数值。

### 9.3 兼容性与测试

- `skiBoardLayout()` / `skiTipLayout()` / `skiBindingSpec()` 原函数与断言保留（布局锚点与姿态/固定器定位仍用 `skiBindingSpec`）。
- 新增测试 2 项（`tests/renderer.test.ts`）：雪板放样截面侧切/上翘连续性 + 顶点色/法线校验 + 躯干/肢体/倒角面板/雪靴几何包围盒与法线归一 + PBR 材质规格对比。
- 三档截图复检：`baselines/{low,med,high}/` 7 张全部重出；人物轮廓为连续圆润形体，无平面棱面/拼接积木感；接触阴影边缘柔和；双板滑痕在回放机位呈两条连续柔边雪槽；low 档无 PMREM 时材质仍可辨（头盔/背包/雪衣层次正常）。

---

## 10. 专家意见3 落实记录（2026-12-22，E20）

> 依据 `docs/专家意见3.md` 三～十逐条改进；所有改动均保持既有物理/手感/存档规则不变（`RULESET_VERSION = 3`）。

### 10.1 逐条落实

| 意见条目 | 落实方式 | 位置 |
|---|---|---|
| 三-1 天空水平色带（P0） | 天穹改为 `ShaderMaterial`（48×32 球）：片元内按 `vDir` 连续计算天顶→地平线渐变（smoothstep + pow，地平线以下 `uNadir` 与雾同色）、太阳宽晕 + 窄核、2D FBM 高空薄云（按 `uCloudCover` 阈值羽化、低空淡出）；输出带 `tonemapping_fragment`/`colorspace_fragment` 与 1/255 输出抖动消除 8-bit 色带；移除旧 8×4 暖光顶点网格改为平面 `ShaderMaterial`（sin×center^2.2 羽化）；修复三层山脊“背面雾色带”后绘覆盖天空（`ridgeLayerGeometry` 只输出 base→crest 前坡带） | `SKY_VERTEX_SHADER` / `SKY_FRAGMENT_SHADER` / `buildSkyDome` / `buildHorizonGlow` / `ridgeLayerGeometry` |
| 三-2 远山不够三维 | 新增独立远景二维程序化山体 `distantRange`（x∈[-1125,1125]、z∈[780,1260]、151×33）：主峰列 + 纵深蜿蜒山脊 + 大/中/小多尺度噪声与脊状沟壑；`distantMountainShade` 按坡度/海拔/太阳高度输出雪量、裸岩、受光、海拔，顶点色区分受光雪/背光冷蓝/裸岩/山脊亮雪 + 空气透视融入雾色；不触碰 `heightAt()` 物理地形 | `DISTANT_RANGE` / `distantMountainHeight` / `distantMountainNormal` / `distantMountainShade` / `paintDistantRange` |
| 三-3 森林包围感 | 森林由 360 扩至 600 棵：边缘 22 / 近侧 196 / 中景 252 / 远景 130（近侧 32、中景 48 个群落中心成簇）；每棵带 `width`（0.82–1.14）与 `tilt`（±0.11 rad）变化，渲染时先平移几何使实例位置为树根，再按 `scale(width,1,width)` 与 `rotation(tilt*0.45, yaw, tilt)` 实例化；树干/各层树冠/雪帽同步处理，保持近景多层、中远景 LOD 合并 | `src/world/mountain.ts` / `addTrees` |
| 四 雪面质感 | 四层：① 大尺度雪包 `terrainMacroNoise`（合成 Shader 注入低频，打破压雪重复感）；② 中尺度压雪带/风吹雪脊与两侧积雪堆积 `terrainBankFactor`（|x| 向走廊外侧抬升）+ 中心平整 `terrainRunFactor`；③ 小尺度雪粒贴图与雪面 Shader 宏观/雪堆法线扰动；④ 动态滑痕/喷雪层。`applyTerrainSnowShader` 用 `onBeforeCompile` 注入 `vSnowWorld`，只改顶点色/粗糙度/法线，不改 `heightAt/normalAt` 物理高度；两侧堆积为可见整体形态而非贴地纯色条带 | `terrainMacroNoise` / `terrainBankFactor` / `terrainRunFactor` / `applyTerrainSnowShader` / `buildTerrain` |
| 五 骑手材质细节 | 程序化 64² 织物经纬高度 → 法线/粗糙度 DataTexture（可平铺、mipmap + 各向异性）应用到雪服/饰边/雪裤/背包/手套；肩部前后拼接线、袖口拉链环、两片口袋嵌线、雪裤侧缝、拉链头等服装结构网格；镜片 `MeshPhysicalMaterial.iridescence` + `envMapIntensity`（头盔/雪板/金属件/雪杖同步提升）；雪板板面装饰片、尾贴、沿板身侧缘的金属板刃（34 站位×2 顶点，法线朝外）；背包独立 `packGroup`，`riderSecondaryMotion` 计算压刃/落地时的背包滚转/俯仰与上身轻微跟随，`updatePlayer` 以阻尼 9 平滑 | `createFabricWeaveTextures` / `SKIER_MATERIAL_SPECS` / `buildSkier` / `createSkiEdgeGeometry` / `riderSecondaryMotion` |
| 六 户外环境反射 | 以 `buildOutdoorEnvironmentScene`（渐变天穹球 + 雪地圆盘 + 远山锥环）替代 `RoomEnvironment`，经 `PMREMGenerator` 预滤波为环境贴图（`ENV_MAP_INTENSITY = 0.25`），`disposeEnvironmentScene` 释放临时几何/材质 | `outdoorEnvironmentTokens` / `buildOutdoorEnvironmentScene` / `disposeEnvironmentScene` |
| 七 天气系统拆分 | `TimeOfDay`（day/dawn/dusk）与 `SkyWeather`（clear/flurries/storm）正交：`composeWeatherTokens` 先取时间基调再叠加天气修正（云量、雾距、灯光强度、雪粒、`overcast` 向阴天色混合）；`resolveSkySelection` 支持 `?time=&weather=` 并兼容旧 `?weather=day|dusk|dawn|snow`；晴雪粒密度 0.06、暴雪 1.0；新增 `backdropWeatherHaze(cloudCover, distance)` 让阴天/暴雪山体向雾色衰减（晴 0 / 薄雾约 0.2–0.3 / 暴雪近层约 0.6、远山约 0.9） | `src/style.ts` / `paintRidgeLayer` / `paintDistantRange` / `src/main.ts` |
| 八 性能与测试 | `scripts/lib/cdp.mjs` 新增 `gitRevision()` 写入 capture/bench/visual-diff 报告（SHA + 分支 + dirty，dirty 忽略 `baselines/` 与评审文档）；`scripts/capture.mjs` 支持 `--time/--weather/--width/--height/--out/--no-build` 与变体子目录；新增 `scripts/lib/png.mjs`（自实现 PNG 解码：RGBA 8-bit、5 种行滤波、`inflateSync`）与 `scripts/visual-diff.mjs`（`npm run visual:diff`，阈值 mean≤6/255、changed≤20%、单像素阈值 24，可 `--capture/--actual-dir/--report/--self-test`）；`scripts/bench.mjs` 写入 SHA；修复 `buildTrailPool` 注释为 1216 段 | `scripts/` / `package.json` / `tests/renderer.test.ts` |
| 九/十 优先级 | 先 P0 天空 → P1 远景山体/雪场/森林/雪面/骑手材质 → P2 环境反射/天气与验收脚本；验收基线在最终构建后重跑 | 本节 10.2 / 10.3 |

### 10.2 截图复检发现并修复的背景问题

重出黄昏/后段截图时发现两处旧背景系统的结构性问题（与三-1/三-2 直接相关），已一并修复：

1. **山脊背面雾色带覆盖天空**：三层山脊材质 `depthTest:false`，旧 `ridgeLayerGeometry` 把“峰线→后坡底”的背面带先绘制、再画前坡，导致背面带大面积盖住天空 Shader，在黄昏呈现成片灰色/橙色水平色块。现只输出 `base → crest` 前坡各带（保留 back 行顶点维持布局），索引顺序与测试同步更新。
2. **相机下降后山体相对抬升 → 浮空山体 + 水平雾色横带**：雪道从起点到 z=1400 下降约 650 m，旧 `ridgeParallaxFactor.y = 0.14–0.24` 只跟随相机一小部分，相机降到 z=760 时山脚裙边（`RIDGE_BOTTOM_Y = -160`）反而高于镜头，山体与地形之间露出整幅平涂雾色横带；同时前坡行全挤在峰顶下方几十米，裙边（base→slope）高达约 200 m。修复：
   - `ridgeParallaxFactor.y` 调为 0.97/0.98/0.99（远层更接近 1），`horizonGlow`/`ridgeMistLayer` 纵向完全跟随相机（`horizonGlow` 平面偏移烘焙进几何，修正其原先被视差覆盖到相机身后而不可见的问题）；
   - `ridgeLayerGeometry` 把前坡行底由 `minHeight*0.52` 下放到 `-minHeight`，岩带/雪坡行覆盖真正的山体高度，裙边只剩底部一段；
   - `paintRidgeLayer` 重做角色着色：裙边/低坡以 `skyHorizon` 为底向山体岩石/积雪融色，岩带/崖顶按高度递增亮度与阴影，避免大片平涂。
3. **暴雪背景过清晰**：新增 `backdropWeatherHaze` 并在三层山脊/远景山体着色末尾向 `fogColor` 融合，暴雪时远山淡入雾中、近层保留轮廓，配合低对比冷色天空/雾与高密度雪粒形成短能见度。

### 10.3 本轮验证记录（实际执行）

- `npm run typecheck`、`npm run build`：通过。
- `npm test`：**146 项**全部通过（含专家意见 4：天空卷云/增强太阳光晕、远景山体几何噪声带限与片元细节 Shader、雪道横向雪包进入 heightAt、森林密度带与连续林线、树宽/倾斜碰撞包围体、天气全矩阵与 low 全时段补偿、环境场景复用真实天空/远山/雪面、区域 SSIM 视觉差异工具与构建元数据校验等断言）。
- 截图基线：用提交 `7287c7c` 构建重出（capture.json/bench.json 均 `gitDirty=false`）——`low/med/high` 各 7 张 + `med/dusk`、`med/storm`、`med/1024x768`、`med/720x1280` 各 7 张，共 49 张；人工复检白天/黄昏/暴雪/竖屏：天空连续渐变无水平色带、远山雪峰与冷蓝阴影/暖色地平线衔接、后段无浮空山体或平涂雾带、暴雪远山淡入雾中。
- `npm run visual:diff -- --self-test` 通过；对上述 7 组配置逐组 `--capture` 重捕获比对全部 PASS（每组 7 张，阈值 mean≤6/255、changed≤20%）。
- `npm run bench -- --quality=low|med|high` 重跑：swiftshader 下 draw calls `223 / 376 / 377`（E18 为 205/332/334），triangles `≈343k / 424k / 424k`，textures `6 / 8 / 10`；软件渲染 rAF 数值不代表真机帧率，真机按 `docs/perf-checklist.md` 人工采样。
- `npm run smoke`（`SMOKE_TIMEOUT_MS=420000 SMOKE_WATCHDOG_MS=420000`）：PASS，34.2 s 到终点、存档/触屏/窄屏/普通模式钩子断言通过、pageErrors=0；`npm run smoke:high`：PASS（framesΔ=15/15、Δz=8.2 m、calls=380、pageErrors=0）。为慢速软件渲染机器把两个冒烟脚本的总 watchdog 改为 `SMOKE_WATCHDOG_MS` 可配（默认 300 s）。

### 10.4 仍未完成 / 后续建议

- 真机 GPU 与其他分辨率（含移动端真机触屏手感）仍未人工采样；swiftshader bench 只作同机回归。
- `visual:diff` 当前阈值对同机 swiftshader 回归有效，不同 GPU 驱动/精度下可能需要放宽 `--max-mean/--max-changed` 或固定 `--dpr=1` 对照。
- 远景二维山体与三层山脊目前并存（山脊负责近中景轮廓、二维山体负责更远的山韵），后续如继续提升可合并为单一带光照/阴影的低多边形山脉网格；骑手仍无骨骼动画与布料模拟。
- 森林 600 棵在 `low` 档的 draw call 增量主要来自实例化分组；如需进一步压缩可在 low 档合并更多 LOD。

### 10.5 专家意见 4（E21 预修）逐条落实

| 专家意见 | 代码落实 | 涉及文件 |
|---|---|---|
| 二-1 天空偏空：增加卷云、多尺度/多方向云、增强太阳辉光与散射，保留大块干净天空 | 天空片元新增 `uvCirrus` 拉伸卷云层（不同方向/尺度、仅高空带保留、覆盖克制），主薄云略降覆盖；太阳宽晕/窄核/低空散射增强（保留既有 `pow(s, 6.0) * 0.34`） | `src/view/renderer.ts` `SKY_FRAGMENT_SHADER` |
| 二-2/三-问题1（P0）远景山体折纸感与欠采样 | `DISTANT_GEOMETRY_NOISE` 去掉几何小尺度项，所有几何分量最细波长 ≥ 4×15 m（≈63 m）；顶点色裸岩噪声也带限；新增 `applyDistantMountainDetailShader` 在片元补细岩石/雪脊，不增加网格采样负担 | `src/view/renderer.ts` `DISTANT_GEOMETRY_NOISE` / `distantMountainHeight` / `distantMountainShade` / `applyDistantMountainDetailShader` / `buildDistantRange` |
| 二-3 森林空间包围感 | 近侧群落 32→54、中景 48→56，新增远景山脚林线 46 群落；`forestDensityAt`/`forestBandAt` 形成局部密集/稀疏/裸岩区并调节群落铺展；总量仍 600 棵 | `src/world/mountain.ts` |
| 二-4/三-问题3 雪面平面感与宏观着色 | `snowPackHeight` 进入 `heightAt()`：中央平整、两侧边缘抬升成雪堆、外缘回落，叠加低频雪包，渲染/`normalAt`/物理共用；Shader 宏观明暗 ±8%/+12%、局部冰面、法线强度 26/3.6、粗糙度扰动增强 | `src/sim/heightfield.ts` / `src/view/renderer.ts` |
| 三-问题2 树宽/倾斜与碰撞不同步 | `treeGeometry` 纳入 `width`（0.7–1.3）与 `tilt`（±0.2 rad），计算树冠宽度缩放与顶部水平偏移上界；`treeCollisionRadius` 使用同一包围体，远近 LOD 共用 | `src/world/geometry.ts` |
| 四 视觉差异检测验收偏松 + `--no-build` 隐患 | `visual-diff --capture` 移除 `--no-build` 自动构建；`ensureBuild` 写 `dist/build-meta.json`（Git SHA + 源码 SHA-256），捕获后 `verifyBuildMeta()` 校验；`png.mjs` 新增四区域检测与 SSIM，`visual-diff` 新增 `--max-region-mean`（默认 8）、`--min-ssim`（默认 0.9）、`--save-golden` 历史黄金基线（不覆盖已有） | `scripts/lib/cdp.mjs` / `scripts/lib/png.mjs` / `scripts/visual-diff.mjs` |
| 五 天气组合验收不足 + low 档亮度 + 户外反射 | `composeWeatherTokens` 对 low 档清晨/黄昏同样叠加 `LOW_TIER_LIGHT_BOOST` 并保留时间基色；新增三时间×三天气×三画质全矩阵测试；`buildOutdoorEnvironmentScene` 复用实际 `SKY_FRAGMENT_SHADER`、`distantMountainGeometry` 环状 4 层远山与 `heightAt` 采样雪面 | `src/style.ts` / `src/view/renderer.ts` |
| 六-1/六-2 性能与真机 GPU | 复核树木实例按变体×远近 LOD 分组（未增数量）；`bench` 新增 `--gpu`（不加 swiftshader 参数）与 `--width/--height`，报告记录 `requestedGpu/width/height`，支持 1920×1080 med、2560×1440 high、720×1280 low/med 采样 | `scripts/lib/cdp.mjs` / `scripts/bench.mjs` |
| 六-3 测试统计不一致 | 新增 `scripts/test-stats.mjs`（`npm run docs:check`）统计 `test()` 声明数并校验 README 与本文档；当前源码声明与运行均为 146 项 | `scripts/test-stats.mjs` / `package.json` / `README.md` / `docs/graphics-improvement-plan.md` |

验证记录（仅命令行/静态，未启动 GUI 或截图）：`npm run typecheck`、`npm test`（146/146 通过）、`npm run build`、`npm run docs:check`、`npm run visual:diff -- --self-test` 均退出码 0；真实 GPU 帧率与新的截图基线需在有浏览器的环境用 `bench --gpu` 与 `capture`/`visual:diff --capture` 重出，未在本次静态验证中伪造。

第 2 轮复核补充（保留第 1 轮已通过项，仅修正薄弱点）：
- 渲染与碰撞的树宽/倾斜夹取集中到 `geometry.ts` 的 `TREE_WIDTH_MIN/MAX`、`TREE_TILT_LIMIT`、`treeVisualWidth/treeVisualTilt`，`renderer.ts addTrees` 与 `treeGeometry` 共用同一函数，避免两处 clamp 漂移；测试覆盖超界/NaN 输入与包络一致。
- `snowPackHeight` 两侧雪堆外缘叠加 `snowBankWindFactor` 沿程风吹小雪脊调制（0.76–1.0），仍保持在 `heightAt` 物理高度场与幅度上界内；测试覆盖沿程起伏与左右对称。
- `capture.mjs` / `bench.mjs` 在构建后读取 `dist/build-meta.json`，把实际构建的 `sourceHash` 与 `buildMeta` 写入 `capture.json` / `bench.json`（不再只记录仓库 `gitRevision()`），使基准报告可追溯实际运行产物。

第 3 轮复核补充（继续修正薄弱项，不重复前两轮）：
- 从 `visual-diff.mjs` 抽出纯函数 `evaluateImageComparison` 到 `scripts/lib/png.mjs`：局部区域均值/SSIM 超限时即使全图 `meanAbsDiff < 6/255` 也明确判失败；新增测试用单像素局部变化验证“全图均值合格但区域拦截”和 SSIM 单独拦截。
- `visual-diff` 新增 `--compare-golden`：读取 `baselines/golden/<quality>/<variant>` 与实际截图逐张输出前后 `meanAbsDiff/changedRatio/SSIM/区域` 对照并写入报告 `golden` 段（不改变现有基线 PASS/FAIL 门禁）。
- 构建元数据新增 `assetHash = distAssetsHash()`（对 `dist` 除 `build-meta.json` 外实际产物做 SHA-256），`verifyBuildMeta()` 同时校验 Git 提交、`sourceHash`、`assetHash`，防止构建后产物被替换/缺失；源码哈希与资源哈希均在测试中验证确定性。
- `snowSurfaceFbm` 倍频使用 `FBM_OCTAVE_LACUNARITY` 常量而非重复字面量 `2.03`，与 `snowFbmFinestWavelength` 保持同一参数来源。
- 本轮未新增 `test()` 声明（仍为 134 项），通过既有测试追加局部超限/资源哈希断言；README/graphics-plan 统计同步并由 `npm run docs:check` 校验。

第 4 轮复核补充（继续修正薄弱项，不重复前三轮）：
- 修复 `bench` 真机/高分辨率采样会覆盖仓库默认 `baselines/<quality>/bench.json` 的问题：新增纯函数模块 `scripts/lib/perf.mjs`（`benchVariantName` / `benchOutputRelativePath`），默认 1280×800 软件档仍写基线路径，非默认分辨率或 `--gpu` 自动落 `baselines/<quality>/<variant>/bench.json`，并支持 `--out=<json>` 显式覆盖；`tests/bench-output.test.ts` 覆盖默认/720×1280/2560×1440/真机 GPU/组合变体/自定义输出路径。
- `bench.mjs` 新增 `BENCH_TIMEOUT_MS` 可配置总超时（默认 180000 ms，供真机高分辨率采样按需放宽），报告增加 `outputPath` 便于追溯采样落盘位置。
- 本轮新增 1 个 `test()` 声明（`tests/bench-output.test.ts`），测试统计更新为 135 项；README/graphics-plan 同步并保持 `npm run docs:check` 通过。

第 5 轮复核补充（继续修正薄弱项，不重复前四轮）：
- 户外环境场景的四向远山原先分别构建 4 份 `distantMountainGeometry` 变换几何；现只构建 1 份带真实坡度/海拔/太阳方向着色的远景几何与 1 份材质，四个网格共享几何并按 `rotation.y` 旋转实例，减少重复顶点/颜色计算与内存。`disposeEnvironmentScene` 改为用 `Set` 按引用去重释放共享几何/材质，避免重复 dispose。
- 环境天空的 `uCloudColor`/`uCloudShade`/`uSunStrength` 改为与主渲染 `applySkyUniforms` 同一公式（雾色混合雪白与太阳暖色/天顶色、随太阳高度与云量变化），不再使用固定雪白云色与固定 0.8 强度；测试校验公式一致与云色非固定值。
- 现有测试内追加共享几何/四向旋转/去重释放与天空 uniform 断言，未新增 `test()` 声明（仍为 135 项）。

第 6 轮复核补充（继续修正薄弱项，不重复前五轮）：
- 修复 `evaluateImageComparison` 选项归一化把 `Infinity` 误判为非有限值并回退到默认阈值的问题：改为仅拒绝 `NaN`/非数字，保留无限阈值语义（黄金基线对照 `--compare-golden` 传 `Infinity` 时真正不设门禁），测试追加 Infinity 阈值断言（尚在既有测试内，仍 135 项）。
- `visual-diff` 新增 `--strict-build`：在 `--actual-dir` 模式跳过重捕获时仍强制校验 `dist/build-meta.json` 的 Git 提交、`sourceHash`、`assetHash`，避免拿旧构建产物做回归验收；文档同步说明。
- 端到端静态复核：使用 `node scripts/visual-diff.mjs --quality=med --actual-dir=baselines/med --strict-build` 对仓库既有 med 基线自比较（无浏览器/无截图生成），验证 `--actual-dir` + 严格构建校验 + 区域/SSIM 全链路 PASS。

第 7 轮复核补充（最终复核，保留前六轮通过内容）：
- 区域验收补齐“变化像素比例”门槛：`evaluateImageComparison` 新增 `maxRegionChanged`（默认 0.35，对应 CLI `--max-region-changed`），失败区域判定同时检查 `meanAbsDiff`、`changedRatio`、`ssim`；测试新增“区域均值/SSIM 宽松但区域 changedRatio 超限仍拦截”的断言（仍在既有测试内，声明数保持 135）。
- 逐条核对专家意见 4 全部条目在累计 diff 中均有对应源代码改动；遗留的 `docs/专家意见.md`、`docs/专家意见4.md`、`.workbuddy/`、`ref/` 保持未修改。
- 最终复核命令：`npm run typecheck`、`npm test`、`npm run docs:check`、`npm run build`、`verifyBuildMeta()`、`npm run visual:diff -- --self-test`、`node scripts/visual-diff.mjs --quality=med --actual-dir=baselines/med --strict-build` 均 PASS。

---

## 11. 外部美术参考对齐与多轮审查记录（2026-12-24）

> 参考来源：`ref/美术参考/外部美术参考图片合集.md`（低多边形雪场全景、积雪松林/林线、压雪机梳齿纹理、滑雪者模型与喷雪、跳台设施、黄昏雪山冷暖、雪山环境反射、竞速滑雪 HUD）。仅提取视觉参数与手法，不拷贝外部图片/模型。

### 11.1 分类 → 代码落点

| 参考分类 | 现有落点 | 本轮新增/强化 |
|---|---|---|
| 压雪机梳齿纹理（尺度/方向/受光） | `terrainGroomedHeight` 40 周期主沟槽 + 法线/粗糙度贴图 | `terrainGroomerLaneHeight`：2 条压雪机行道（沿 y 深浅变化）+ 80 周期细棱，写入高度场与粗糙度（`src/view/renderer.ts`） |
| 雪山环境与反射（天空/远山/雪地） | `buildOutdoorEnvironmentScene` 复用天空 Shader、远山、雪面 | 增加 `env-sun` 太阳圆盘与 `env-forest` 环绕松林/雪帽（InstancedMesh 共享锥体几何），由 `outdoorForestSpecs` 固定种子生成 |
| 旗门/终点与雪场设施 | 终点门低矮横幅 + 红白饰条 | 程序化红白棋盘格 `finishBannerCheck` / `createFinishBannerTexture` 应用到横幅与杆顶小旗，高度不超过立柱 |
| 竞速滑雪 HUD（速度仪表/赛道信息） | 速度数值 + 换刃/重心仪表 | 速度填充仪表（按 `MAX_SPEED` 换算满量程）与赛道进度条（起点→`FINISH_Z`），`src/ui/hud.ts` + `index.html` CSS |

### 11.2 修订提交（基线 `5fff93a`）

- `b176cce` art: add HUD speed gauge and course progress meters
- `18586cb` art: add groomer-lane corduroy detail to snow normal/roughness
- `df844c5` art: add sun disc and pine forest ring to outdoor reflection scene
- `d5d017d` art: add checkered finish banner and pole pennants
- `5d96dcb` test: cover groomer corduroy, reflection forest, finish checker and HUD meters
- `1d30ce6` art: tint snow and spray particles with weather backlight (round 4 review)
- `5a3101b` art: add instanced ramp safety nets beside kickers (round 5 review)
- `5749b43` perf(art): cache HUD gauge/progress values to avoid per-frame strings and style writes (round 6 review)
- `d5c62a6` fix(art): color-manage snow and spray particle shaders (review round 7)
- `00d7ee2` art: replace flat translucent ramp nets with procedural diamond mesh texture (review round 8)
- `a1aebfd` art: add terrain-conforming checkered finish line and mipmapped banner texture (review round 9)
- `75588fb` fix(art): tint unlit trail stamps with weather snow palette (review round 10)
- `24143a4` perf(art): instance course poles and flags into two draw calls (review round 11)
- `c1ed219` perf(art): instance ramp entry poles and flags into two draw calls (review round 12)
- `bc34787` art: share terrain macro snow shader on kicker ramps (review round 13)
- `65fd7c9` feat(art): mark kicker/flag positions on HUD course progress (review round 14)
- `3149c89` perf(art): cache HUD text, timer and meter updates by value (review round 15)
- `46e604b` perf(art): reuse scratch colors in weather transition lerp (review round 16)
- `6f55124` perf(art): short-circuit HUD ramp tick rebuild by ramps reference (review round 17)
- `76427ec` feat(art): add warm high-speed state to HUD speed gauge (review round 18)
- `2f2420e` fix(art): clear HUD ramp ticks when course ramps become empty (review round 19)

### 11.3 三轮审查记录

- **轮 1（自审）**：发现终点杆顶小旗中心高于立柱 0.12 + 旗高一半，可能超出既有低矮终点门屏幕遮罩范围；修复为挂在立柱顶段内侧且下移，整体高度不超过 `poleHeight`，补无 DOM 环境棋盘格贴图回退断言（`37bff12`）。
- **轮 2（静态一致性）**：发现新增压雪权重/相位、行道半径与树高/雪帽比例、小旗偏移/尺寸等魔法数字；全部提取为具名常量（`TERRAIN_CORDUROY_*`、`OUTDOOR_FOREST_*`、`FINISH_PENNANT_*` 等），未引入硬编码新色值，全部复用 `STYLE` 与天气 token，HUD 更新无每帧新对象（`433f92e`）。
- **轮 3（回归审查）**：`git diff 5fff93a HEAD --stat` 仅含参考美术相关文件（7 个）；补共享松林锥体几何 dispose 去重断言，确认无物理/存档/输入规则改动；末轮零阻塞问题。

- **轮 4（参考补充审查）**：重读参考分类发现“刻滑/逆光颗粒”与“黄昏雪山暖光”尚未落到雪粒/喷雪材质——`snowMaterial`/`sprayMaterial` 的 `uColor` 仍固定白色，黄昏时粒子与暖色天空脱节。新增 `snowParticleTint(snowTint, sunColor, cloudCover)`（雪白混当前雪面色，再按云量削弱太阳暖色），并在 `applyWeather` 中同步写入雪粒与喷雪 `uColor`；`applyWeather` 每帧只调用 `Color.set()`，不新建对象/纹理；补黄昏偏暖、暴雪回灰白、非有限输入与天气接入断言（`1d30ce6`）。
- **轮 5（场景设施参考对齐）**：参考“跳台与雪场设施（安全网）”在现有跳台入口旗杆之外仍缺周边安全网。新增 `rampSafetyNetLayout()`（覆盖跳台后半段与唇口外 3.4 m 落地缓冲、左右镜像、位于滑行面外侧 0.95 m），在 `addRamps` 用两套共享 `InstancedMesh`（立柱/网面）实例化，避免逐立柱 draw call；纯渲染、不参与碰撞，补布局范围/镜像/非法输入回落与实例化接入断言（`5a3101b`）。
- **轮 6（静态性能回归）**：复核 HUD 更新路径发现上一轮虽缓存了宽度字符串，但每帧仍构造 `toFixed` 字符串与 `String(speedKmh)`，且在数值未变时比较字符串；改为数值缓存（`lastSpeedKmh`/`lastGaugePercent`/`lastProgressPercent`/`lastProgressRounded`），仅在数值变化时格式化/写样式/写 `aria-valuenow`，补静态断言；同时确认安全网网格仅两套实例化、未新增逐帧分配，渲染循环与物理/存档/输入规则无意外改动（`5749b43`）。
- **轮 7（着色色彩管理复核）**：发现轮 4 的黄昏暖色粒子经 `THREE.Color` 线性化后，雪粒/喷影片元着色器未包含 tone mapping / colorspace 输出转换（原仅白色 #ffffff 时不明显），会导致暖色偏暗偏橙；抽出 `SNOW_FRAGMENT_SHADER` 并在雪粒/喷雪片元末尾按序加入 `tonemapping_fragment`、`colorspace_fragment`，补输出链顺序与接入断言（`d5c62a6`）。
- **轮 8（安全网材质参考精修）**：轮 5 的安全网为整块半透明色板，与参考“安全网”网格质感不符；新增 `rampNetThreadAt()` 菱形网线纯函数与 `createSafetyNetTexture()`（64² 透明底橙红网线贴图，周期连续、覆盖率约 0.44），材质改为贴图 + `alphaTest 0.35` + 各向同性/三线性过滤，无 DOM 时回退半透明色板；补网线周期/覆盖率/接入断言（`00d7ee2`）。
- **轮 9（终点设施参考补全）**：终点门只有立面横幅，低角度终点机位雪面缺少落地终点标记且横幅贴图未开 mipmap；新增 `finishLineStripData()` 按 `heightAt` 分列贴地并统一抬高 0.045 m 的 16×1 棋盘格终点线（仅渲染，不参与碰撞），横幅贴图改为三线性 mipmap + 4× 各向异性，补贴地/UV/索引/非法输入断言（`a1aebfd`）。
- **轮 10（天气一致性回归）**：复核无光照材质发现滑痕实例 `MeshBasicMaterial` 使用固定 `snowTrack`/`terrainSnowLight`，不受雪面 `tokens.snowTint` 染色，黄昏/暴雪雪痕会与雪面脱节；新增 `trailWeatherPalette(snowTint)` 并在 `applyWeather` 同步 `trailTrackColor`/`trailSnowColor`，白天保持原色、黄昏暖化、非法 tint 回落白天色，补纯函数与天气接入断言（`75588fb`）。
- **轮 11（旗门绘制性能/结构复核）**：`addTrailMarkers` 原每根旗杆/旗面各建独立 Mesh（整条雪道 84 次 draw call），与参考竞速旗门每 40 m 一对的布局不符性能预算；抽出 `trailMarkerSpecs()`（42 个贴地左右对称标记、红蓝 80 m 分段交替），渲染改为旗杆/旗面两套 `InstancedMesh`（2 次 draw call），旗杆用 `instanceColor` 保留红蓝交替；补规格对称/贴地/交替与实例化断言（`24143a4`）。
- **轮 12（跳台入口绘制性能）**：`addRamps` 入口旗杆/旗面原每跳台 4 个独立 Mesh（4 跳台共 16 次 draw call）且依赖已无其他调用者的 `applyShadowFlags`；改为全跳台共享 `ramp-entry-poles`/`ramp-entry-flags` 两套 `InstancedMesh`（2 次 draw call），旗面加 `side*0.35` 朝向与雪道旗门一致，移除未使用的 `applyShadowFlags`；补接入断言（`c1ed219`）。
- **轮 13（跳台雪面材质一致性）**：跳台雪面材质仅挂地形法线/粗糙度贴图，未复用宏观雪包/两侧雪堆/压雪粗糙度注入，与周围雪地在近景明暗上脱节；`addRamps` 中对共享 `snowMat` 调用 `applyTerrainSnowShader(snowMat)`，与地形共享 `terrain-snow-macro-v1` 着色器缓存键，保持顶点色/物理碰撞不变，补缓存键与接入断言（`bc34787`）。
- **轮 14（HUD 旗门/跳台提示参考对齐）**：参考 Ski Challenge HUD 的“赛道信息/旗门提示”，进度条只有百分比无法看出跳台位置；新增 `rampProgressTicks()` 纯函数并在 `Hud.update` 按 `world.ramps` 配置变化时重建 `.hud-progress-tick` 金色刻度（`main.ts` 传入 `ramps: world.ramps`），刻度重建带 `lastRampKey` 缓存避免每帧写 DOM；补纯函数过滤/范围/缓存断言（`65fd7c9`）。
- **轮 15（HUD 其余字段静态性能）**：轮 6/14 只缓存速度/进度/刻度，距离/落差/时间/评分/滞空/种子/最佳成绩/换刃重心仪表仍每帧格式化并写 DOM；改为按数值缓存（`lastDistanceM`/`lastTimeTenths`/`lastEdgeMeter`/`Object.is(bestTime)` 等），未变化帧不写文本/样式，补静态断言（`3149c89`）。
- **轮 16（天气过渡分配复核）**：`lerpWeather()` 在 1.5 s 过渡期间每帧为 9 个颜色字段新建 18 个 `THREE.Color`；抽出 `lerpWeatherHex()` 复用模块级 scratch Color，保持线性空间插值结果与旧 `Color.lerp` 逐值一致（端点/夹取/非有限回落断言），`lerpWeather` 内不再包含 `new THREE.Color`（`46e604b`）。
- **轮 17（HUD 刻度帧分配）**：轮 14 的跳台刻度虽只在键变化时重建，但每帧仍执行 `ramps.map(...).join(",")` 分配临时数组/字符串；增加 `lastRampsRef` 引用短路，仅在 `ramps` 数组引用变化时才计算键，主循环同一 `world.ramps` 下零分配，补静态断言（`6f55124`）。
- **轮 18（速度仪表参考状态）**：参考竞速 HUD 高速反馈，新增 `SPEED_GAUGE_HOT_PERCENT = 80` 与 `speedGaugeHot()`，速度达到满量程 80% 时给仪表填充切换暖色警示渐变（`hot` 类，布尔缓存只在跨阈值时切类）；补阈值上下/非有限/样式接入断言（`76427ec`）。
- **轮 19（HUD 刻度边界回归）**：轮 17 的 `ramps && length > 0` 条件在 `ramps` 变为空时不会清除旧刻度，且 `undefined` 与 `null` 归一前可能每帧重算键；改为 `info.ramps ?? null` 引用比较，空列表也移除 `.hud-progress-tick`，补静态断言（`2f2420e`）。

### 11.4 验证命令（静态/命令行，无浏览器/GUI）

- `npm run typecheck`：通过。
- `npm test`：146/146 通过。
- `npm run docs:check`：PASS（README 与本文档 146 项一致）。
- `npm run build`：通过（tsc + vite build + build-meta）。
- `node scripts/visual-diff.mjs --self-test`：PASS。
- 未执行真机 GPU/浏览器截图重采：本轮未伪造新基线；旧基线需在有浏览器环境用 `capture`/`visual:diff --capture` 重出。
