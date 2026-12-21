# Gate 0 参考笔记（禾木滑雪模拟器 → 本地学习版）

> 记录日期：2026-12-19（第二轮复核补充了官方 iframe 可见文案与公开镜像 HTML 证据）。本文件严格区分三类信息：**实证**（实际抓取到的页面内容/官方 iframe 静态 DOM/公开镜像 HTML）、**推断**（尚未实测，待用户确认）、**本片段自定**（本仓库的实现选择）。Gate 0 未确认的项目只进入升级项，不扩张首期范围。未复制、未下载内置任何原版 JS/美术/数据。

## 1. Gate 0 检查结果

| 检查项 | 状态 | 依据与说明 | 首期处置 |
|---|---|---|---|
| 原页面结构 | 实证 | B 站壳页 `https://www.bilibili.com/toy/hemu-ski` 标题「禾木滑雪模拟器」，HTML 内 iframe 指向 `https://www.bilibilitoy.com/toy/hemu-ski/62068468480000-v118166/index.html`；manifest 的 `start_url` 为 `/toy/hemu-ski/` | 以官方 iframe 静态 DOM 为 Gate 0 主要证据；未执行/逆向混淆脚本 |
| 骑行操作 | 已实证（静态文案） | 官方 iframe 可见帮助：`A / D 换刃 · W / S 移动重心 · C 刹车 · 空格起跳`；另有 `← → A D 转弯`、`空格 跳，按住蓄力`、`↓ S 压低加速，慢的时候撑杖`、`↑ ↓ W S 压板头 · 压板尾`、`Shift 压低加速，慢的时候撑杖`、`C 按住刹车`。具体 S 在「重心/加速」间的上下文优先级与蓄力曲线未实测 | 保留现有 `SkiInput` 字段与键位语义；不新增加速；`Space` 仍为单次 ollie（差异声明中注明原版按住蓄力） |
| 骑行加速（Shift/压低/触屏加速） | 已实证存在，未实现 | 官方帮助把 `↓/S` 与 `Shift` 标为「压低加速，慢的时候撑杖」，触屏说明有独立「加速：按住压低，慢的时候自动撑杖 / 低速蹬雪，高速压低身体」；公开镜像有 `W walk · Shift run`（步行/奔跑）语义。二者不矛盾：Shift 在骑行中是压低/加速，在镜像 on-foot 中是奔跑 | 不直接注入速度；作为下一片候选按有界效应实现（收身减阻系数、上限封顶），补「加速不破坏能量约束」测试并递增 `RULESET_VERSION`；需用户确认后实施 |
| 相机航向契约 | 已实证（原版非固定） | 官方帮助：`V 切换 · Shift+V 上一个 · 右键拖动或 I J K L 环顾`，松开右键自动回正；触屏「双指拖动环顾四周」；设置可调鼠标灵敏度/反转轴。公开镜像也有 Mouse look | 首期保持现有「固定沿滚落线后上方跟随」为明确简化，不实现自由环顾；差异写入 README |
| 失败/摔倒规则 | 未实证 | 官方 iframe v1.6.58 可见文案未找到「摔倒/失败/Ragdoll/Realistic」；公开镜像（版本未证实与官方一致）设置中有 `Realistic riding` 与 `Ragdoll falls`（"a crash throws your body down the slope by physics"）。判摔阈值、是否默认开启、失败后重开流程均未知 | 不引入 `crashed`；碰撞仍为推出 + 减速 + 可继续滑行；失败/摔倒仅列为升级项 |
| 触屏布局 | 已实证（原版结构） | 官方 iframe 触屏说明：左右拖动换刃、上下拖动移重心、屏幕按键起跳/刹车、另有「加速」按住压低、两指拖动环顾；公开镜像 DOM：左下浮动摇杆 + 右侧拇指按钮组（按钮随状态变化） | 本片段自定：单摇杆 X→`edge`、Y→`weight` + 右下刹车/跳跃两键；无加速键、无环顾手势；方向和左右布局与原版一致，差异见 README |
| 跳台是触发圈还是实体坡面 | 部分实证 | 官方 iframe 文案有「跳台路线」「落地跳数」「每跳按动作难度(45)/滞空(30)/落地(25)计分」「绕过台口计零分」，说明存在台口/落地判定；但静态 HTML 无法确认是否实体坡面碰撞或触发几何 | 首期保留圆形触发 + 一次守卫 + 高度窗口，不做实体板面碰撞；实体坡面列为升级项 |
| 计分口径 | 已实证（原版规则） | 官方 iframe：「跳台路线完赛」「花式总评 / 100」「全程用时」「滑行距离」「落地跳数」「下滑事件」；每跳动作难度 45 分、滞空 30 分、落地 25 分，总评取全线平均，绕过台口计零分 | 首期保留现有近似 `jumpScore`（滞空/跳台奖励）与 `bestTime/bestScore/bestDistance` 字段；不声称与原版 45/30/25 总分一致 |
| 种子与山 | 已实证（原版机制） | 官方 iframe：「每座山由一个编号生成。地址栏里的 `#seed-编号` 发给别人，就是同一座山」「今日之山每天一座，所有人同一座，北京时间零点换」「从山顶一口气滑完前三段，会记下你的用时」 | 本片段自定 `?seed=<n>` 单座 `hemu-main` 山 + 830 m 终点；`#seed`/每日山/多山/分段计时未实现，列为差异 |

## 2. 实证细节（第二轮补充）

### 2.1 B 站壳页与官方 iframe

- B 站壳页 HTML 给出 iframe：`https://www.bilibilitoy.com/toy/hemu-ski/62068468480000-v118166/index.html`；官方 iframe 文档 `<title>吉克普林 · 立体雪场 / Jikepulin Ski Atlas</title>`，`<meta name="version" content="1.6.58">`，操作说明标题是 `CONTROLS · 操作说明`。
- 官方 iframe 的脚本 `./toy-ski.js` 约 586 KB 且为混淆代码，本轮未执行、未反混淆、未复制；结论只来自静态 DOM 文案。
- 官方可见文案确认存在：双板/单板、男女角色、换装、头盔/雪服/雪裤、雪板皮肤、环境/时段/天气（T/X）、视角（V）、今日之山/换山（R）、雪场地图（B）、缆车（E）、路段（N）、拍照、版本对比、静音/全屏（M/F）等；本片段均未实现，见 README 差异表。
- 官方静态 HTML 未包含：`Ragdoll`、`Realistic`、失败/摔倒说明、确切结束/终点判定文案；`toy-ski.js` 混淆无法静态确认，故失败规则仍属未实证。

### 2.2 公开镜像 HTML（版本对齐未证实）

- 公开镜像 `https://eric1hua.github.io/hemu-ski/` 页面标题 `Hemu Ski`，版权标注 `© 2026 eric1hua`，英文 UI；与官方 iframe 的 v1.6.58 是否完全同版无法从页面证实，仅作为辅助证据。
- 镜像 DOM/可见文案：
  - 触屏：`#touch` 为左下浮动贴片摇杆 + 右侧拇指按钮组（注释称按钮随当前状态变化）。
  - 按键提示：`F switch board / on foot`、`W walk · Shift run`、`A / D turn · S stop`；触屏 `push the stick up to walk, all the way out to run`。
  - 设置：`Mouse look`；`Realistic riding`（刻滑保速、换刃泵速有上限）；`Ragdoll falls`（开启 realistic riding 后摔倒由物理抛出）。
  - 好友联机（Invite a friend / Join / Copy link）、换装与颜色、单双板（Snowboard/Skis）、天气/时段/极光、动作（On foot only，X 停止）等。
- 镜像 JS chunk 可读字符串与 HTML 提示一致：`ShiftLeft/ShiftRight`、`KeyW/ArrowUp` 与 tuck/walk、`KeyS/ArrowDown` 与 brake、`Space` jump；`walk=tuck`、`run=Shift`；角色/载具另有 `KeyF`、`KeyV`、`KeyM` 等。未复制其实现。
- 搜索摘要中的「好友联机 / 换装」与 B 站视频标题相符，但属于二手线索，未逐条验证。

### 2.3 与首轮记录的差异（更正）

- 首轮记录称「官方页面只能静态读到标题，W walk/Shift run 疑似步行、骑行语义待实测」。第二轮确认：
  - B 站壳页可进一步定位到官方 iframe，静态 DOM 含完整操作说明与计分/种子文案；
  - `W walk / Shift run` 确为镜像的步行/奔跑语义，但**不能**据此否定 Shift 在骑行中的「压低加速」——官方帮助同时明确列出 Shift/压低加速与触屏加速；
  - 相机在原版中支持视角切换与自由环顾，并非固定相机。

## 3. 推断（待用户确认/实测）

1. 官方 `S` 同时出现在「压低加速」与「W/S 移动重心」说明中，可能是不同模式/面板合并展示；实际按键优先级、长按加速收益曲线、是否影响能量/速度上限需实测或源码核对。
2. 原版跳台判定可能是「台口/落地」触发式而非实体坡面，但无法从静态 HTML 证实。
3. 原版失败/摔倒可能存在于混淆脚本或镜像版本中，阈值（法向速度/侧倾/落地角度）与重开流程未知。
4. 原版雪道/山体为真实地形与多山/缆车/地图体系，本学习版只取「解析坡面 + 种子布置」的同类骨架，不追求地图规模。
5. 原版计分满分 100 为「动作难度 45 + 滞空 30 + 落地 25」的全线平均；本片段 `jumpScore` 只是可玩性近似。

## 4. 本片段自定（已实现/已约定）

### 输入

- 键盘：`A/D` 或 `←/→` → `edge`；`W/S` 或 `↑/↓` → `weight`；`C` → `brake`；`Space` → `jump`（单次 Ollie）；`P/Esc` 暂停；`R` 重开。暂不绑定 `Shift` 加速、`V` 视角、`B` 地图等原版按键。
- 触屏：单摇杆 X 轴 → `edge`、Y 轴（向上为正）→ `weight`；右下「刹车」→ `brake`、「跳跃」→ `jump`；`pointer-events` 仅控件自身开启，`touch-action: none`，每个控件跟踪独立 `pointerId`（跳跃按钮也按指针集合管理 active 态），处理 `pointerup` / `pointercancel` / `lostpointercapture`，窄屏隐藏底部键盘提示并缩放 HUD 避免与摇杆重叠。
- 键盘与触屏合并时 `edge/weight` 相加并夹取到 `[-1, 1]`，布尔量取或；`weight` 始终保留。
- 加速：首期不实现。若用户确认进入下一片，按官方「压低加速」以有界收身减阻系数实现（封顶、不直接注入速度），补能量约束测试并递增 `RULESET_VERSION`，不为加速替换现有 `SkiInput`。

### 三维碰撞几何（物理与渲染共用）

- 玩家胶囊：脚底 `state.y`，头顶 `state.y + PLAYER_HEIGHT`（`PLAYER_HEIGHT = 1.9`），半径 `PLAYER_RADIUS = 0.6`。
- 树：树干圆柱从地表 `tree.y` 到 `tree.y + 1.1 * scale`、半径 `0.26 * scale`；树冠圆锥底在 `tree.y + 1.0 * scale`、顶在 `tree.y + 4.4 * scale`、底半径 `1.35 * scale`。渲染与物理共同引用 `src/world/geometry.ts` 的常量与函数，不引入 Three.js 类型。
- 岩石：中心 `rock.y + 0.45 * radius`，竖半高 `0.85 * radius * scale`；渲染缩放 `x=1.25r / y=0.85r·scale / z=1.0r` 且带旋转，水平包围半径取三个半轴最大值（通常 `1.25r`，高 scale 时可能为竖半高），避免高岩石倾斜后水平范围被低估。
- 碰撞结论保持既有语义：仅当玩家胶囊与树/石竖直范围有交叠时推出并施加 `COLLISION_SLOW`，可继续滑行；腾空且高于顶部时不拦截；落地后恢复贴地碰撞判定。
- 首期不引入 `crashed` 状态、不把碰撞当失败条件；原版 ragdoll 仅见公开镜像，未实证。

### 跳台

- 保留 `Ramp` 圆形触发（`radius/kick/speedFactor`、`rampArmed` 一次性守卫、与 ollie 共用 `jumpGuard`）。
- 触发高度窗口：`|state.y - ramp.y| ≤ RAMP_TRIGGER_HEIGHT (3)`；对多种子采样，跳台圆内与 `ramp.y` 最大高差约 2.1–2.15 m（见计划基线），窗口覆盖正常坡面。悬空/高度不匹配的跳台不触发。
- 落地仍以 `state.y ≤ terrain(x,z) + LAND_EPS && state.vy ≤ 0` 为准，落地后回地表高度；不做实体坡面碰撞，原版「绕过台口计零分」的评分未实现。

### 存档与版本

- 参数在 `src/config.ts`；单一 `RULESET_VERSION = 2`（碰撞/世界生成/规则变化均需递增），赛道标识 `TRACK_ID = "hemu-main"`。
- v2 键：`snow-learning:save:v2:seed=<seed>:track=<track>:tune=<tuningVersion>`，`tuningVersion` 取 `RULESET_VERSION`。冒烟脚本从 `src/config.ts` 读取这两个常量生成期望键与 HUD 规则文案，不硬编码版本号。
- 旧键 `snow-learning-save-v1` **只读**，不迁移、不写回；v1 成绩不显示为当前可比最佳，仅在 HUD 以「历史 v1 成绩不可比」提示，并已由冒烟验证旧键字符串不被改写。
- `muted` 为全局设置，独立存于 `snow-learning-settings-v1`，不随 seed/track/tune 复制；首次读取时可只读继承 v1 的 `muted` 初值。
- HUD 显示当前 seed、规则版本与当前 scope 对应最佳成绩。

### 测试与冒烟

- 自动阻断：`npm test`（`node:test`）与 `npm run build`，以及 `scripts/smoke.mjs` 的可重复浏览器冒烟（系统 Edge/Chrome + CDP，不依赖 Playwright；找不到浏览器时跳过并记录，`--strict` 可改为失败）。
- 测试模式：URL `?test=1` 禁用失焦/隐藏标签自动暂停；`?touch=1` 强制显示触屏控件。冒烟使用 `?seed=<n>&test=1`，不缩短赛道，自然滑行到 `z ≥ 830`（默认种子约 34 s，脚本允许 120 s）。
- 冒烟覆盖：加载、规则版本/种子、短程输入驱动 `edge` 计量、`R` 重开、自然完赛、v2 存档读回、重载后最佳保持、注入 v1 旧键后的只读/不可比提示、触屏摇杆同时驱动 `edge/weight` 与松手回中、刹车/跳跃按钮、控制台零错误。
- Playwright 与性能门槛不纳入首期阻断，见 `docs/e2e-plan.md`、`docs/perf-checklist.md`。
