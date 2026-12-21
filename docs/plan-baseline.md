# 最小切片实施基线（Gate 0 后）

## 1. 启动时检查到的仓库现状

- 基线测试：`npm test` 为 20 项全绿（`heightfield` 4、`mountain` 4、`ski` 12）；`node -v` 为 v24.19.0。
- 运行环境：无 git 仓库；已有 `dist/`、`node_modules/`；本机存在 Edge（`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`）与 Chrome。
- 现有文件与职责（修改前）：
  - `src/config.ts`：物理、地形、碰撞、跳台常量；原无 `tuning.ts`、无规则版本号。
  - `src/sim/heightfield.ts`：解析高度场与走廊宽度；`FINISH_Z = 830` 为静态常量。
  - `src/sim/ski.ts`：`SkiInput { edge, weight, brake, jump }`、固定步长状态机、地面/空中分支、越界重置、卡死、跳台、障碍碰撞；原碰撞为二维圆柱，未判高度。
  - `src/world/mountain.ts`：`Tree { x,y,z,scale,tone }`、`Rock { x,y,z,radius,scale,rot,tone }`、`Ramp`、`generateWorld(seed)`；无几何尺寸字段。
  - `src/view/renderer.ts`：Three.js 渲染；树/石尺寸常量只存在于本文件；相机固定沿滚落线。
  - `src/input.ts`：仅键盘 `edge/weight/brake`，`Space` 由 `main.ts` 消费为 `jump`。
  - `src/main.ts`：阶段 `playing | paused | finished`；`blur` / `visibilitychange` 自动暂停；单局结束写入 `recordRun`。
  - `src/persistence.ts`：v1 单键 `snow-learning-save-v1`，含 `muted`，未按 seed 隔离。
  - `src/ui/hud.ts`、`index.html`：HUD 与样式；`#hud-root` 为 `pointer-events: none`，无触屏控件。
  - 测试：`tests/heightfield.test.ts`、`tests/mountain.test.ts`、`tests/ski.test.ts`。

## 2. 首期最小切片（已实施）

| 事项 | 改动文件 | 说明 |
|---|---|---|
| 共享碰撞几何与玩家胶囊 | `src/world/geometry.ts`（新增）、`src/view/renderer.ts`、`src/config.ts` | 树干圆柱/树冠圆锥/岩石竖直范围/玩家胶囊统一由共享函数给出；渲染复用同一批常量；物理不导入 Three.js。第二轮补充：岩石带倾斜，水平包围半径取三个半轴最大值，避免高 scale 岩石水平范围被低估。 |
| 三维树石碰撞 | `src/sim/ski.ts` | 仅在竖直方向交叠时推出 + 减速；腾空高于顶部不拦截；空中碰撞不再强制贴地；落地后恢复判定；保留可继续滑行、无 `crashed`。 |
| 跳台触发/落地边界 | `src/config.ts`、`src/sim/ski.ts` | 保留圆形触发与一次性守卫；增加 `RAMP_TRIGGER_HEIGHT` 高度窗口（与 `ramp.y` 比较）；落地条件与回地表保持。 |
| 触屏映射到现有 `SkiInput` | `src/input.ts`、`src/touch.ts`（新增）、`src/main.ts`、`index.html` | 单摇杆 X→`edge`、Y→`weight`，刹车/跳跃按钮；多指针、pointer capture 与 `pointercancel`/`lostpointercapture`、`touch-action: none`、安全区、窄屏避让；`weight` 不丢失。 |
| 版本化存档 | `src/config.ts`、`src/persistence.ts`、`src/main.ts`、`src/ui/hud.ts` | `RULESET_VERSION = 2`、`TRACK_ID`；键 `snow-learning:save:v2:seed=…:track=…:tune=…`；v1 只读且不参与当前最佳；`muted` 独立全局键；HUD 显示当前 seed/规则/最佳与历史 v1 不可比提示。 |
| 可重复浏览器冒烟 | `scripts/smoke.mjs`（新增）、`package.json`、`src/main.ts`、`index.html` | CDP + 系统浏览器；`?test=1` 禁用失焦自动暂停；`?touch=1` 强制显示触屏 UI；不缩短赛道；覆盖加载、短程输入、R 重开、自然到终点、存档读回、重载后最佳显示、注入 v1 旧键后的只读/不可比提示、触屏 DOM 样式与摇杆/刹车/跳跃交互、控制台零错误。第二轮补充：期望键与 HUD 规则文案从 `src/config.ts` 的 `RULESET_VERSION`/`TRACK_ID` 读取，不再硬编码 `tune=2`。 |
| 文档 | `docs/reference-notes.md`、`docs/plan-baseline.md`、`docs/e2e-plan.md`、`docs/perf-checklist.md`、`README.md` | Gate 0 实证/推断/自定、差异声明、升级项、人工性能清单、Playwright 计划。 |

## 3. 未改动 / 保留的既有语义

- `FINISH_Z = 830`、`START_Z = 18`、`RUN_IN_SPEED = 8`、固定步长 `1/120` 与单帧步数上限不变；seed 不缩短赛道。
- `SkiInput` 字段与 `edge/weight/brake/jump` 物理语义不变；未替换输入结构。
- `tests/ski.test.ts` 中的能量不增、ollie 能量有界、跳台互斥、越界重置、结束条件等断言保持原样并通过。
- 没有新增 `crashed` 状态；没有实体跳台碰撞；没有 `tuning.ts`（规则版本放在现有 `config.ts`）。
- 未引入 Playwright 或任何新 npm 依赖。

## 3A. 第二轮复核补充（2026-12-19）

- **新增证据**：B 站壳页可定位到官方 iframe `https://www.bilibilitoy.com/toy/hemu-ski/62068468480000-v118166/index.html`（v1.6.58）；官方静态 DOM 含操作说明、触屏说明、视角/地图/缆车/换山/每日山/`#seed-编号`、跳台路线评分（动作难度 45 / 滞空 30 / 落地 25、全线平均、绕过台口零分）等文案；公开镜像 `https://eric1hua.github.io/hemu-ski/` 的 HTML 含左下摇杆 + 右侧按钮触屏布局、`F switch board / on foot`、`W walk · Shift run`、`Realistic riding`、`Ragdoll falls`、Mouse look、好友联机等（镜像版本与官方是否同版未证实）。详见 `docs/reference-notes.md`。
- **结论修正**：`Shift` 不能简单归为“疑似步行”；官方 v1.6.58 帮助明确把 `Shift`/`↓ S` 标为「压低加速，慢的时候撑杖」，触屏有独立加速键；镜像的 `W walk / Shift run` 是 on-foot 语义。原版相机支持 `V` 切换、右键拖动/IJKL 环顾与双指环顾，并非固定相机。原版失败/摔倒规则在官方静态 DOM 中未找到；仅公开镜像出现 `Realistic riding` / `Ragdoll falls` 选项。
- **本轮实际修补的薄弱项**：
  1. `src/world/geometry.ts` 岩石水平包围半径改为 `max(1.25r, r, 0.85r·scale)`，覆盖渲染倾斜后竖半轴转入水平面的情况；`tests/collision.test.ts` 增加高 scale 断言。
  2. `src/touch.ts` 跳跃按钮 active 态改为按 `pointerId` 集合管理，多点触控下松开一根手指不会错误清掉仍按住按钮的高亮；`reset()` 清空集合。
  3. `scripts/smoke.mjs` 从 `src/config.ts` 解析 `RULESET_VERSION`/`TRACK_ID` 生成期望存档键与 HUD 文案，避免改版本后冒烟假失败；新增浏览器内注入 v1 旧键、重载后验证「历史 v1 成绩不可比」提示、当前 v2 最佳不丢失且旧键字符串未被改写的检查。
  4. `docs/reference-notes.md`、`README.md` 按新证据更正；`docs/e2e-plan.md` 同步。
- **跳台高度窗口采样**：对 seed `20261219/7/8/424242/12345` 的跳台圆内按 0.5 m 采样，`heightAt(x,z)` 与 `ramp.y` 最大高差 2.094–2.152 m，小于 `RAMP_TRIGGER_HEIGHT = 3`。
- **未扩大首期范围**：未实现加速、自由环顾、ragdoll/crashed、实体坡面、多山/每日种子、`#seed` 分享、原版 45/30/25 评分；均写入差异表或升级项，等待用户确认后再排期。

## 4. 升级项（条件触发，不阻塞首期）

1. **骑行加速（Gate 0 已确认存在，待用户确认后实施）**：不替换 `SkiInput`，在映射层增加加速/收身输入（键盘 `Shift` 与触屏独立「加速」按钮）；物理侧定义为有界效应（收身减阻系数、速度上限封顶），不直接注入速度；在 `tests/ski.test.ts` 补「加速不破坏既有能量约束」，并因规则/物理变化递增 `RULESET_VERSION`、同步更新存档键与冒烟。
2. **失败/摔倒规则**：官方静态 DOM 未见明确失败/摔倒文案；公开镜像出现 `Realistic riding` / `Ragdoll falls` 选项，但阈值/默认值/流程未实证。若用户确认或实测确认，单独设计 `crashed` 状态、法向速度/侧倾/落地角度阈值、失败 HUD 与重开分支，并新增测试扩展，不改写既有「阻挡并减速」测试语义。
3. **实体跳台坡面与原版跳台评分**：需要扩 `Ramp` 几何结构、渲染板面碰撞与测试；首期只保留触发圈与高度窗口；原版「绕过台口计零分」「动作难度 45 / 滞空 30 / 落地 25、全线平均」可作为后续计分升级。
4. **相机与交互原版化**：`V` 视角切换、右键拖动/IJKL 环顾、触屏双指环顾、鼠标灵敏度/反转设置；首期固定相机为明确简化。
5. **Playwright 与自动性能**：工具链就绪后按 `docs/e2e-plan.md` 升级为阻断项；性能目前只按 `docs/perf-checklist.md` 人工验收。
6. **更多差异项**：联机、ragdoll、换装、天气/昼夜、步行（镜像 `W walk / Shift run`、`F` 上下板）、双板/单板、多山/每日山/`#seed-编号` 分享、缆车、雪场地图与迷你地图、海拔、WebAudio、拍照、渲染插值等，见 README 差异表。

## 5. 首期验收对照

- `node:test` 既有三组测试全绿，新增 `collision`、`input`、`persistence` 单测通过：见最终 `npm test` 输出。
- 浏览器冒烟可重复通过（系统 Edge/Chrome + CDP；无浏览器时 SKIP 记录）：`npm run smoke`。
- 三维树石碰撞：飞越不拦截、贴地推出减速、落地后仍判碰：`tests/collision.test.ts`（含共享几何与高 scale 岩石包围半径断言）。
- 触屏与键盘均映射到现有 `SkiInput`，保留 `edge/weight/brake/jump`：`tests/input.test.ts` 与冒烟 `?touch=1` DOM/指针交互检查。
- 存档按 `seed/track/tuningVersion` 存储，v1 只读，UI 显示当前 seed 与对应最佳：`tests/persistence.test.ts` 与冒烟读回/重载/v1 注入检查；冒烟版本键由 `src/config.ts` 驱动。
- 文档与 README 差异声明完成，明确未实现项与「非 1:1 复刻」；Gate 0 证据已按第二轮官方 iframe/公开镜像更新并标注版本不确定性。
- 性能与 Playwright 为非阻断人工清单/升级项。
