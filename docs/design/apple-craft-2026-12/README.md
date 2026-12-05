# 设计说明：岭南小栈 Apple HIG 去 AI 味重设计提案

状态：**已于 2026-12-06 经负责人定稿并完成第一批浅色模式与全站无障碍重构落地（首页搜索直达栏保持静默单行、深色模式留作后续批次）**。

本方案按 `apple-design` 技能方法论，先对当前生产代码（`miniprogram/app.wxss`、`miniprogram/styles/ui.wxss` 与四个主入口及核心子页）和近期评审图（`experience-upgrade-2026-12`、`campus-toolbox-2026-12`、`national-ai-upgrade-2026-11`、`national-polish-2026-12`）做 Apple HIG 五维评审，再给出克制、去模板化、原生质感的新一轮设计图（01–07 屏）。

## 一、现状审计：为什么当前 UI/UX 显得「充满 AI 味」

评审范围：原生微信小程序（iOS / Android 微信内紧凑移动端，390px 逻辑宽、320px 窄屏下限）。对比度均由实际色值公式实测计算。

综合评级：**Needs work（存在 Critical 级无障碍问题与多项 High 级视觉与信息架构问题）**。

设计主旨诊断：当前界面叠加了四轮增量功能，但未做减法与语义收口，结果从「日程工具」退化成「彩边卡片 + 营销大字 + 工程徽章」的 AI 模板拼接。

### Critical（必须修正）

1. **AI 语义色对比度低于 WCAG AA 4.5:1 下限**
   - 现象：`miniprogram/app.wxss` 中 `--ai: #a67f1c` 落在 `--ai-soft: #fbf4e2` 上实测仅 **3.37:1**，落在白色 `#ffffff` 上仅 **3.70:1**；且用于 11px 的 `.ai-tag`、`.home-triage-badge`、`.home-demo-banner` 等小号文字。此外 `--gold: #c69a28` 落在白色上仅 **2.61:1**。
   - 依据：`accessibility.md › Vision`："Up to 17 pts / All weights / Minimum contrast ratio 4.5:1."
   - 修正：将浅色 `--ai` 深化为 `#7a5600`（落在 `#fbf6e8` 上 **6.16:1**，落在 `#ffffff` 上 **6.65:1**），深色模式配套 `#f2c14e` on `#2e2614`（**8.92:1**）。
2. **多处文字低于 iOS 11pt 可读下限**
   - 现象：`miniprogram/styles/ui.wxss` 中 `.u2-date-tile-top`、`.u2-tl-section`、`.u2-badge` 均为 `10px`，默认正文 `page` 为 `14px`。
   - 依据：`accessibility.md › Vision` 与 `typography.md › Ensuring legibility`："iOS, iPadOS: Default size 17 pt, Minimum size 11 pt."
   - 修正：全站最小字号封底 `11px`（仅用于底栏标签与节次小标），主要正文升至 `15px`，卡片标题 `17px`。
3. **首页高频芯片触控热区偏小**
   - 现象：`.home-triage-chip` 高度仅 `32px`、`gap: 6px`，密集折行易误触。
   - 依据：`accessibility.md › Mobility`："Default control size 44x44 pt... Consider spacing between controls as important as size."
   - 修正：移除首页六枚密集芯片墙，改为单行 `44px` 静默搜索直达栏。

### Improvements（重要改进）

1. **[High] 语义色失守，同一色相表示无关含义**
   - 现象：原本约定金色代表「AI 产出待确认」，但校园页非 AI 工具「课表工具箱」与学习页「备考成就海报」都套上了金色边框与浅黄底；首页一屏同时出现红、粉、金、青绿四套强调色和 3 个红色主按钮。
   - 依据：`color.md › Best practices`："Avoid using the same color to mean different things." `buttons.md › Style`："Keep the number of prominent buttons to one or two per view."
   - 修正：一屏最多一个岭南红填充主按钮；棕金严格只用于 AI 核验与待确认；校园 2×2 四格统一纯净白面。
2. **[High] 首页被 AI 分诊框与重复入口塞满，喧宾夺主**
   - 现象：首页在「下一节课」下方塞入金边大框「问岭南 · AI 场景直达」与 6 枚金胶囊，其上已有「问课表」「目标日」，其下还有粉边目标条与本周计划卡，一屏叠 6 种卡片样式。课表页同样重复出现 3 次「问课表 / 课表助手 / 贴通知」，底部还有多余的「返回今天」链接（底栏第一项即今天）。
   - 依据：`design-principles.md › Simplicity`："Include just what's necessary... keeps the important things close by and lets the others fall away." `tab-bars.md › Best practices`："Use a tab bar to support navigation."
   - 修正：首页保留「静默搜索栏 + 此刻课表卡 + 课表与学习空档同轴时间线 + 单行近期目标」；课表页底部合并为一份克制分组列表，移除重复入口与「返回今天」。
3. **[High] 工程术语与仿营销体句号口号破坏产品真实感**
   - 现象：几乎每页大标题都带仿营销体句号（`学习，也有好安排。`、`校园里的事。`、`可控、可核对、可降级。`、`课表里的事，直接问。`）；界面直接裸露 `本机分诊 · 0 额度`、`Canvas 2D 生成高清长图`、`30 位空档口令`、`工程护城河`、`Fail-Closed`、`transparency 动作`、`动态 RAG 注入` 等面向评委而非学生的技术黑话。
   - 依据：`writing.md › Getting started`："Choose simple, plain language... avoiding jargon." `generative-ai.md › Transparency`："Communicate where your app uses AI... in plain language."
   - 修正：回归直白导航标题（今天、第 14 周、学习、校园）；全部工程黑话转译为学生听得懂的日常话术，诚实边界放回底部脚注。
4. **[High] 品牌元素重复占据首屏空间**
   - 现象：校园页顶部同时放了红字眉题、营销大字、右侧校门图块，下方又占整块 100px 渲染无交互的红盾「岭」学校名片。
   - 依据：`branding.md › Best practices`："Ensure branding always defers to content. Resist the temptation to display your logo throughout your app unless it's essential for providing context."
   - 修正：将学校名称收敛为大标题「校园」下的一行副标题，把学校长简介与官网核查信息收纳到「来源与透明」分组入口。
5. **[Medium] 单字汉字方块图标与 `✦` 星星破坏一致视觉语言**
   - 现象：近期多屏改用单字方块（`问 / 导 / 目 / 图 / 计 / 部 / 历 / 失 / 空`）并在课表助手使用通用 AI 模板符号 `✦`。
   - 依据：`typography.md › Using system fonts` 与 `tab-bars.md › Best practices`：图标应共享统一线宽语言，底栏激活态优先实心填充符号。
   - 修正：全部替换为 `1.75px` 统一线宽的自定义矢量 SVG 符号，底栏激活态使用实心填充版本。
6. **[Medium] 缺少深色模式与克制字重体系**
   - 现象：全站大量元素滥用 `font-weight: 700 / 750 / 800`，层级失衡；缺少深色模式语义色。
   - 依据：`dark-mode.md › Best practices`："Ensure that your app looks good in both appearance modes." `typography.md › Specifications`：Body 为 Regular 400、Headline 为 Semibold 600。
   - 修正：引入完整的浅/深双外观语义令牌，确立 400 / 500 / 600 / 700 四档克制字重。

### What works（保留的优秀基础）

- 底部四项导航（今天 / 课表 / 学习 / 校园）层级清晰、无溢出。
- 课表 8 色色板（`miniprogram/services/timetable/palette.ts`）刻意避开品牌红与警告琥珀，思路正确。
- 诚实边界原则（未填作息不猜钟点、AI 回答可展开原文出处、无资料不编造、成本硬熔断）是产品真正价值所在，本轮全部完整保留，只改变「喧闹炫技」的表达方式。

## 二、重设计方案（Studio 提案）

### 1. 题材锚定与视觉主张

- **视觉主张**：「安静的日程纸面，只在『此刻』点亮一笔岭南红。」
- **标志性元素（Signature Element）**：**「节次标尺」与「此刻课表卡」**。放弃全红渐变广告牌，改用纯净白卡配左侧 `4px` 岭南红垂直时间标尺，将中国高校特有的「节次 + 钟点」双标尺贯穿首页此刻卡、今日课程与备考空档时间线。
- **自检与修正记录**：初稿曾考虑把学习页顶部保留双列彩色快捷卡，但复查发现这仍是常见 AI Bento 模板，且与下方列表重复；遂删去双列彩卡，改为「单张白面目标概览卡（含细进度环与唯一主按钮）+ 两组清爽分组列表」，信息密度反而更低、主任务更直达。

### 2. 紧凑语义令牌表（浅色 / 深色与 WCAG 实测对比度）

微信小程序按 `1rpx = 0.52px`（`1px ≈ 1.92rpx`）换算：

| 语义令牌 | 浅色值 | 深色值 | 对比度实测（相对底面） | 职责边界 |
| --- | --- | --- | --- | --- |
| `--canvas` / `--surface` | `#F2F2F7` / `#FFFFFF` | `#000000` / `#1C1C1E` | — | 系统分组画布与纯白卡片（零彩色外框） |
| `--text` | `#1C1C1E` | `#F5F5F7` | 浅 17.01:1 / 深 15.63:1 | 主标题与正文 |
| `--text-2` | `#58585E` | `#AEAEB2` | 浅 7.06:1 / 深 7.69:1 | 副标题与说明 |
| `--text-3` | `#636366` | `#98989D` | 浅 5.99:1 / 深 5.93:1 | 脚注、节次小标、未选底栏 |
| `--brand` | `#C41C23` | 文字 `#FF5258` / 按钮 `#D9262D` | 浅 5.94:1 / 深 5.35:1、4.92:1 | 此刻标尺、单屏唯一主按钮、当前 Tab |
| `--ai` / `--ai-soft` | `#7A5600` / `#FBF6E8` | `#F2C14E` / `#2E2614` | 浅 6.16:1 / 深 8.92:1 | 仅用于 AI 原文核验与待确认提案 |
| `--warn` / `--warn-soft` | `#8C4600` / `#FDF2E6` | `#FFB357` / `#2F2112` | 浅 6.36:1 / 深 8.79:1 | 引用退化与边界提醒（配警示图标） |
| `--success` / `--success-soft` | `#146B5E` / `#EBF5F2` | `#38B8A3` / 16% 绿底 | 浅 5.73:1 / 深 6.93:1 | 完成态与运行正常 |

### 3. 首页信息结构线框（390px 紧凑宽度）

```text
[ 状态栏 + 岭南小栈                      微信胶囊 ]
  第 14 周 · 周四 · 12 月 3 日          [壁纸] [+]
  今天
  [ 🔍 搜课表、问部门政策或贴调课通知              ]
  ┌──────────────────────────────────────────────┐
  │▎● 下一节课 · 24 分钟后              第 3–4 节 │
  │▎10:10 – 11:45                                │
  │▎移动应用开发实训                              │
  │▎博雅楼 402 · 教务导入                         │
  │ ──────────────────────────────────────────── │
  │ 下课后 14:00 有一段备考空档           详情 › │
  └──────────────────────────────────────────────┘
  今日安排                              查看周课表 ›
  ┌──────────────────────────────────────────────┐
  │ 08:20 | 高等数学 · 已结束                     │
  │ 10:10 ┃ 移动应用开发实训 [下一节]             │
  │ 14:00 ┃ 英语四级整套模拟              [专注]  │
  │ 16:10 | 数据库原理 · 思源楼 A302              │
  └──────────────────────────────────────────────┘
  近期目标
  ┌──────────────────────────────────────────────┐
  │ [旗] 英语四级笔试 · 2/3 段          10 天 ›  │
  └──────────────────────────────────────────────┘
  [ 今天* ]   [ 课表 ]   [ 学习 ]   [ 校园 ]
```

## 三、画面清单（01–07）

| 编号 | 画面 | 对应路由 | 重设计要点 |
| --- | --- | --- | --- |
| 01 | [今天 · 首页重设计](01-今天-首页重设计.html) / [PNG](png/01-今天-首页重设计.png) | `pages/home/index` | 静默搜索栏取代金边 AI 分诊大框；左侧 4px 红标尺此刻卡取代全红渐变广告牌；课表与空档合入同轴时间线 |
| 02 | [课表 · 周课表与静默助手入口](02-课表-周课表与静默助手入口.html) / [PNG](png/02-课表-周课表与静默助手入口.png) | `pages/timetable/index` | 合并三行顶栏为大标题周选择器 + 单色工具栏；建筑感发丝线网格 + 今日红圆标；底部收拢为单组工具列表 |
| 03 | [学习 · 目标专注与学习工具](03-学习-目标专注与学习工具.html) / [PNG](png/03-学习-目标专注与学习工具.png) | `pages/study/index` | 移除营销句号与双列彩框；白面目标卡配细进度环与全屏唯一主按钮；全部替换为统一线宽矢量图标 |
| 04 | [校园 · 资料资讯与透明入口](04-校园-资料资讯与透明入口.html) / [PNG](png/04-校园-资料资讯与透明入口.png) | `pages/campus/index` | 移除 100px 非交互学校名片与第四格无语义金框；2×2 均质工具矩阵 + 清爽资讯列表 + 透明用量入口 |
| 05 | [专注计时 · 沉浸克制态](05-专注计时器-沉浸克制态.html) / [PNG](png/05-专注计时器-沉浸克制态.png) | `pages/study/focus/index` | 精密刻度细环表盘取代厚重发光圆环；原生分段预设器；双钮控制 + 单行统计卡 |
| 06 | [AI 回答与用量透明 · 克制透明态](06-AI回答与可信来源-克制透明态.html) / [PNG](png/06-AI回答与可信来源-克制透明态.png) | `pages/advancement/index`、`pages/campus/ai-trust/index` | 修正 AI 核验条对比度至 6.16:1；去掉嵌套边框与深色 SaaS 仪表盘；用 iCloud 储存空间式条形展示月度预算 |
| 07 | [设计令牌对比与深色模式](07-设计令牌对比与深色模式.html) / [PNG](png/07-设计令牌对比与深色模式.png) | 全局 `app.wxss` / `styles/ui.wxss` | 浅深双模式对照预览、WCAG 对比度表、零 10px 字阶表、去 AI 味删改清单 |

## 四、待拍板项（定稿前请负责人确认）

1. **首页「问岭南」分诊交互形态**：本稿将其收敛为 `44px` 静默搜索栏（点击后弹出快捷场景与输入，平时不铺 6 枚金胶囊），是否认可？若国赛评审演示需要一眼看见「输入自然语言直达」，可改为搜索栏下方保留单行横向可滚的 3 枚极浅灰建议词。
2. **是否同步开启小程序 `darkmode: true`**：07 屏已给出完整深色模式语义色；如果国赛 12-10 RC1 时间紧张，可先落地浅色模式全部视觉与无障碍修正（零风险），深色模式随 `theme.json` 留作第二批。
3. **实施范围优先级**：建议按「无障碍修色与字号 → 四个主入口与共享 `ui.wxss` → 专注页与 AI 透明页 → 其余子页」分批推进，保证既有 1739 项测试与页面结构断言平稳过渡。

## 五、渲染与校验命令

```bash
node scripts/render-mockups.mjs docs/design/apple-craft-2026-12 --width 390 --check-overflow
node scripts/render-mockups.mjs docs/design/apple-craft-2026-12 --width 320 --check-overflow
```

> 说明：320px 校验时会覆盖同目录 PNG，因此完成 320px 零溢出检查后需重新执行 390px 渲染保留 390px `@2x` 评审产物。
