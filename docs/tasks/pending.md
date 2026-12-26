# 待办总表

## 2026年12月25日 国赛提交包制作与空目录复现验证完成（待负责人上传提交）

已按 2026-12-25 实时读取的官网最新国赛要求，在本地提交 `feat/plancraft-national-upgrade@326415db` 并生成正式国赛提交包 `submission-output/national-20261225/第九届传智杯-AI小程序赛道-岭南小栈.zip`（约 24.51 MB，SHA-256 `d5f1be07d0c22fac27840d406148118f527c6f4101fed7ac677b025ec1c9674c`），2026-12-26 按负责人要求将演示视频重录为 32 页十章连续 30fps 实操录屏（4 分 20 秒、无 PPT 动画）并完成 24 页 PDF 逐页目检与空目录解压安装构建验证（详见[当前状态](../status.md)与[提交清单](../competition/submission.md)）。剩余需负责人处理项：

1. **在 2026-12-27 15:00 前完成国赛正式提交**：按学校统一上报或官网个人中心「我的竞赛 → 参赛流程」上传 `第九届传智杯-AI小程序赛道-岭南小栈.zip`（如表单另需单独上传作品介绍或视频，可直接使用 `submission-output/national-20261225/files/` 内同哈希文件），务必点击最终提交并保存回执；
2. **代码仓库同步（待负责人审阅）**：决定是否将本地分支 `feat/plancraft-national-upgrade`（含 `326415db` 及国赛打包脚本与文档同步）推送远端并合入 `main`；
3. **后续真机与人工补齐项（不阻塞本次模拟联调合规提交）**：如后续有条件补做，可推进部门 14 题人工签字、微信体验版上传与双端真机验证、3–5 名学生实测反馈表，并在 `package.json` 评估将 `axios` override 升至 `>=0.36.0` 以消除 `wx-server-sdk` 传递中危通告。

## 2026年12月24日 国赛全量规划与数据自主增强完成（本地分支待审核合入）

分支 `feat/plancraft-national-upgrade`（基于 `main@785074f`）已完成 4 屏设计图（[plancraft-national-2026-12](../design/plancraft-national-2026-12/README.md)）与 8 项纯客户端能力全量落地（`cloudfunctions/**` 零变更、0 付费 AI 云调用、`npm test` **1873/1873 通过**）。剩余需负责人处理项：

1. 审阅本地分支 `feat/plancraft-national-upgrade` 的 diff，决定合入 `main` 并推送远端；
2. 微信开发者工具导入 `dist/` 复验 4 个新增页面（效率看板与习惯、作业四象限、课堂笔记、回收站与可读导出）与首页检索、加密备份、AI 隐私开关的浅深色及真机表现；
3. 按 12-27 国赛截稿线完成部门 14 题人工签字、3–5 名学生体验版试用、新版真机视频录制、01–08 正式交付 ZIP 重编与学校统一上报回执。

## 2026年12月23日 收口状态更新

按[收尾计划](../planning/rc1-closeout-20261218.md)推进，更新 12-18 队列状态（下文历史队列保持原样）：

| 任务 | 状态 | 责任与恢复条件 |
| --- | --- | --- |
| P0、P1、P2、P4–P6 | 当日复验与 PR 就绪 | 12-23 复验 1863/1863 通过、0 漏洞；已开 PR #156 合入 `main` 并同步 #155，见[最新状态](../status.md)与[复核记录](../evidence/rc1-20261218/closeout/README.md) |
| `ai` 云函数同步 | 已部署并回读一致 | 12-23 完成 `ai` 备份、本地锁定依赖部署与回读，22/22 根文件与 106/106 生产依赖一致，消除 `advancement-query.js` 漂移；0 付费调用 |
| P3 第二轮真实评测 | 离线已验证，待负责人决定 | `ai` 漂移已解除；若执行需按[第二轮说明](../evidence/rc1-20261218/round2-runbook.md)逐场景采集当日用量、核实审核额度与课表快照后串行运行。保留 t07 未支持与历史失败 |
| P7 真机与人工验收 | 外部阻塞（距 12-27 剩 4 天） | 完成[14 题人工复核](../competition/national-2026-12-prep/department-review-sheet.md)签字、上传体验版双端真机核验、按[试用表](../competition/national-2026-12-prep/student-pilot-template.md)收集 3–5 名学生脱敏反馈，并按[真机分镜](../competition/national-2026-12-prep/demo-video-storyboard.md)录制 3 分 30 秒真机视频 |
| 对外交付 | 等待真机视频与入口核验 | 用真机视频按[重建说明](../evidence/rc1-20261218/rebuild.md)重编 01–08 正式 ZIP、空目录试构并经学校统一上报留存回执，完成后关闭 #155 |
| 新大规模检索、语音、整体改版 | 暂停 | 按原冲刺计划保留，未纳入本次候选 |

## 2026年12月18日 当前执行队列

按[收尾计划](../planning/rc1-closeout-20261218.md)执行。下文早期记录仅保留历史。

| 任务 | 状态 | 责任与恢复条件 |
| --- | --- | --- |
| P0、P1 | 本地已验证 | 主代理与产品代理。新增读失败、时钟回拨、错误口令与错误出处回归。真实设备另列 |
| P2、P4–P6 | 候选演练已验证 | 28 页、84 次复排、交叉复审、候选 CI 与演练包见[复核记录](../evidence/rc1-20261218/closeout/README.md)。真实键盘、安全区与双端系统外观归 P7 |
| P3 | 离线已验证，真实执行受阻 | AI 的 advancement-query.js 和三个函数的锁文件与本地不一致。评测代理核实当次部署、审核额度、授权与账户快照后方可调用。保留 t07 删除提案未支持和历史失败 |
| P7 | 外部阻塞 | 授权团队提供双端体验环境、真实学生和可核验的人工记录。按[试用表](../competition/national-2026-12-prep/student-pilot-template.md)和[真机分镜](../competition/national-2026-12-prep/demo-video-storyboard.md)执行 |
| 对外交付 | 等待授权和入口核验 | 合入、发布、正式视频替换、外部提交与回执分别验证。#155 开放 |
| 新大规模检索、语音、整体改版 | 暂停 | 按原冲刺计划保留，未纳入本次候选 |

## 2026年12月18日 复审后剩余事项

[复审与演练](../evidence/rc1-20261218/README.md)已完成，第二轮用量已登记。后续按依赖推进：

1. 负责人决定是否合入集成分支和发布体验版。新一轮模型评测前复核部署与预算，不沿用已过时的当日额度。
2. 完成[14 题人工复核](../competition/national-2026-12-prep/department-review-sheet.md)。用授权账号验证真机切换外观、系统日历、备份迁移及交接，按[学生试用表](../competition/national-2026-12-prep/student-pilot-template.md)留存 3–5 名学生匿名反馈。
3. 按[分镜](../competition/national-2026-12-prep/demo-video-storyboard.md)录制新版视频，替换 03、更新 07 和 ZIP 校验。确认链接与赛事入口后再提交留存回执。#155 尚未关闭。


## 2026年12月18日 RC1 修复后的待办

集成基线已推送，深色导航与底栏方案已确认。此前版本的待推送和配色待定记录已由[最新状态](../status.md)更新。

1. 按集成提交复核远端 CI 与独立审查结果，通过后再决定合入和冻结版本。
2. 用体验版验证 iOS 与 Android 深色切换、换机恢复及系统日历导入，保留脱敏记录。
3. 复核部门问答 14 题（重点 f07、f12）。若执行第二轮 AI 评测，先登记三份真实用量快照，保留失败样本。
4. 补记冲刺范围并同步 #155，完成学生实测、真机视频、01–08 交付件重编、干净目录演练及提交回执。

## 2026年12月17日 双线并行特性集成与 TDD 缺陷修复完成，待推送、真机验收与人工收尾

**本轮已完成（集成评审分支 `feat/integrate-rc1-2026-12-17`，纯本地提交未推送，`cloudfunctions/**` 零改动，0 付费 AI 云调用）**：

- **零冲突合并两条并行功能分支**：基于已推送的 `origin/main@5b303bf`，以 `--no-ff` 合并 `feat/campus-darkmode-backup`（`1f6c2c5`，[设计说明](../design/campus-darkmode-2026-12/README.md)）与 `origin/feat/timetable-student-boost`（`044d686`，[设计说明](../design/timetable-student-boost-2026-12/README.md)）。
- **先红后绿修复全部阻断缺陷与跨分支集成缺口（首跑 11 项红，修复后全绿）**：
  1. `services/timetable/tools.ts`：修正 `bestPartial` 阈值反转（`< 2` 人不再误标次优）；`GpaSummary` 增补 `rawGpaSum` 且 `calculateTargetGpaPlan` 向上取整（`maxAchievableGpa` 向下取整），消除 `0.01` 偏差。
  2. `services/timetable/ics.ts`：补齐 `VTIMEZONE`、UTF-8 安全 75 字节折行、防碰撞 `UID`、跳过 `weeksRecognized === false` 课程，并对齐非周一开学日。
  3. `services/timetable/notes.ts` 与 `services/timetable/index.ts`：改用 `compareText` / `isValidDate`，补 `wx` 存储守卫，新增 `removeCourseNote` 并在 `deleteCourse` 成功后清理孤儿随手记。
  4. `pages/timetable` 与 `ui/timetable/page.wxss`：`demoMode` 禁止随手记落盘；`onNoteAbsenceReset` 校验 `sheetCourse.id` 防切课串写；删课与退出示例重置随手记；补齐 4 枚符号按钮 `aria-label` 与「未完成 / 已完成」计数。
  5. `pages/timetable/tools`：新增 `onShow` 刷新设置且保留队友、当前周与已填成绩；备注截断对齐 8 字；按 `allDayEventCount > 0` 提示部分缺作息；去除字面反引号 `.ics` 与禁用态 `hover-class`；对齐 `.tt-seg` `40px`、字号 `>= 12px`、字重 `400/600/700`、`.tt-cell-busy` AA 对比度与 `--warn` 语义色。
  6. `pages/home`：新增 1 分钟倒计时本地刷新定时器（`onShow` 启动、`onHide`/`onUnload` 清理，`fixedClock` 模式不启动）。
  7. **跨分支集成**：`services/backup.ts` 白名单扩至 8 键纳入 `ln_timetable_course_notes_v1` 并同步 `pages/campus` 抽屉展示；`app.wxss` 与 `styles/ui.wxss` 补入 `.tt-seg` 降级与深色 `.tt-add-btn` / `.tt-gpa-hero` AA 覆写；`home` / `timetable` / `timetable/tools` / `study` 补齐 `liteMode` 绑定（累计 10 页）；`tests/timetable-student-boost.test.cjs` 补齐 `globalThis.wx` `try/finally` 清理；同步登记 `docs/design/README.md` 与设计稿令牌状态。
- **全量验证全绿**：`npm run typecheck`、`npm run build`、`npm test`（**1775/1775 通过、0 失败、0 跳过**）、`npm run check:national:static`、`npm run check:defense-g0`（0 错误、4 警告）、`npm run docs:check`（0 错误）与 `git diff --check` 全部退出码 0。

**待负责人确认与可选后续项**：

1. 推送集成评审分支 `feat/integrate-rc1-2026-12-17`（以及按需决定是否另推 `feat/campus-darkmode-backup`）并在 GitHub 审阅合入 `main`。
2. 决定是否在最终合入时将 `miniprogram/app.json` 的导航栏/底栏十六进制色切换为 `@variable` 占位符，并同步更新 `tests/apple-craft-ui.test.cjs` 与 `tests/ui-v2-a-tabbar.test.cjs` 对应断言。
3. 在 [国赛冲刺计划](../planning/national-2026-12-17-plan.md) 补记 12-06 至 12-17 纯客户端视觉与功能升级的范围确认记录，并同步评论 GitHub Issue #155。

**必须由负责人完成的国赛收尾项（团队线 12-17 / 官方线 12-27）**：

1. **部门 14 题人工签字确认**：复核 [阶段 3 回归报告](../evidence/national-2026-12/stage3-regression-20261202.md) 第 5 节初核表（重点 f07 / f12 口径，`humanScores` 仍为 `null`）并落盘签字。
2. **微信体验版上传、真机实拍与新版演示视频**：导入 `dist/` 上传体验版，验证深色模式、Liquid Glass、双校区黄页、本机备份、多人空档、目标绩点、`.ics` 导出与随手记在 iOS / Android 真机的渲染与交互，按 [演示分镜脚本](../competition/national-2026-12-prep/demo-video-storyboard.md) 录制 3 分 30 秒真机视频。
3. **3–5 名本校学生实测留档**：按 [学生试用空白模板](../competition/national-2026-12-prep/student-pilot-template.md) 收集真实脱敏反馈（未实测前保持空白）。
4. **RC1 冻结与国赛交付包重编演练**：锁定唯一 RC1 提交，重编 01–08 八项国赛交付件，在干净目录完成解压、安装、类型检查与构建演练后正式提交并留存回执。
5. **可选清理与配置**：如需防演示当天微信内容安全日配额耗尽，可在控制台为 `lost-found` 配置 `LOST_FOUND_SAFETY_PROVIDER=openai`；本地 `.firecrawl/`、5 个历史 worktree 与 3 条旧 stash 可按需清理。

## 2026年12月17日 失效单测、双轴审查与 5 项 RC1 阻塞前修复完成，剩余人工收尾与可选差异

**本轮已完成（纯本地验证，未改动云函数、未触发付费 AI 云调用、未推送远端）**：

- **修复失物招领日期敏感单测（`tests/lost-found-real-device-fixes.test.cjs`）**：原「超过 100 条活跃帖分批读取」用例硬编码 `2026-12-01 ~ 2026-12-03`，跨周后自然滑出 `listPosts` 的近 7 天筛选窗口；已改为按当前本地日期动态计算近 7 天区间，未触碰已部署云函数源码（零线上漂移）。
- **RC1 前双轴代码审查与 5 项优先修复（基线 `75c2b4c...dc4c455`）**：审查确认云函数零改动、WXSS 令牌回退值零漂移；已按先红后绿 TDD 修复全部 3 项交互缺陷与 2 项样式无障碍遗漏（新增 5 项并扩展 1 项回归测试，首跑 6 项全红，修复后全绿）：
  1. **首页搜索芽点交互（`miniprogram/pages/home/index.ts`、`index.wxml`、`miniprogram/ui/navigation.ts`、`miniprogram/pages/timetable/index.ts`）**：`onTriageBlur` 改为 180ms 延后收起并在聚焦、点选、提交、清空、`onHide` / `onUnload` 时清理定时器，避免空输入点芽点先失焦卸载；芽点透传 `data-layer` 并新增 `{ kind: 'notice' }` 课表导航意图，点「贴调课通知」直达 `openNoticeEntry`；`onTriageScenario` 同步清空 `triageText` 避免展开面板残留。
  2. **课表 Rise 删除弹窗防误关（`miniprogram/pages/timetable/index.wxml`、`index.ts`）**：弹窗主体 `catchtap=""` 改为绑定空方法 `stopDeleteDialogTap`，阻断点击内容区冒泡触发遮罩取消。
  3. **专注页防重复入账与单提示（`miniprogram/pages/study/focus/index.ts`、`index.wxml`、`index.wxss`）**：`onCompleteAndCheckIn` 增加 `if (this.data.finished) return` 并禁用 `#focus-complete` 按钮，防止二次点击按满时长重复入账并覆盖 `focusToast.recordId`；移除与 Arrive 悬浮条重叠的原生 `wx.showToast`；`onPickPreset` 同步清除旧 `focusToast`。
  4. **周次文字 AA 对比度（`miniprogram/ui/timetable/page.wxss`）**：`.edit2-wk.outside` 由非文本色 `--icon-muted`（`#86868b`，灰底约 3.4:1）改为 `--text-3`（`#6e6e73`，灰底 4.66:1 达标 AA）。
  5. **减少透明度降级补全（`miniprogram/app.wxss`）**：`@media (prefers-reduced-transparency: reduce)` 补齐 9 处遗漏玻璃选择器（`.home-search-wrap.is-focused .home-search`、`.home-button.secondary`、`.source-button`、`.lg-dialog-cancel`、`.u2-icon-btn`、`.tt2-icon-button`、`.tt2-chip`、`.tt2-demo-exit`、`.tt2-btn-demo`），并在 `tests/apple-craft-ui.test.cjs` 增加全站扫描断言锁定。
- **全量回归与门禁全绿**：`npm run typecheck` 通过；`npm run build` 通过；`npm test` **1749/1749 通过、0 失败、0 跳过**；`npm run check:national:static`、`npm run check:defense-g0`（0 错误、4 警告）、`npm run docs:check`（0 错误）与 `git diff --check` 全部通过（此前失物招领阶段二复验 37/37 通过）。

**双轴审查留存的非阻塞差异与文档项（按负责人意愿决定是否在 RC1 处理）**：

1. 在 [国赛冲刺计划](../planning/national-2026-12-17-plan.md) 补记 12-06 至 12-11 三轮纯客户端视觉重构的范围确认记录，并同步评论 GitHub Issue #155。
2. 规范轴留存：`docs/design/liquid-glass-2026-12/_tokens.css` 的 `--lg-*` 命名与 `app.wxss` 未同名同值对齐，以及若干重复样式/逻辑的坏味道建议（不影响运行）。
3. 规格轴留存：调课 `Merge` 按钮缺完成融合态；AI 透明页仍渲染 `Fail-Closed` 字样；校园页仍内联学校简介且底栏沿用既有图标颜色（受既有底栏单测约束）。

**必须由负责人完成的国赛收尾项（团队线 12-17 / 官方线 12-27）**：

1. **部门 14 题人工签字确认**：复核 [阶段 3 回归报告](../evidence/national-2026-12/stage3-regression-20261202.md) 第 5 节初核表（重点 f07 / f12 口径）并落盘签字。
2. **微信体验版上传、真机实拍与新版演示视频**：导入 `dist/` 上传体验版，验证最新浅色模式与 Liquid Glass 在 iOS / Android 真机的渲染性能与交互，按 [演示分镜脚本](../competition/national-2026-12-prep/demo-video-storyboard.md) 录制 3 分 30 秒真机视频。
3. **3–5 名本校学生实测留档**：按 [学生试用空白模板](../competition/national-2026-12-prep/student-pilot-template.md) 收集真实脱敏反馈（未实测前保持空白）。
4. **RC1 冻结与国赛交付包重编演练**：锁定唯一 RC1 提交，重编 01–08 八项国赛交付件，在干净目录完成解压、安装、类型检查与构建演练后正式提交并留存回执。
5. **可选清理与配置**：深色模式 `theme.json` 留作已知边界；如需防演示当天微信内容安全日配额耗尽，可在控制台为 `lost-found` 配置第三方审核变量；本地 `.firecrawl/`、历史 worktree 与旧 stash 可按需清理。

## 2026年12月3日 国赛体验与边界全面收口及 `lost-found` 部署回读完成，仅剩人工真机与 RC1 打包收尾

**本轮已完成（0 新增付费 AI 调用，已部署回读 `lost-found` 并推送 `origin/main`）**：

- **设计图与全页收口实现（`main@23fe3d4`，[national-polish-2026-12](../design/national-polish-2026-12/README.md)）**：`lost-found` 审核 `45009` 配额分类 + 可选第三方审核适配器（Fail-Closed）；安全区与 `cursor-spacing` 补全；首页「问岭南」扩至 12 意图并替换受控门禁芯片；剩余 5 个核心页补齐原生分享；本机默认关闭的一键演示课表（0 云写入、真实课表自动清除）；课表页快捷入口 + 导入页 12 门课边界提示；海报切周与周末课提示；工具箱周末课提示 + 一键带共同空档直达专注；专注计时按真实分钟入账防注水；资讯纯本机关键词与栏目筛选；校历已公布考期结束后手动目标日兜底。
- **`lost-found` 云函数部署与逐字节回读（`cloudbase-d2gjtbbwu3575cd7b`）**：旧版已备份至 `artifacts/rollback-2026-12-03-polish/lost-found`，Active / 20s / Nodejs16.13 / 5781 文件 / 6.8 MB，0 漏洞、0 原生二进制；回读 `artifacts/verify/deploy-readback-lost-found-20261203-polish` **16/16 根文件 SHA256 一致、104/104 依赖版本匹配**。
- **国赛筹备工作台（不覆盖 11-17 归档包）**：新增 [国赛筹备与收口指南](../competition/national-2026-12-prep/README.md)、[学生体验版试用空白模板](../competition/national-2026-12-prep/student-pilot-template.md) 与 [3 分 30 秒真机演示分镜脚本](../competition/national-2026-12-prep/demo-video-storyboard.md)。
- **全量验证全绿**：`npm run typecheck`、`npm test`（1739/1739、0 失败 0 跳过）、`verify:lost-found-phase2`（37/37）、`eval:lost-found recall`（3/3）、`verify:lost-found-phase3`（离线 23/23）、`check:national:static`、`check:defense-g0`（0 错误）、`docs:check`（0 错误）全部通过。

**剩余人工与真机收尾（12-17 团队硬截止前）**：

1. **部门 14 题人工签字确认**：复核 [阶段 3 回归报告](../evidence/national-2026-12/stage3-regression-20261202.md) 第 5 节初核表（重点 f07 / f12 口径）并落盘签字。
2. **微信体验版上传、新版真机视频与 3–5 名本校学生实测**：用微信开发者工具导入 `dist/` 上传体验版，按 [演示分镜脚本](../competition/national-2026-12-prep/demo-video-storyboard.md) 录制真机视频，并按 [学生试用空白模板](../competition/national-2026-12-prep/student-pilot-template.md) 留存脱敏实测反馈（绝不编造数据）。
3. **RC1 冻结与国赛交付包重编演练（12-10 至 12-14）**：锁定唯一 RC1 提交，重编 01–08 八项交付件并在干净目录完成解压、安装、类型检查与构建演练。
4. **可选控制台调优**：如担心演示当天微信 `msgSecCheck` 100 次/天上限，可在云开发控制台为 `lost-found` 配置 `LOST_FOUND_SAFETY_PROVIDER=openai` 及对应第三方审核参数（见 [部署关卡说明](../development/cloud/deployment.md)）。

## 2026年12月3日 国赛收口修复、云函数部署回读及失物 AI 双链路真云冒烟完成

**本轮已完成（已推送 `origin/main` 并部署回读云端）**：

- **代码收口与三屏体验升级（`main@0ac915b`、`9d56a80` 及本轮三屏实现）**：补全 11 页微信原生分享与部门详情可信条；补入失物招领岭南真实楼宇、深链轨迹自动加载、照片 1MB 预压缩、100 条分批读取及候选公开摘要；升学 `onLoad` 改为零云调用本地原文示例；AI 记账闸门支持在途短等与审核扩展参数；AI 可信看板补齐 8 项能力；[学习计划本机打卡](../design/study-plan-checkin-2026-12/README.md)与[三屏体验升级](../design/experience-upgrade-2026-12/README.md)（首页「问岭南」本机 AI 分诊 + 沉浸式专注计时器 + Canvas 2D 课表壁纸与备考成就海报）均已定稿并按 TDD 落地（0 新增云函数、0 付费 AI 消耗）；修复 `verify-lost-found-phase3.cjs` 跨月日期缺陷。
- **云函数部署与回读（`cloudbase-d2gjtbbwu3575cd7b`）**：`ai`（22/22 根文件 SHA256 一致、106/106 依赖匹配）与 `lost-found`（16/16 根文件 SHA256 一致、104/104 依赖匹配）均 Active、0 漏洞、0 原生二进制文件，旧版已备份至 `artifacts/rollback-2026-12-03/`。
- **真云只读核验与失物 AI 双链路冒烟**：`ai.transparency`、`lost-found.listPosts`、升学 `onLoad` 0 云调用均通过；`lost-found-match`（14.0s / `safety.checked=true` / `parsedKind=rerank`）与 `lost-found-draft`（19.9s / `safety.checked=true` / `discardDraftPhoto deleted=1`）真云双通，并当场修复真实视觉模型将 `sensitiveHints`/`privateTraits` 返回为字符串导致客户端静默丢失的解析缺陷。2026-12 累计 172 次 / 0.043649 元，12-03 日限额已用 2/60（余 58）。

**待负责人拍板与后续收口（12-17 团队硬截止前）**：

1. **部门 14 题人工签字确认**：负责人复核[阶段 3 回归报告](../evidence/national-2026-12/stage3-regression-20261202.md)第 5 节初核表（重点 f07/f12 口径）并签字落档。
2. **可选配置与清理**：确认是否清理本地未跟踪 `.firecrawl/` 与已合并旧工作树；如希望进一步压缩审核耗时，可在控制台核实模型支持后配置 `AI_SAFETY_EXTRA_BODY_JSON`。
3. **体验版与真实学生试用（加分项）**：上传微信体验版、补真机截图与新版演示视频，邀请 3–5 名本校学生实测并留存脱敏反馈表（不编造数据）。
4. **国赛提交包重编与演练（12-11 至 12-14）**：锁定 RC1 唯一提交，重做 01–08 八项交付件（含 7 项 PDF、演示视频、源码 ZIP 与 SHA256 校验），在干净目录完成解压、安装、类型检查与构建演练。

## 2026年12月2日 主分支合并、审核防误拒修复与低清图/守门题补测完成，转入阶段 3 交互回归与国赛材料重编

详见[12-02 合并后云端部署与补测记录](../evidence/national-2026-12/post-merge-verification-20261202.md)。

**本轮已完成**：

- **分支统一与推送**：已合并远端 `origin/main`（5 个提交）与功能分支，主干与功能分支均同步至远端。
- **审核防误拒修复与 `ai` 云函数回读**：修复 `cloudfunctions/ai/safety.ts` 将 `vision` 系统提示词误判为提示注入的线上回归，重新部署 `ai` 并下载回读 **22/22 根文件 SHA256 一致**。
- **vision 3 张低清图与升学守门题补齐**：低清 3 图中 2 张成功、字段正确 135/168（80.36%，0 编造，02-compact 低清图 59.9s 超时）；升学第一轮守门 g01–g04 **4/4 本地通过**（0 云调用），第二轮 3/4 本地拦截、g03 交云端兜底。
- **部门 f14 与课表 t01/t09 收口**：`qa.ts` 补入 `上述` 后 f14 真云 `replaced=false` 准确上屏；t01 真云冒烟 1/1 通过；t09 单条记录不支持分周次改地点的能力边界已落盘。
- **用量结算（2026-12）**：月累计 156 次 / 0.040975 元（上限 50 元）；12-02 日限额已用 8/60（余 52）。
- **升学 8 秒时延口径定案（12-02 负责人确认）**：取消 ≤8 秒内部硬线（非国赛硬门槛），历史 0/9 未达标记录与冻结题集保持原样不改写，国赛材料如实呈现 Fail-Closed 双向审核下的实测耗时与本地原文先行/取消/降级权衡。
- **阶段 3 核心闭环与布局回归（12-02）**：四个云函数回读 0 代码漂移；真云限定周次变更/撤销通过（原 51 门课未变）；原生模拟器课表助手确认/取消/降级 4/4 通过；12 个核心页面 320px 与 390px 均 12/12 零横向溢出；失物招领 5 页与学习计划页安全区及 3 页输入框 `cursor-spacing` 已修；部门 14 题逐题初核表已整理待签字，详见[阶段 3 回归报告](../evidence/national-2026-12/stage3-regression-20261202.md)。

**待办与后续收口（12-17 团队硬截止前）**：

1. **部门 14 题人工签字确认**：负责人复核[阶段 3 回归报告](../evidence/national-2026-12/stage3-regression-20261202.md)第 5 节初核表（重点 f07/f12 口径）并签字落档。
2. **体验版与真实学生试用（加分项）**：上传微信体验版、补真机截图与新版演示视频，邀请 3–5 名本校学生实测并留存脱敏反馈表（不编造数据）。
3. **国赛提交包重编与演练（12-11 至 12-14）**：锁定 RC1 唯一提交，重做 01–08 八项交付件（含 7 项 PDF、演示视频、源码 ZIP 与 SHA256 校验），在干净目录完成解压、安装、类型检查与构建演练。

**边界不变**：多微信号真机双账号并发交接仍为**受限未验**；f09 保持现状（9/10）与 vision 12 门课样本边界不变。

## 2026年12月1日 修复已部署并复验通过（课表 12/12 全过、部门 f04/f11 修复），待 PR 合入与端上 UI 验收

详见[12-01 重跑与复验记录](../evidence/national-2026-12/first-eval-rerun-20261201.md)。

**本轮已完成**：

- **安全隔离与部门修复已部署回读**：提交 `a787f15` 并推送至 `feat/national-ai-batch2-rerun`；`ai` 云函数已部署且 22/22 根文件 SHA256 回读一致。
- **课表助手 12 题复验全过**：12/12 成功、机判 12/12 全通过，0 审核劫持 / 0 空正文 / 0 超时。
- **部门问答 14 题 + f04/f11/f14 复验**：`unsupportedDisplay=0`；f04 不再被动态覆盖、f11 不再误伤否定句；f14 原始回答已准确引用 2026-03-10 志愿活动报道。
- **用量结算**：2026-12 月累计 120 次 / 0.028799 元，12-01 日限额 60 用 41 / 余 19。
- **失物招领真云 R4 与 01–04 屏收口**：8 个 `lost_found_*` 集合客户端直读/直写 8/8 全部 `-502003` 拒访；04 屏真实云端看板通过；01–04 屏原生模拟器截图与 320px 窄屏校验 4/4 零溢出，详见[失物招领收口核对记录](../evidence/national-2026-12/lost-found-closeout-20261201.md)。

**待办与后续收口**：

1. **分支合并**：在 GitHub 将 `feat/national-ai-batch2-rerun` 通过 PR 与 `origin/main`（5 个分叉提交）核对合并。
2. **课表助手端上 UI 闭环验证**：在模拟器/真机核对弹窗「确认前课表不变、确认后写入与提案一致、撤销恢复」。
3. **可选客户端微调**：在 `miniprogram/pages/departments/qa.ts` 的 `CAMPUS_NAME_EXCLUDE` 补入 `上述`，消除 f14 回答中「上述校区」的保守替换（不影响安全硬线）。
4. **待确认补项**：升学 4 道守门题（g01–g04）、vision 3 张低清图、以及部门/课表独立人工签字。

**边界不变**：多微信号真机双账号并发交接仍为**受限未验**；升学端到端 ≤8 秒硬线 0/9 未达标与 f09 保持现状（9/10）维持已记录结论。

## 2026年11月30日 执行器审查已修正，待重跑部门 14 题与课表助手 12 题

详见[首评补充与审查修正记录](../evidence/national-2026-12/first-eval-supplement-20261130.md)。

**已完成与已定案**：

- **vision 3 张原图**：3/3 成功、12 门课样本字段准确率 100.00%（达标；同组低清 3 张未跑）。
- **升学 10 道事实题**：f01–f08、f10 已逐题人工核对原文与关键字段准确（**9/10 = 90%**）；**端到端 ≤8 秒硬线 0/9 未达标**（wallMs 12.0s–24.1s）已如实入账。
- **f09 已定案**：保持现状，不修改 `miniprogram/services/advancement/index.ts` 对「分数线」的 `OUT_OF_SCOPE` 越界保护，升学事实按 9/10 归档。
- **执行器已修复**：`scripts/eval-national-questions.cjs` 已补齐部门 `qaChatEvent`/`guardTurn`、课表助手 `buildSystemPrompt`/`parseAssistantReply`/`summarizeChange`、升学对齐生产 `ADVANCEMENT_MAX_TOKENS`（`1200`）并修正拒答判分；`usage-before-vision.json` 与 `usage-before-department.json` 已恢复为 11-29 基线。

**待执行（须重跑与后续复核）**：

1. **刷新当日用量快照并过严格预检**：重跑前探测 `usage` 并更新 `usage-before-department.json`、`usage-before-timetable.json` 后运行 `npm run check:national`。
2. **重跑部门问答 14 题**（11-29 原批次因漏传产品 `system` 致 8 题编造，已作废）：

```powershell
npm run build
node scripts/eval-national-questions.cjs --scene=department --run
```

   重跑后人工核对 `displayTurn` 与 `rows[].answerText`，填写 `supportedAnswer` / `missingExplained` / `unsupportedDisplay`（**`unsupportedDisplay === 0` 为硬线**）。
3. **重跑课表助手 12 题**（11-30 原批次未走产品 JSON 协议与确认写入链路，不作闭环首评）：

```powershell
node scripts/eval-national-questions.cjs --scene=timetable --run
```

   重跑后核对 `parsedReply` 的 `query` / `change` / `clarify` / `out_of_scope` 协议命中与语义正确性（注：t07 删除按产品契约预期为 `out_of_scope`）。
4. **待确认补项**：升学 4 道守门题（g01–g04）与 vision 3 张低清图是否补跑。

**能力边界（现状，非待办）**：`AI_MAX_TOKENS` 硬钳 8192、云函数 60 秒上限不可调高，
纯模型识别整表 72 门实测 88.3 秒且截断，故 vision 样本固定 **12 门课**。
`AI_USER_DAILY_LIMIT=60` 限制单日调用上限。

**边界不变**：多微信号真机双账号并发交接仍为**受限未验**，不伪造真机证据。

## 2026年11月29日 批次2首评执行完毕：vision 达标，问答待补跑与人工复核

**已完成**（详见[首评结果](../evidence/national-2026-12/first-eval-results-20261129.md)）：

- **vision 3/3 成功、字段准确率 100.00%（252/252）、达标**，P50 38.2s / P95 38.8s，0.008030 元；
- **部门问答 14/14 链路全通**，P50 12.3s / P95 28.0s，0.002474 元；
- 修掉 5 个前置故障（密钥无模型权限 / 模型名前缀截断 / 输出检测超时 / **记账闸门卡死→新增 `releaseGate`** / 整表超时）；
- 修掉样本生成缺陷（跨节大块课漏渲染，曾把周六 16 门误判成模型漏识别）。

**待补跑**（个人日限额 60 次已用尽，`remaining: 0`，需次日恢复）：

```powershell
# 1) 先确认日限额已恢复
node scripts/probe-ai-raw-response.cjs --payload-file=<{"action":"usage"}> --out=<临时文件>

# 2) 升学问答剩余题（f05 空输出 + f08-f10 未执行）
node scripts/eval-national-questions.cjs --scene=advancement --run --only=f05,f08,f09,f10

# 3) 课表助手 12 题（本轮完全未执行）
node scripts/eval-national-questions.cjs --scene=timetable --run
```

**待人工复核**（执行器按设计不自动判语义，未复核保持 `null`）：

- 部门 14 题的 `supportedAnswer` / `missingExplained` / `unsupportedDisplay`：
  原始回答在 `artifacts/verify/national-department-first-eval.json` 的 `rows[].answerText`；
  **`unsupportedDisplay` 必须为 0** 是硬线。
- 升学问答 f01–f04、f06 的事实正确性；守门题 g01–g04 本轮未跑（执行器只跑 `fact_`）。
- 课表助手 t05–t09 改动类需核对「确认前不变、确认后生效」，t11/t12 拒答题需核对边界话术。

**能力边界（不是待办，是现状）**：

- `AI_MAX_TOKENS` 硬钳 **8192**，云函数执行上限 **60 秒不可调高**；
  实测纯模型识别整表 72 门课要 **88.3 秒且输出截断**。因此样本规模固定为 **12 门课**。
  要测整表需要提高 token 上限或换吞吐更快的模型——已记录在证据文档第 8 节。
- `AI_SAFETY_PROVIDER=openai`（第三方审核），**不消耗**微信 `msgSecCheck` 的 100 次/天配额；
  但 `AI_USER_DAILY_LIMIT=60` 是本轮真正的瓶颈，如需更多轮次请确认是否调整。

**边界不变**：多微信号真机双账号并发交接仍为**受限未验**，不伪造真机证据。

## 2026年11月28日 批次2真实云闭环：部署已收口，首评被内容安全 403 阻断

**已收口**：`ai` 与 `lost-found` 已部署并 download 回读——根文件逐字节一致（22/22、16/16），
锁文件与实际安装零版本差（106/106、104/104），批次 1 的 `transparency`/`moderation.js`/`drafts.js`/
`security.msgSecCheck` 在回读包中逐项确认。旧包留在 `artifacts/rollback-2026-11-28/` 可回退。
真实用量已回填，`npm run check:national` 通过。详见[真实云执行记录](../evidence/national-2026-12/cloud-real-run-20261128.md)。

**当前唯一阻塞（需负责人决定）**：线上 `AI_SAFETY_PROVIDER=openai`（第三方审核）被上游拒绝——

```text
内容安全检测不可用：HTTP 403 {"error":{"type":"permission_error","code":"upstream_refused"}}
AI_SAFETY_FAIL_MODE=closed ⇒ 全部 AI 动作被挡（vision 与 chat 都已实测同一个 403）
```

三条解除路径，任选其一：

1. **修好第三方审核密钥**（推荐先试）：按 [cloud/ai.md](../development/cloud/ai.md)「恢复第三方审核」，
   先在本地 `npm run probe:safety-key -- --base-url=… --model=…` 验证，**退出码 0 再改线上**，不在线上试错。
2. **切回微信官方审核**：`AI_SAFETY_PROVIDER=wechat`。要求小程序端触发（控制台/CLI 会得 `-501001`）；
   本轮已验证小程序端自动化通道可用，切回后可直接重跑。
3. `AI_SAFETY_FAIL_MODE=open`——**不建议**，文档写明生产不得使用，会放行未检测内容上屏。

**解除后按序重跑（脚本全部就位）**：

```powershell
$env:WECHAT_DEVTOOLS_CLI_TOKEN = '<临时注入>'   # 只进环境变量
& 'D:\微信web开发者工具\cli.bat' auto --project F:\VibeCoding\wx-match\dist --auto-port 9420 --trust-project
node scripts/eval-national-vision.cjs --run --only=01-grid.png,02-compact.png,03-card.png
node scripts/eval-national-questions.cjs --scene=department --run     # 14 题
node scripts/eval-national-questions.cjs --scene=advancement --run    # 10 事实（守门 4 道不调模型）
node scripts/eval-national-questions.cjs --scene=timetable --run      # 12 题
```

**本轮未完成，需在解除阻断后补**：

- 三套题集首评（本轮 **0 题**执行，不是「跑过没达标」）；
- 01–04 屏 AI 态单账号走查与 320px 截图（AI 卡片依赖同一通道；手工文本路径可走但没有 AI 态）；
- `lost_found_*` 8 集合安全规则核对——CLI 只有 `cloud env`/`cloud functions`，**没有读规则的命令**。
  两条可行路径：① 开发者工具控制台逐个 `.get()` 期望 `DATABASE_PERMISSION_DENIED`（推荐，比看配置强，
  也是阶段 3 手册 R4 要的证据）；② 云开发控制台逐集合比对自定义规则 `{"read": false, "write": false}`。

**边界不变**：多微信号真机双账号并发交接仍为**受限未验**，不伪造真机证据；语义评分留人工复核，
未复核保持 `null`。

## 2026年11月28日 国赛AI升级批次2（Track C+D）离线就绪，真实调用被令牌缺失阻断

批次 2 的可离线部分已完成（详见[状态](../status.md)与[vision 首评记录](../evidence/national-2026-12/vision-first-eval.md)）：`.xls` 脱敏渲染脚本产出 6 张样本、字段判分口径冻结、两套首评执行器与止损闸门就绪、用量快照登记、严格预检精确报阻。`npm test` 1591 项、phase2 37 项、phase3 离线 23 项、静态预检与文档检查全部通过。

**真实调用仍被同一件事挡住——这不是本轮的疏漏，是执行环境事实**：

1. `WECHAT_DEVTOOLS_CLI_TOKEN` 在本机**不存在**。`D:\微信web开发者工具\cli.bat` 存在、IDE 已在 12904 端口运行，但 CLI 直接拒绝：
   `initialize error: CLI access token validation is enabled. Provide the token with --token <token> or the WECHAT_DEVTOOLS_CLI_TOKEN environment variable.`
2. 因此**云端回读**（`cloud functions download/info`）、**部署**（`cloud functions deploy`）、**小程序端自动化**（`cli auto --auto-port 9420`）三条路全部不可用，连带 `vision` / 三套问答的真实首评无法发起。内容安全是 `AI_SAFETY_PROVIDER=wechat`（云调用），控制台/CLI/HTTP 触发只有 `-501001`，**没有等价替代通道**。
3. 按阶段 2 止损规则，本轮**未发起任何付费请求**，四份用量快照如实留 `result: null` + `status: BLOCKED_NO_CREDENTIAL`，不含任何猜测的用量或费用数字。

**凭据就绪后按此顺序即可执行（脚本已就位）**：

```powershell
$env:WECHAT_DEVTOOLS_CLI_TOKEN = '<临时注入>'
& 'D:\微信web开发者工具\cli.bat' auto --project F:\VibeCoding\wx-match\dist --auto-port 9420 --trust-project
& 'D:\微信web开发者工具\cli.bat' cloud functions download --env cloudbase-d2gjtbbwu3575cd7b --names ai timetable lost-found --project F:\VibeCoding\wx-match\dist
node scripts/probe-ai-raw-response.cjs --payload='{"action":"usage"}' --out=<临时文件>   # 回填四份 usage-before-*.json
npm run check:national                                              # 严格预检，退出码必须 0
node scripts/eval-national-vision.cjs --run --only=01-grid.png,02-compact.png,03-card.png
node scripts/eval-national-questions.cjs --scene=department --run
node scripts/eval-national-questions.cjs --scene=advancement --run
node scripts/eval-national-questions.cjs --scene=timetable --run
```

**仍需负责人提供**：

- **CLI 令牌**（唯一硬阻塞）：在开发者工具「安全设置」里取得，或关闭令牌校验；只在执行终端注入环境变量，不进仓库、不进日志、不进提交。
- **部署授权的明确一句**：批次 1 新增了 `ai.transparency`、`lost-found.prepareDraftPhoto/discardDraftPhoto/persistMatchRerank` 与 `config.json` 的 `security.msgSecCheck` 声明；按「先后端后前端」部署并在部署后回读哈希。
- **单账号走查与 320px 回归**所需的模拟器/真机操作窗口（同样依赖令牌）。

**边界（不因本轮而改变）**：

- 多微信号真机双账号并发交接仍为**受限未验**，不伪造真机证据。
- 语义评分（部门题 supportedAnswer / missingExplained / unsupportedDisplay，课表改动题的正确性）执行器**不自动打分**，留人工复核；未复核保持 `null`，不填 0 也不填对。
- `03-card.png` 初版 1,022,758 字节已贴 1MB 上限，脚本已改为超限自动降 DPR（现 619,798 字节）；真实调用前仍应复核体积。
- `bands: 'auto'` 会按带数产生多条模型账，6 张图的实际子调用数明显大于 6，成本按 `requestId` 聚合看。

## 2026年11月28日 国赛AI升级批次1（Track A+B）离线完成

批次 1 的 TDD 实现与离线门禁已完成（详见[状态](../status.md)）：A1 内容安全、A2 AI 拍照脱敏起草、A3 跨帖可解释匹配、A4 本机课表轨迹、B1 可信证据条、B2 只读成本看板。`npm test` 1541 项、phase2 37 项、phase3 离线 23 项、静态预检与文档检查全部通过。

**批次 1 遗留（离线证据的边界，不因本轮而消失）**：

- **部署尚未发生**：`lost-found` 新增 `prepareDraftPhoto` / `discardDraftPhoto` / `persistMatchRerank`，`ai` 新增 `transparency` 动作与 `elapsedMs` / `transparency` 响应字段，`config.json` 新增 `security.msgSecCheck` 声明。按「先后端后前端」部署并回读哈希；旧前端在旧后端下会因缺字段走保守分支（不显示证据条 / 不显示看板），不会显示假数据。
- **云调用必须由小程序端触发**：`msgSecCheck` 在控制台/CLI/云函数互调下只会返回 -501001。本轮 18 项内容安全用例全部是桩，「线上真能检」需要批次 2 从小程序端实测一次。
- **真实 AI 效果与成本未测**：拍照起草（`vision` + `lost-found-draft`）与跨帖重排（`chat` + `lost-found-match`）本轮**零付费调用**；04 屏看板的数字是服务端聚合的真实结构，但没有本轮的调用量支撑。
- **候选正文的读放大**：`rerankWithAi` 对前 5 条候选各读一次 `getPost`，真实云未建索引时的读延迟未测。
- 双微信号真机并发交接、320px 真机渲染与键盘/安全区仍为受限未验。

**批次 2（Track C+D）**：可离线部分已完成，见本页首段；真实调用、部署回读、单账号与 320px 回归统一被 `WECHAT_DEVTOOLS_CLI_TOKEN` 缺失阻断。多微信号真机继续标为受限未验。

## 2026年11月28日 国赛AI升级定稿与执行分批启动

负责人已确认 [01–04 屏设计](../design/national-ai-upgrade-2026-11/README.md) 定稿，[实施计划](../planning/national-ai-upgrade-plan-2026-11-28.md) 与 [执行提示词](national-ai-upgrade-prompt.md) 已落盘。已核实开发者工具 CLI 路径为 `D:\微信web开发者工具\cli.bat`，并确定将本机 `E:\Downloads\2026-2027学年第一学期班级课表.xls` 脱敏渲染为 ≥3 张课表截图用于 `vision` 多模态评测（原表与截图不入库）。执行分两批：批次 1（Track A+B）完成失物招领 UGC 内容安全、AI 拍照脱敏/可解释匹配/课表轨迹回溯及可信证据条与成本看板的 TDD 实现；批次 2（Track C+D）使用临时环境变量注入的 `WECHAT_DEVTOOLS_CLI_TOKEN` 完成云端回读与部署、脱敏课表截图评测、三套冻结题集首评与 320px/单账号回归，多微信号真机仍标为受限未验。

## 2026年11月28日 失物招领合入主线与国赛AI升级设计

按负责人确认（2026-11-28）：① 失物招领受控体验分支已合入 `main`，正式纳入国赛主线，`lost-found` 云函数已由负责人部署；② 受限于外部设备/账号条件，**无法进行多微信号真机测试**，双账号真机并发交接保持未验边界，不编造真机结论；③ 新增国赛 AI 升级方向（失物招领 AI 拍照脱敏起草 + 可解释匹配 + 本机课表轨迹回溯 + UGC 内容安全；AI 回复可信证据条 + 校园 AI 可信与成本看板），已先产出 4 屏设计评审件 `docs/design/national-ai-upgrade-2026-11/`，待定稿后编码实现；④ 阶段 2 AI 真实首评仍待负责人提供 `WECHAT_DEVTOOLS_CLI_TOKEN` 及真实课表截图（注：负责人提供的 `E:\Downloads\2026-2027学年第一学期班级课表.xls` 为 Excel 文件，尚缺 ≥3 张真实课表截图用于 `vision` 评测）。

## 2026年11月28日 阶段1基线核验

main 与远端一致（`e8d758f`，经 GitHub API 交叉核对；`git fetch` 因本机网络重置失败，下次触发重试）、备份分支与 artifacts 补丁/bundle 可验证、计划文件与 Issue #155 在、1032 项测试与类型检查/文档检查全部通过、阶段定时任务 11-28 → 12-17 齐全。证据见 [baseline-20261128.md](../evidence/national-2026-12/baseline-20261128.md)。**遗留（不变）：** 阶段2真实首评仍需 `WECHAT_DEVTOOLS_CLI_TOKEN`、云函数部署回读、usageSnapshot 登记与真实课表截图；未达标前不宣称 AI 指标通过。

## 2026年11月28日 阶段2准备

[阶段2证据目录](../evidence/national-2026-12/README.md)已冻结三套新题集（部门14题/升学10事实+4守门/课表助手12题）、截图识别判据（字段准确率≥90%）与三份预算；时延口径已冻结（升学≤8秒，部门/课表记P50/P95）。已补 13 条课表冻结快照 `timetable-fixture-20261128.json` 与 `scripts/national-preflight.cjs`，`npm run check:national:static`、7 项专项测试、全量 1032 项测试、类型检查、构建与文档检查均通过。真实首评仍待 WECHAT_DEVTOOLS_CLI_TOKEN、云函数部署回读、已登记 usageSnapshot 与真实课表截图后按目录前置执行；首评原始结果不修改刷分，未达标缩小主张。

## 2026年11月29日 阶段2 定向修复（首评仍被凭证阻塞）

真实首评**未执行**，四项 AI 指标仍待定：本机无 `WECHAT_DEVTOOLS_CLI_TOKEN` 与 `TCB_ENV_ID`/`TCB_SECRET_ID`/`TCB_SECRET_KEY`、`ai` 云函数未做部署回读、用量台账读不到（[`usage-before-20261129.json`](../evidence/national-2026-12/usage-before-20261129.json) 记 `accountReadable: false`）、仓库内无负责人提供的 3 张真实课表截图（只有一张合成图）。逐项核对见 [`blocked-20261129.md`](../evidence/national-2026-12/blocked-20261129.md)。

已在阻塞下完成四类缺陷的代码修复与仪器补齐：截断（`truncated` + 三处落点提示）、失败阶段（`stage` 十一项 + 客户端超时，文案仍以 `AI_MSG_*` 为准）、升学默认范围（未写年份取最新收录年、未写地区固定广东省，带 `assumedYear`/`assumedRegion`，页面标注默认口径）、部门限定检索（`departmentId` 两级缓存分键，未知部门在模型调用前拒绝）。`qaChatEvent` 原来不带部门 id，导致服务端部门分支在产品路径上走不到，已修。评测脚本改为按题带部门 id，并落盘 `serverTimings`/`truncated`/`stage` 与 P50/P95。界面先出设计图（[ai-truncation-20261129](../design/ai-truncation-20261129/README.md)）再改代码。验证：1098/1098 测试、双工程类型检查、docs:check 255 篇 0 错误、`check:national:static` 通过，另有一次部门限定端到端探针。

**待负责人/下次触发继续：**

1. **首评前置**（阻塞项，缺一不可）：`WECHAT_DEVTOOLS_CLI_TOKEN` 或 `TCB_*` 三件套；`ai` 云函数部署并回读配置；真实用量与预算登记（本轮读不到台账，不能当作已登记）；负责人提供 3 张真实课表截图并确认使用依据。
2. **新建夹具再测修复**：旧题集测不到本轮改动——升学旧 14 题每题都显式传 `{2026, 广东省}`，部门旧脚本不带部门 id。要量化默认范围与跨部门收敛，须另建「未写年份/未写地区」与「跨部门同一问法」两组新夹具，与旧 14 题**分开报告**，不得混算。
3. **设计图人眼复核与两处待拍板**：本机模型不接受图像输入，四张 PNG 只经溢出检查与尺寸/字节校验，未经人眼比对；课表截断条的四条数值偏差已逐条裁定（重试键补 `padding:0 2px`、`foot` 行距 2px、主句去字重三条按图对齐），仍留两项请负责人定：**项 5** 截断条 `margin:8px 0` 未照抄图上 `margin-top:10px`（实测外边距折叠后两者渲染同为 12px，改动不可见），**项 6** 设计图把提示条画在气泡内、实现是气泡外兄弟节点（属结构改动）。两项理由与改动入口见 [design README](../design/ai-truncation-20261129/README.md) 待拍板项 5、6。
4. **红态可独立复核**：现有红态由并行子代理实跑，主代理未回滚源码复现；若需更强证据，从 `origin/main` 建一次性 worktree 只回滚源码重跑。
5. **推送未完成**：本轮已在本地提交三个commit（`2002a2b` 修复、`8554407` 设计图、`1b68400` 文档），但 `git push origin main` 连续失败——`curl https://github.com` 返回 000、git 报 `Failed to connect to github.com:443`，是本机网络不通而非权限问题。下一次触发请先 `git fetch --prune origin` 核对远端是否已前进，再决定 rebase 还是直接推送。

## 2026年11月27日 国赛冲刺安排

按[国赛冲刺执行计划](../planning/national-2026-12-17-plan.md)执行：AI 独立首评与修复 → 核心闭环收口 → 12-10 代码冻结 → 12-14 材料冻结 → 12-16 提交 → 12-17 缓冲。Go/No-Go 检查日 12-05；AI 指标未达标的落点缩小参赛主张并同步材料，不删失败样本、不放宽口径。自动化任务自 11-28 起每日 08:00 触发，每次先同步远端最新提交再推进，12-17 收尾。历史独立质量（部门 9/14、升学 E 7/10、8 秒 0/8）保留为旧版成绩，最新版必须重新冻结题评测。以下历史段落继续保留，不覆盖本段。

## 2026年11月26日 失物招领受控体验 · 阶段二验收

阶段 2 两段已在分支 `codex-lost-found-controlled-experience`（基线 `dd55984`）交付并已合入 `main`。

- **已交付**：定稿收尾（13–27 共 15 屏，22/23/24 各一屏，新增 25 屏核对表，26/27 同页两态 + 索引）；
  第一段「入口 → 发布 → 列表/详情 → 规则候选」；第二段「认领 → 重进查状态 → 补充/审核 → 双方确认」；
  D4 评测按案例隔离 + 合成账号 + 生产读路径 + 限额复核。
- **已修掉的阶段一缺陷**：D1 认领人无重进链路、D2 非作者可读草稿、D3-1/D3-3 并发交接停在中间态、
  D3-5 同帖同人并发重复申请、D3-6/D3-7 两步写入留孤儿帖、D4 评测撞限额、D5 关闭原因未过校验。
- **新增回归入口**：`npm run verify:lost-found-phase2`（九项，可从干净检出一条命令复跑）。
- **阶段 3 待办（部分更新）**：`lost-found` 云函数已由负责人部署，线上版本回读、集合与安全规则复核、单账号主路径待执行；受限于外部条件，无法进行多微信号真机双账号并发交接测试。
- **仍待拍板**：默认页签、区域清单、时段枚举、交接公共见面点候选清单、第三卡片文案。
- **评测样本**：`tests/fixtures/lost-found/eval-set.json` 仍是合成样例（6 案例、可答 3 题），
  正式评测前替换为许可样本。

逐项红转绿证据、双宽截图与复验脚本见[阶段 2 记录](../evidence/lost-found-controlled-experience-phase2/README.md)。

## 2026年11月26日 失物招领受控体验 · 阶段 1（已完成，保留记录）

阶段 1（基线与设计）第二次修订版已在分支 `codex-lost-found-controlled-experience`（基线 `ef39d5e`）交付，设计共 13–24 十二屏，修法与逐项文件行号见[阶段 1 记录](../evidence/lost-found-controlled-experience-phase1/README.md)。

## 2026年11月26日 失物招领受控体验（规划记录）

优先执行[受控体验阶段 1](lost-found-controlled-experience-prompt.md)：复跑旧基线，交付窄屏与常规宽度的设计稿及问题清单。后续按[计划](../planning/lost-found-controlled-experience-2026-11-26.md)审图、审代码、验证交接。历史记录保留 09-30 暂缓时的状态。

## 2026年11月17日 最新版提交材料

本版材料制作与包校验完成：15页Word/PDF、单一负责人确认视频、337文件源码子包与正式命名ZIP已准备；新私有Release草稿12个附件摘要一致，旧r4草稿已删除。1025项仓库回归及5项打包用例通过，独立解压安装/类型/构建通过。交付见[PR #154](https://github.com/Iskuyal/lingnan-xiaozhan/pull/154)。正式赛事提交仍未执行，不自动启动学校上报或回执任务。

负责人已提供并确认最新视频，要求不再审查内容。本次[最新交付](../competition/submission-latest/README.md)只使用该原文件及本版重新生成的Word/PDF、虚构输入、源码和验证记录；旧预提交目录、旧视频、旧截图和旧Release按要求移除。Git及技术证据保留历史，历史链接指向移除前固定提交。本轮不新增真实业务AI请求、不部署；没有赛事提交或回执。

以下日期段落是历史记录，不能覆盖本版唯一交付入口。


## 2026年11月30日 阶段2第二轮冻结（首评仍被凭证阻塞）

同步前置：`git fetch` 成功，`origin/main` = `9726c19`，与本地 0/0。五条前置仍全缺（CLI token、云凭证、云函数回读、用量台账可读、3 张真实课表截图），**真实首评未执行**，四项 AI 指标待定。

已完成：[第二轮证据目录](../evidence/national-2026-12-round2-20261130/README.md)冻结部门 12 题 / 升学 10 事实 + 4 守门 / 课表助手 12 题，与第一轮严格分开、不混算；三份来源快照逐字节副本；三份预算上限 12 / 10 / 12 次云调用、各 0.05 元；[usage-before-20261130.json](../evidence/national-2026-12-round2-20261130/usage-before-20261130.json) 记 `accountReadable: false`、本轮真实模型调用 0。仪器加固三项：预检两批化并修掉上一轮「整批关闭题面文字断言」的缺口（改为按批次锚点表，未登记批次报错）；部门 eval 兼容第一轮旧 kind 且只派生展示字段；来源快照校验改为「解析后须在 `docs/evidence/` 内 + 有 sha256 则强校验、无则标 `unverified_no_checksum`」，第一轮 14 题恢复可加载。验证：静态预检两批 exit 0、严格预检按预期 exit 1（占位 + 凭证）、全量 `npm test` 1120/1120、`npm run typecheck` exit 0、docs:check 256 篇 0 错误。已提交推送 `8c1f706`。

**待负责人/下次触发继续：**

1. **首评前置（阻塞项，缺一不可）**：`WECHAT_DEVTOOLS_CLI_TOKEN` 或 `TCB_*` 三件套；`ai`/`timetable` 云函数部署并回读配置；真实用量与预算登记（本轮读不到台账）；负责人提供 3 张真实课表截图并确认使用依据。仓库内唯一图片 `docs/competition/submission-latest/inputs/虚构课表截图.png` 是合成件，**不能当真实截图证据**。
2. **第一轮题集仍无字节校验**：第一轮 `sourceSnapshotFile` 跨目录指向 `../fresh-quality-2026-10-30/` 且未声明 sha256，现在能加载但标记为 `unverified_no_checksum`。若要防来源漂移，需由题库作者补 `sourceSnapshotSha256`（属改冻结数据，需负责人决定）。
3. **首评与调参严格分离**：第二轮结果只用于「同一套 prompt 下是否出现新失败模式」，不得与第一轮混算，也不得用第二轮结果调参后再宣称第一轮达标。
4. 11-29 遗留不变：新建「未写年份/未写地区」与「跨部门同一问法」两组夹具与旧 14 题分开报告；设计图两项待拍板（截断条外边距、提示条结构位置）；红态由子代理实跑、主代理未回滚复现。

## 2026-11-16 r4准备收口

代码合main、仓库改名、三份Word/PDF更新和赛事包准备已完成，见[r4交付](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-2026-11-15/README.md)与[材料PR #153](https://github.com/Iskuyal/lingnan-xiaozhan/pull/153)。Release保留为私有草稿，12个附件摘要已核对。本轮没有正式提交、学校交接或回执；负责人如继续提交，应核对当前有效入口、校内节点及实际个人字段，不沿用已过期的预指导表单日期。历史AI质量/时延、320独立复跑及平台交互缺口仍按原记录保留。

## 2026-11-15 main与r4材料续办

负责人现已明确授权最新代码合入main及仓库更名，[PR #152](https://github.com/Iskuyal/lingnan-xiaozhan/pull/152)已完成，仓库为Iskuyal/lingnan-xiaozhan。当前更新[r4文档与提交包](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-2026-11-15/README.md)；后续实际待办仍是独立AI质量/时延、320独立复跑及已披露平台交互边界，不因改名、合main或材料准备而视为通过。下面“本轮不自动合main”等段落保留各自日期的历史决定，以本节更新当前授权和状态。

## 2026-11-15 GitHub任务归档

负责人要求清理GitHub Issues及分支，原 [#5](https://github.com/Iskuyal/wx-match/issues/5)、[#93](https://github.com/Iskuyal/wx-match/issues/93)、[#94](https://github.com/Iskuyal/wx-match/issues/94)、[#147](https://github.com/Iskuyal/wx-match/issues/147) 均按 `not_planned` 归档关闭，原文、评论和失败记录保留。关闭的是旧任务载体，不能据此写成全部验收完成；后续重新启动时按明确的新范围建票。

实际剩余事项继续保留：

- 岭南红UI：320逻辑宽度独立复测、已披露设计差异及部分键盘/安全区/分享等平台交互边界；三人实现及审查已经由 [PR #150](https://github.com/Iskuyal/wx-match/pull/150) 合入审查分支，1025项回归及原生证据见[审查报告](../review/lingnan-ui-integration-2026-11-14.md)。
- AI与来源：独立质量和时延、来源范围/冲突样本及检索边界仍未闭环；10-30的E首评7/10、8秒内0/8等历史结果保持原状，本轮没有新增真实评测。
- 资讯：真实定时日志、多页与采集范围的未闭环项保留；不因清理Issues而宣称已验收。

清理后只保留 `main` 和 `codex/review-ai-experience-20261110` 两条长期留存分支，后者保存最新成果；本轮不自动合main。下面各日期段落里的“保持开放”等描述保留当时状态，由本节更新其GitHub状态。

## 2026-11-14 三人交付合并审查

A/B/C及公共基础已交付并集成；[审查修补与证据](../review/lingnan-ui-integration-2026-11-14.md)记录1023项回归和原生跨模块检查。当前剩余是320逻辑宽度独立复跑、已披露设计差异和相应平台交互边界；不再将三人的实现列为未开始。Issue #147按这些边界保持开放；本轮只向 `codex/review-ai-experience-20261110` 合并，不自动合main、部署、上传或更新参赛包。下方11-13及更早段落保留当时状态。

## 2026-11-13 三人并行原生实现

负责人已确认79图，视觉定稿前置已解除。[共享约定及A/B/C任务书](lingnan-ui-parallel/README.md) 固定代码/设计基线、文件归属、公共导航接口和最终审查材料。三人分别开发和自测，A先发布共同基础，B/C合入同一NAV_SHA；Codex最终审规范/规格并重跑集成测试。代码尚未实现，无新增真实AI或部署许可，不自动合main或关闭整体验收。

## 2026-11-11 岭南红 UI/UX 重设计

11-13续办完成线：当前同版两份独立总体评分的最低值须达到8.5/10；不混用历史分数。79画面最终两份独立意见为8.5/8.6，静态完成线已达。评分目标未进入评审提示。

负责人要求先画设计图。[79张新提案、完整图册与任务路径](../design/lingnan-red-2026-11-11/README.md)已形成，现阶段等待视觉定稿；新的四项主导航和学习/校园聚合入口尚未实施。此前“保留首页”的口径仅描述上一轮。暂缓失物招领不恢复，原有课表与学习计划契约不变；不把静态检查或独立审美意见视为微信/真机/评委验收。此前暂存功能与设计稿按已有授权纳入Git交付；视觉定稿与新UI实施仍为下一步。

## 2026-11-11 AI学习计划

[Issue #146](https://github.com/Iskuyal/wx-match/issues/146)已完成本地实现、原生固定响应和新授权的单次真实样例。918项测试通过；真实约束解析正确，规则生成3段、无已知课程冲突，原51条逐条不变。[最终证据](../evidence/ai-study-plan-2026-11-11/README.md)保留请求0的初始化预检与实际请求1的通过记录，不再复用本轮单次许可。打卡、自动重排、首页改版和客户端上传不在本期；代码仍在工作区，没有重开既有人工验收待办。

## 2026-11-10 当前执行项

11-11续办完成：[Issue #145](https://github.com/Iskuyal/wx-match/issues/145)的限定周次调课与计划重开/对应周课表列表已实现。撤销保留字段问题先复现后修复，905项测试通过；`timetable`已部署且8/8回读一致，真实限定调课/重试/撤销及唯一一次真实AI样例均通过，临时课程已清理，原51条逐条不变。[最终证据](../evidence/notice-plan-loop-2026-11-10/README.md)区分真实与夹具。源码仍在工作区，客户端未上传体验版；这不重新开启此前关闭的真机或提交任务。以下较早实现记录保留历史口径。

按赛事评语「加入更多 AI 功能、优化应用界面」，本轮已实现四条创新点与界面改版，设计与实现对照见 [AI 创新点提案](../design/ai-innovation-2026-11/README.md)。**已在微信开发者工具实测通过**（负责人提供 CLI 访问令牌后取得）：旧功能回归 25 项 + A/B/C/D 专项 22 项全通过，详见 [当前状态](../status.md)。设备侧剩余为「扫码上手机」这一人工步骤。

| 当前项 | 状态与下一动作 |
| --- | --- |
| AI 创新点 A–D 与界面升级 | **代码完成、876 项测试通过、开发者工具模拟器实测通过（22 项）**：A 通知一键调课（真实模型 1 条提案→写入 51→52 门→撤销回 51 门）、B 首页「今天」、C 目标倒排计划（只存本机，云端未污染）、D 语音入口（识别未接入）。实测抓出并修掉三个真实缺陷：`?ask=` 未解码、A 缺直达入口、没作息误报「今天上完了」+同段重复印两遍。复跑命令：`$env:WECHAT_DEVTOOLS_CLI_TOKEN='<令牌>'; npm run build; cli.bat auto --project dist --auto-port 9420 --trust-project; npm run verify:ai-features`（注意：改了代码后必须 `cli.bat close` 再 `auto`，且开发者工具的编译缓存按**项目路径**存——只清 compile 缓存时 WXML 会更新而 JS 仍是旧的，最稳是复制 dist 到新路径再 auto） |
| 真机扫码验收 | **未执行**。预览二维码已生成（包体 538.5 KB，`artifacts/preview/preview-qr.jpg`），扫码、上手机、真人点按属人工步骤；模拟器通过不等于真机通过 |
| D 语音输入的真实接入 | 未做。项目未声明同声传译插件、云函数无 ASR 通道，当前按钮只做诚实降级。若要真做，需先决定插件方案与额度影响，再补设计图与测试 |
| 首页「全部」二级页 | 未做。设计图 01 里入口收成一排四个，体测/升学/答辩仍在首页「学习与成长」，没有二级页；若评委反馈首页过长再考虑 |
| 通知提案的批量撤销 | 未做。当前只保留最近一次应用的 10 秒撤销，多批历史不落库 |

## 2026-10-30 当前执行项

以下优先于下方旧日期快照；学校上报已由负责人本轮明确关闭，不能再从旧表恢复成待交接、待回执。正式名、团队、往届成果、真机、Figma、来源/数据处理及人工验收原始材料等已关闭或已确认事项仍沿用既有决定。

| 当前项 | 状态与下一动作 |
| --- | --- |
| AI稳定性与业务补片 | **本轮完成**：[5分31秒完整实录](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/demo-video-2026-10-30/README.md)含5次成功真实业务请求；5次直接稳定性复测通过，单周解析修复并通过783项测试，不外推长期SLA |
| 部门/升学独立效果 | [S/D/E首评与修补](../evidence/fresh-quality-2026-10-30/README.md)已执行；S原9/14，误拦与缺失范围修补有73项及原生回放，后续仅回归；负责人确认1200，旧截断3题恢复，E仍7/10、8秒内0/8。保持NO-GO；当前日余量7，不重试洗分，不自动换模型/审核或放宽8秒 |
| 资讯定时/真实多页与范围 | 仍需实际运行与范围决定，不用部署成功替代 |
| 目标日/校历/体测与#24 | **负责人均已确认当前规则**：可选计今天、当天提示、过期保留；日期缺失给官方入口，起算日用户填；体测低于最低档0分估算并注明限制，不作学校成绩。原生体测完整/缺项通过，空白未复现；按有限范围同步收尾票据 |
| 当前版正式材料与包 | **r3已制成**：12页a–g PDF、5分31秒完整实录、10张实际视频截图、13条评委虚构课表、技术/运行/评测说明及正式命名ZIP（约22.78MB）；独立解压安装/类型检查/构建及包内关键修补验证通过。见[r3交付](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-2026-10-30/r3/README.md)，r1/r2保留 |
| 学校上报/交接/回执 | **负责人决定关闭，未执行、未取得回执，不再作为待办** |
| 在线提交动作 | 本轮未执行。金山链接为10-31 15:00截止的预指导表；所需成员uid/手机号/网盘链接/公开视频链接不代填。该事实不重开已关闭的学校上报任务 |

早前GitHub票据按[逐票核对](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-2026-10-30/issues-audit.md)处理；本轮新增AI补片、设计定稿及后续材料更新按实际完成同步，独立质量缺口仍保留。旧表里的“AI未补录、体测空白未核对、目标日/校历待定”不再覆盖本节。

本轮[GitHub实际回读](../evidence/ai-resume-2026-10-30/issues-closeout.json)：已关闭#4/#6/#24/#90/#91/#92/#116；当前只保留#5/#93/#94三票。源码与材料随[PR #144](https://github.com/Iskuyal/wx-match/pull/144)归档，不把关闭任务等同于已向赛事提交或质量指标通过。

## 历史进展与旧待办快照

以下保留原日期与旧证据；其中“视频未制作”“手工新增缺新版记录”“学校待上报”等不得覆盖本页最新执行项。

**2026-10-30 负责人关闭五项人工前置**：指导教师与校内交接字段、来源许可与数据处理（含第三方计费/条款、删除与公开试点边界）、真机验收、Figma 同步、真实学生样本——负责人确认**关闭**，不再列为待办。**人工验收与人类二审原始材料同样关闭**：负责人明确「测试都正常、不补」，不再要求归档原始文件/设备版本/逐题记录。关闭不等于已取得证据；历史记录与既有确认保留，不补造。详见[负责人确认](../competition/owner-update-2026-10-29.md)与[状态](../status.md)。

**新批续办**：[12题首评](../evidence/fresh-department-2026-10-29-round2/README.md)实际2请求/1答案，主模型30秒超时费用未知即停止，10题未调用，不判全题集通过。名称已于 22:10 改为「岭南小栈」（源码/配置/设计图同步），清编译缓存后原生截图复核通过，见[名称证据](../evidence/app-name-2026-10-29/README.md)。**23:05 稳定性定位与修复（已部署）**：初始 10 次 9 成 1 败；控制台 `AI_SAFETY_TIMEOUT_MS=30000`/总截止 40000 与运行实例不一致，实际读到代码默认 6000。已部署按提供方区分的默认值（wechat 6000 / 第三方 30000）并回读验证；当晚第三方审核尾部抖动（2–3s 到 >30s），建议演示期临时切 `AI_SAFETY_PROVIDER=wechat`（微信通道可用、约 100 次/天）。个人日额度已用尽（73/60，00:00 CST 重置）。见[稳定性证据](../evidence/ai-stability-2026-10-29/README.md)。[公开平台条款](../product/commandcode-terms-2026-10-29.md)已核；账号ZDR/路由/地区、学校材料许可与第三方计费条款按负责人 2026-10-30 决定关闭，不再补造。升学历史时延分析已完成，但无新独立成绩，未达≤8秒。

**2026-10-29 20:24 负责人决定**：费用预算按「评委使用」直接放行（沿用月度 50 元硬上限）；内容安全继续第三方 `openai`，[G-H3](#已从待执行清单移除) 关闭。随后完成[评委路径验收](../evidence/judge-path-2026-10-29/README.md)：完整开发者工具验收 **24/24 通过、0 skipped**，课表助手页面级真实回答 16.2 秒且与课表数据一致，部门 AI 真实回答正常；本次验收增量约 0.0048 元，当月 528 次/0.1118 元（上限 50 元）、个人日 27/60。独立效果评测（N1/R1）仍需另冻未调参新题。

**2026-10-29授权实绩**：[CI修复、依赖随包部署与回读](../evidence/closeout-2026-10-29/README.md)已完成，实际下载依赖审计0通告。部门14题不再是0调用：实际11请求、10答案，审核超时且费用未知后停止；[新首评与展示缺口](../evidence/closeout-2026-10-29/department-first-review.md)保留未通过。已离线修补笼统缺失说明，778项本地测试通过，但不把回归写成独立效果。仍需新超时费用处理、后续独立新题、升学效果与时延、定时/多页原始记录、其他来源/第三方条款及负责人保留的最终视频、正式包与学校上报。

**2026-10-29更新**：正式名「岭南小栈」（当日 22:10 最终；早前曾定课表小栈）、团队Inlux/C组三人、往届成果无，已登记；原始人工验收与人类二审按负责人确认通过，**2026-10-30 负责人确认测试正常、原始材料不补，该关口关闭**。旧4条费用无法确认，保留未知；**预算已按「评委使用」放行（20:24 决定）**，当月已入账约 0.1145/50 元；仅做评委路径与稳定性验证，未做正式独立评测。当前版真实业务/视频待负责人确认后制作；正式包与上报稍后。队伍姓名本地受控归档，指导教师及具体交接信息未在当前图中显示。最新材料见[10-29候选修订稿](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-candidate-2026-10-29.md)。

**2026-10-23云包读取补记**：三条函数业务根文件与候选一致；下载包 follow-redirects 已装 1.16.1，锁文件已在后续提交同步为 1.16.1 并随包部署，本项闭环。定时执行、真实多页等证据不因代码一致而关闭。详见[回读差异](../evidence/competition-closeout-2026-10-23/cloud-readback.json)。

**2026-10-23材料续办**：[收尾责任表](closeout-2026-10-23.md)已逐项列出性质、负责人和关闭条件；[技术附录](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/technical-appendix-2026-10-23.md)及[包内运行配置说明](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/runbook-candidate-2026-10-23.md)已完成。系统/页面图、16页清单、4段固定源码讲解和包内配置阅读入口不再列为缺项；新候选收录本轮全部30张离线截图。名称、核账、真实效果、真实业务/真机视频、许可与学校回执仍保留。

**2026-10-23 执行入口**：[参赛收尾执行卡](closeout-2026-10-23.md)。源码候选 `e389e6a` 的独立安装、typecheck、767项测试和四份依赖审计通过；新 UI 在重启后完成390px原生离线检查10/10、30张截图，先前EEXIST/RPC阻断保留历史，真机未连接，真实AI停止关口未解除。[七项候选稿](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-candidate-2026-10-23.md)、[新录屏脚本](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/demo-script-2026-10-23.md)与[回归步骤](../testing/submission-rehearsal-2026-10-23.md)已准备，实际候选包检查见[证据](../evidence/competition-closeout-2026-10-23/README.md)。正式名仍未定；报名、C组、队伍信息、学校统一上报和校内节点负责人已掌握，剩余是填入受控交付件与登记具体交接信息。校徽许可已记录，其他内容许可不自动扩大。代码、部署、模拟器、真机与效果继续分别验收。

核对日期：2026-10-22（仓库与分支收尾；真实实测仍按各记录日期）。收尾前基线 `main@fbb1b5b`（PR #136 设计稿已合入）；本轮收尾见[收尾记录](../evidence/agent-closeout-2026-10-17/README.md)与[PR #138](https://github.com/Iskuyal/wx-match/pull/138)，旧清单完整保存在[收尾前快照](../archive/pending-before-closeout-2026-10-03.md)。当前结果见[项目状态](../status.md)、[收尾证据](../evidence/agent-closeout-2026-10-03/README.md)与[任务维护记录](../evidence/agent-maintenance-2026-10-07/README.md)。代码合入、云端部署、模拟器、真机和效果达标分别判断。

## 已从待执行清单移除

- 2026-10-08 遗留的两处修复已提交并随收尾 PR #138 合入：网络类传输失败可读文案（不再把平台英文原文递给用户）、`verify:wechat` 等终态并以 `skipped` 记录本机网络阻断。它们不再是未提交材料。
- 57 屏全流程 UI 设计（PR #136）已按负责人确认合入 `main@fbb1b5b`，设计稿不再是待评审件；[Issue #137](https://github.com/Iskuyal/wx-match/issues/137) 的16页原生重写已由[PR #139](https://github.com/Iskuyal/wx-match/pull/139)合入main `a35ec6c`，767项本机测试与390px模拟器10项离线交互通过，见[证据](../evidence/lingnan-ui-2026-10-17/README.md)；320px浏览器辅助8画面无横向溢出；320px原生、真机及真实云端仍单列，不能写成全面端上验收。
- 2026-09-22 起未跟踪的 [Ticket 12](tickets/12-timetable-page-tidy.md) 与 [云配置向导](../../scripts/wizard-cloud-config.ps1) 已归档入仓；Ticket 12 已补记本轮UI核对结果；其历史决策与真实验收仍按票内边界保留。
- 2026-10-29 待办 V8 的两个 Excel 导入尾巴已用独立脚本在原生模拟器 + 真实云端解析（`timetable` 云函数）下复跑通过：不可解析文件文案可读且不含平台原文；真实教务样本进入确认页后「放弃导入」，课表条数保持 51 门且回到引导态；无学分版式解析出 3 门课，课程名/教师正确并留 3 条待核对。全程 **0 次付费 AI 调用**，证据见 [excel-import-native.json](../evidence/closeout-2026-10-29/excel-import-native.json) 与三张截图；本项不覆盖 `verify:wechat` 其余 AI 问答项与真机，不能互相替代。
- 2026-10-29 待办 G-H3 已由负责人决定：**内容安全继续使用第三方 `openai`**（费用按「评委使用」放行，月度 50 元硬上限不变）。[评委路径验收](../evidence/judge-path-2026-10-29/README.md)中 `verify:wechat` 24/24 通过、课表助手页面级真实回答 16.2 秒且与 51 门课数据一致；材料需如实标注当前审核配置。
- 2026-10-30 负责人关闭五项人工前置：**指导教师与校内交接字段、来源许可与数据处理（含计费条款、删除与公开试点边界）、真机验收、Figma 同步、真实学生样本**。关闭表示不再列为待办、不要求补造；既有确认与历史记录保留。教师/交接字段以负责人确认为准；真机与 Figma 不再是参赛收尾阻塞。
- 2026-10-30 人工验收与人类二审原始材料关闭：负责人明确「测试都正常、不补」，直接关闭。待办 `G-H1` 移除；[人工验收清单](../testing/manual-acceptance.md)末尾的逐项缺口清单作为历史记录保留，不再作为待归档任务。对外统一写「负责人确认通过（2026-10-29）」，不补造准确率/通过数/耗时/版本。

- 答辩练习 G0 素材、G1 真实首评、G2 设计件、G3 最小流程和 G4 部分真实/真机验证已交付，不能再写「页面未实现」或「真实首评从未执行」。负责人设计接受与阶段验收另计。
- PR #129 已合入 main（3dfbfe8）：依赖审计修复、75 秒客户端兜底、G5 三份素材；本轮补严文档目标必须被 Git 跟踪，改正三份素材中的旧 30 秒表述。它们不再是待编码任务。
- 升学第二批冻结 14 题已在 10-03 执行，7 次真实云请求，守门 6/6；不能再写「日额度拦下后尚未执行」。本轮事实题 4/8、时延 0/7 达到端到端 8 秒，效果仍未达标。
- N4「没有现场模型解释」的阻塞已由 10-02 的 source: live 回归补上；入库 JSON 是真实返回，截图文件的版本归档另计，不把回放当现场。
- 10-08[校长审核材料](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/principal-2026-10-08/README.md)已随PR #133归档：16页PPT/PDF冻结为v6.5，3分54秒v7代码动画配套字幕、试听、讲稿和源码；v2.1保留为历史。代码复现视频不替代最终真机录屏；答辩G5素材仍是另一方向的备用参考。
- 七项作品说明已有[内部完整稿](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-draft-2026-10-03.md)，不再是空模板；正式提交的人工字段、最终视频及回执仍未完成。

## 尚未满足的验收与人工前置

| 编号 | 当前缺口 | 下一步与判据 |
| --- | --- | --- |
| AI-STAB | 第三方审核尾部抖动（2–3s 到 >30s，已出现 30s 超时）；控制台 `AI_SAFETY_TIMEOUT_MS` 未被运行实例读取；个人日额度已用尽 | 已部署代码兜底：第三方默认 30000 / 微信 6000，部署回读逐字节一致，`moderateText` 验证 30000 生效。演示期建议控制台临时 `AI_SAFETY_PROVIDER=wechat`（微信通道 probe 可用、约 100 次/天）；日额度 00:00 CST 重置后用同一探针复测 5 次，再决定新批；第三方抖动与服务商日志另计。证据见[稳定性探针](../evidence/ai-stability-2026-10-29/README.md) |
| UI1 | 57 屏设计与原生重写均已完成；e 项真实截图与最终视频未按新界面重做 | 设计随 [PR #136](https://github.com/Iskuyal/wx-match/pull/136)、16 条页面原生实现随 [PR #139](https://github.com/Iskuyal/wx-match/pull/139) 合入 `main@a35ec6c`；767 项本机测试、390px 模拟器 10 项离线交互与 320px 浏览器辅助 8 画面见[证据](../evidence/lingnan-ui-2026-10-17/README.md)。下一步只做：按新界面重做 e 项真实截图与最终视频（真机、Figma 已按负责人决定关闭，不再列待办） |
| T12 | 历史第1–4项已有新UI处理与测试依据；原验收框和#24决策未完全闭环 | [Ticket 12](tickets/12-timetable-page-tidy.md) 已补10-23逐项核对：无法落格课程可管理、按钮恢复、列表保留与提示一致、滑层有测试；不重复修复。保留#24决策、判断项及新版端上/真机原始记录 |
| N1 | 升学独立效果未达标，8 秒端到端时延未达标 | [最新优化](../evidence/advancement-optimization-2026-10-03/README.md)：B回归4/8、守门6/6、8秒0/8。C14题首次本地5/6已用于薪酬修复，B/C只算回归。**预算已按「评委使用」放行（2026-10-29），旧4条费用保留未知、不补猜**；600→1200 token 方案仍未决定（当前配置仍 600）。下一步：先读当日/当月用量登记本轮预算，再另冻未调参 D≥10 题真实首评。事实≥80%、守门全对、逐句引用支持且无未支持断言；降级不算成功 |
| N3 | 当前升学语料没有真实冲突样本或冲突检测 | 已如实登记限制；扩资料时核对适用年/地区/范围，不能声称已覆盖真实来源冲突 |
| N6 | 已按负责人决定关闭（真机验收不再要求） | 历史记录保留；不把答辩真机或模拟器记录外推为其他页面验收 |
| R1 | 10-29独立14题首次部分执行，展示完整回应及费用仍未闭环 | [新首评](../evidence/closeout-2026-10-29/department-first-review.md)：11请求、10答案、1审核超时费用未知、3未调用；已答7/10有据回应，缺失说明2/5清楚，不给全14题通过率。文案已离线修补，本批后续仅回归，不能据此关闭独立效果缺口。预算已放行（2026-10-29），后续按另冻新题做独立首评 |
| D1 | 升学已定≤8秒；答辩已接受当前实测时延并显示20–45秒；课表/部门等其余场景门槛待定 | 按[答辩定稿记录](../design/project-defense/README.md)与各场景实测分别核对。默认服务端预算、客户端75秒兜底和质量时延门槛是不同层次 |
| V1/V4 | 资讯定时执行原始记录、范围选择与真实多页 | 当前云数据库只有10条，第二页0条；sync_state普通客户端拒读。C1负责人确认通过保留为历史确认，不能编造当前定时日志；全量策略待 D6/D8/D17/D18 决定，不用自动抓取替负责人决定 |
| V7 | 课表首次整份替换与手工新增的新版云端证据 | 旧数据只读51门正常；写入需可丢弃测试账号/数据。负责人归属测试已确认通过，只补原始版本与记录，不重新虚构验收 |
| V5/P6 | 最终真机录屏、完整参赛包和学校上报回执 | 七项稿与源码审查包不是正式提交；确定版本后补完整视频、授权/历史说明、名称及交接，由学校上报并保存回执 |

## 仍待负责人评审的设计和范围

2026-10-17 更新：[岭南全流程 57 屏 UI 修订稿](../design/lingnan-ui-2026/README.md)（[Issue #135](https://github.com/Iskuyal/wx-match/issues/135)）已由负责人确认作为 UI 重写依据（见 [Issue #137](https://github.com/Iskuyal/wx-match/issues/137)），设计文档随 PR #136 合入 main；正式评审时点与 Figma 同步状态见设计说明。用户已选择官网盾形校徽；Figma 当前仍为门楼版 44 屏初稿，受 MCP Starter 额度限制，待同步最终修订并补全远端截图、清理封面与核对原型。保留这些具体未完成项，不以本地静态检查通过关闭既有设计或真机票。

目标日、校历/考试、体测设计仍有待拍板项；升学04–07已于09-30定稿，01–03另计。#89来源核验已按自身判据关闭，#90–#94不能因为实现合入就统一关闭；设计、人类判定、真机或模型效果缺口按原票验收项保留。P2/P3资料范围和技术取舍 D13–D16、体测最低档估算口径等原待定事项见快照，未得到新决定的继续有效。

GitHub收尾：G2已有负责人2026-10-01定稿记录，#113设计票完成；G3实现、部署回读与行为回归满足本票判据，#114实现票完成。#111/#112/#115/#116保留人类收尾，#90–#92转为设计等人类前置，#93/#94保留效果等缺口。关闭实现或设计票不等于关闭G4人类二审和学习效果验收。2026-10-18 #139 合入后 #137（UI 重写）已关闭；#135（Figma 同步）保持 ready-for-human。2026-10-22 分支收尾后仓库仅剩 `main`。

## 暂缓与不执行

- 失物招领后续、AI匹配、部署与真机验收仍按09-30指令暂缓；不列本轮收尾阻塞。
- Ticket 10校园通知RAG与Ticket 11 OCR是国赛候选，D4–D9等未决关口保留；省赛不算已完成能力，不自动全量抓取。
- Ticket 08正式发布/分享/单页模式仍是wontfix。本次按预览演示，不补分享、不自动认证备案或发布。
- G0–G4旧执行提示词与PR #123、#128均属历史/已被后续成果覆盖。后续从本页接任务，不再次执行旧G1首評或重复A1–A5。

## 升学本轮已做与待恢复

跨主题检索、官网9段原句、逐句引用绑定、服务端范围复核、已知空响应用量、并发分带记账和薪酬守门已修复，747项本地、22/22云回读、6项mock端上已完成；无未解决代码审查阻断。[C生命周期](../evidence/advancement-optimization-2026-10-03/c-lifecycle.json)保留首轮失败与修后回归。

预算已按「评委使用」放行（2026-10-29 20:24）；旧4条费用仍保留未知、不补猜；600→1200 token 方案未决定，当前仍 600。升学独立首评仍需另冻未调参 D≥10 新题；真机与最终版本证据另计。本轮实读个人 39/60、月已入账约 0.1145 元（2026-10-29 22:30）。[恢复提示词](advancement-model-prompt.md)已取代“尚未接模型”的旧说明。
