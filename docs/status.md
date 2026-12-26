# 项目当前状态

## 2026年12月25日 官网国赛要求实时复核与国赛提交包制作验收（本地已完成，未代为提交）

1. **官网最新国赛要求实时核实（2026-12-25）**：通过浏览器实时读取第九届传智杯赛道详情页（`https://www.boxuegu.com/matchTrack/detail/?id=10038`）、大赛通知（`id=10105` / `id=10106`）与《国赛报名通知》PDF，确认国赛作品提交最终截止为 **2026-12-27 15:00**（逾期不开放补交通道），提交路径为官网个人中心「我的竞赛 → 参赛流程」（切勿仅保存未提交），附件须为 `≤300MB` ZIP 且命名 `第九届传智杯-AI小程序赛道-岭南小栈.zip`，a–g 七项规范与六维创新评分要求同省赛，本赛道入选国赛专项奖金（统一评奖前三名各 1000 元）；官网个人中心上传页因需登录未访问。
2. **源码冻结与国赛交付包生成（固定提交 `326415db7a6b9488830f9e075a09e3672c93c94c`）**：已按负责人确认在本地分支 `feat/plancraft-national-upgrade` 提交 12-24 的 8 项纯客户端能力（64 文件、32 个原生页面、4 个独立云函数、`cloudfunctions/**` 零变更、**1873/1873 自动化测试通过**），并由 `scripts/build-national-2026-package.py` 生成完整 01–08 八项国赛提交包至 `submission-output/national-20261225/第九届传智杯-AI小程序赛道-岭南小栈.zip`：
   - 外包体积 **25,698,289 字节（约 24.51 MB，< 300 MB）**，SHA-256 为 `d5f1be07d0c22fac27840d406148118f527c6f4101fed7ac677b025ec1c9674c`；
   - 三份正式国赛图文 PDF（`01_岭南小栈作品介绍.pdf` 6 页、`02_岭南小栈技术报告.pdf` 8 页、`08_岭南小栈作品说明书.pdf` 10 页，共 24 页），覆盖官网 a–g 七项、六维创新、矢量系统架构与 AI 安全流水线图、三段真实关键代码片段及 2026-11 至 12 月真实云端实测数据，全部 24 页已逐页渲染目检无越界重叠；
   - `03_岭南小栈演示视频.mp4`（2026-12-26 按负责人要求重录为全程连续实操录屏，取消 PPT 侧栏与静态图轮播：`600×1298` 竖屏 30fps H.264+AAC，259.77 秒 / 约 18.42 MB，-16 LUFS 统一响度，微信开发者工具 32 页十章连续实操录制，配底部描边字幕与左上角轻量章标）；
   - `04_岭南小栈完整源码.zip`（436 项清单文件，含 `SOURCE-MANIFEST.json`），已在全新空目录独立解压并完成 `npm ci --ignore-scripts` → `npm run typecheck` → `npm run build`（产出 32 页 `dist/`，退出码 0）；同时如实记录 12-25 实时 `npm audit` 在 `wx-server-sdk` 传递依赖 `axios` 上新增 1 条中危通告（0 高危/0 严重，12-23 部署当日为 0 漏洞）；
   - `05_运行与提交说明.md`、`06_评审意见落实说明.md` 与 `07_文件校验.json`（`submitted: false`）双层 CRC 与逐文件 SHA-256 全部核验通过。
3. **未代办与保留边界**：本轮仅在本地生成交付包，未推送远端、未登录官网、未代交学校或取得提交回执；微信开发者工具模拟器视频/截图边界、部门 14 题人工签字、双端真机与 3–5 名学生体验版试用表均如实标注，未伪造任何数据。

## 2026年12月25日 课表 v2 体验融合分支（`feat/timetable-v2-fusion`）完成设计定稿、实现与双轴审查修复

基于 `origin/main` 新开分支 `feat/timetable-v2-fusion`，完成 [课表 v2 体验融合 01–05 屏设计定稿](design/timetable-v2-fusion-2026-12/README.md) 与全链路实现（严守不出现参考项目名称/标识、不照搬代码、不编造作息时刻、零付费 AI 调用）：

- **客户端体验升级**：课表日视图升级为含课程色条、正在上课高亮、午休/课间空档、分钟级「隐藏已下课」与左右滑动翻页的时间轴；周课表接入纯本机背景图（网格底层透出、0–100% 浓度、写失败回滚且换图删旧图）、堆叠卡角标留白与长按快捷删课；现有海报页 `pages/poster` 统一收口新增「今日课表」固定浅色竖版导出（支持多段课程展开与条件隐藏日语分班课）；课程管理页新增纯前端零依赖 OpenXML `.xlsx` 导出分享（不引入 SheetJS、零主包体积膨胀，直连云函数解析器通过无损回环单测）。
- **多学期与双轴审查修复**：`cloudfunctions/timetable` 与客户端设置/管理页向后兼容扩展多学期列表、批次头按学期隔离与级联删除；经 Standards + Spec 双轴审查并修复跨学期暂存批次清理串删、默认学期查询泄漏、`.week-grid` 遮挡背景图、删剩单学期保存回滚、空学期缺少切换器、`loadSettings` 失败误覆写及深色模式令牌与 AA 对比度问题，已补入端到端回归单测。
- **验证边界**：本地 `npm run typecheck`、`npm run build`、`npm test`、`npm run check:national:static`、`npm run check:defense-g0`、`npm run docs:check` 与 `git diff --check` 全部通过；`cloudfunctions/timetable` 云函数尚未部署至云端环境，微信真机交互与双端实拍待后续验收。

## 2026年12月24日 国赛全量规划与数据自主增强落地（纯客户端分支 `feat/plancraft-national-upgrade`，已并入主线待推送）

基于已合入 `main` 的 `785074f` 切出分支 `feat/plancraft-national-upgrade`，先完成 [四屏设计图](design/plancraft-national-2026-12/README.md) 的 320px 与 390px 双宽渲染校验（4/4 零横向溢出），随后全量交付 8 项纯客户端高价值能力（**`cloudfunctions/**` 零变更、0 付费 AI 云调用、尚未推送远端**）：

1. **学习效率看板、月度热力图与自定义习惯打卡（`pages/study/dashboard`、`services/study/dashboard.ts`、`services/study/habits.ts`）**：聚合本机专注记录、学习计划打卡、自定义习惯与跨课程作业完成数，提供日报/周报/月报切换、周期环比、连续天数、月度活动热力图、纯本机规则复盘引擎与可选 AI 深化入口；支持自建习惯与近 30 天漏签补签（禁未来与超范围补签），与 ADR-0005 的 `study-plan/v1` 独立解耦。
2. **跨课程作业总览与四象限视图（`pages/study/tasks`、`services/study/quadrants.ts`）**：横向汇总全课程随手记待办、未过期目标日与未结束考场卡，提供截止清单筛选、四象限紧急重要分拣、快速新增作业与直达专注计时。
3. **轻量课堂笔记与一键转作业待办（`pages/study/notes`、`services/study/notes.ts`）**：按课程记录短文本笔记，支持置顶、分类筛选、关键词搜索与拆分正文行一键写入对应课程随手记待办，课表详情抽屉可直达本课笔记。
4. **首页本机全文检索与快捷提案卡（`pages/home`、`services/search.ts`、`services/ai-privacy.ts`、`services/triage.ts`）**：保留 12+4 类意图分诊并同步零云调用检索本机课程缓存、课程作业、目标日、考场卡、课堂笔记、习惯、答辩复盘与双校区黄页；支持纯本机解析自然语言生成待确认目标日或作业待办提案卡。
5. **30 天软删除回收站、可读学习导出与口令认证加密备份（`pages/campus/data-hub`、`services/recycle-bin.ts`、`services/export.ts`、`services/crypto.ts`、`services/backup.ts`）**：将目标日、考场卡、课程作业、答辩复盘、课堂笔记与习惯删除纳入 30 天本机回收站，支持单条与批量恢复；支持按近 7 天/30 天/全部导出 Markdown 或纯文本学习复盘；备份白名单扩充至 12 键并新增可选 PBKDF2-HMAC-SHA256 + CTR + HMAC-SHA256 口令加密封套（完全兼容明文 v1 JSON）。
6. **本机 AI 隐私总开关与单次上下文开关（`pages/campus/ai-trust`、`pages/timetable`、`services/ai.ts`）**：在 AI 透明页提供全局 AI 能力总开关与课表/效率上下文开关，关闭总开关时前端直接拦截付费 AI 云调用（严格 0 云调用，保留透明看板只读查询）；课表助手面板新增本轮是否携带个人课表切换胶囊。
7. **本地门禁全绿与未验边界**：`npm run typecheck`、`npm run build`、`npm test`（**1873/1873 通过、0 失败、0 跳过、0 取消**，净增 10 项全量回归用例）、`npm run check:national:static`、`npm run check:defense-g0`（0 错误、4 既有警告）、`npm run docs:check` 与 `git diff --check` 全部退出码 0；`cloudfunctions/**` 差异为空。未验边界：微信开发者工具模拟器与双端真机实拍、部门 14 题人工签字、3–5 名学生实测、新版真机视频、正式 01–08 重编及学校统一上报回执仍待负责人完成（详见[待办总表](tasks/pending.md)）。

## 2026年12月23日 `ai` 云函数同步部署回读与 PR #156 主线合入准备

在集成分支 `feat/integrate-rc1-2026-12-17@d5cd28c` 上完成当日全量本地复验、`ai` 云函数离线锁定依赖部署回读及 GitHub 收口同步，未触发任何付费 AI 调用：

- **当日全量门禁复验**：`npm run typecheck`、`npm run build`、`npm test`（1863/1863 通过、0 失败、0 跳过、耗时 54.4s）、`npm run check:national:static`、`npm run check:defense-g0`（0 错误、4 条既有未引用警告）、`npm run docs:check`、`git diff --check` 及根目录与四个云函数 `npm audit --audit-level=low`（均 0 漏洞）全部通过。
- **`ai` 云函数部署与逐字节回读（`cloudbase-d2gjtbbwu3575cd7b`）**：部署前已完整备份旧包至 `artifacts/rollback-2026-12-23/ai`（22 个根文件 / 5883 文件）；按 `npm run build -> npm ci --omit=dev --ignore-scripts --prefix dist/cloudfunctions/ai -> deploy`（不加 `--remote-npm-install`）上传，0 漏洞、0 个原生 `.node` 二进制（5884 文件 / 7.0 MB / Active / 60s / Nodejs16.13）。回读至 `artifacts/verify/deploy-readback-ai-20261223`，**22/22 根文件 SHA-256 逐字节一致**（`advancement-query.js` 为 `cf4659ba0a40d8d34f5041629df014b863a1e7291977685dfff1e6828fefd42d`，消除 12-18 升学检索漂移），**106/106 锁文件生产依赖版本完全匹配**，回读审计 0 漏洞。`timetable` 与 `newsSync` 仍保留 12-18 核验的仅锁文件差异，`lost-found` 16/16 一致。
- **GitHub 同步与未验边界**：已创建合入 `main` 的 [PR #156](https://github.com/Iskuyal/lingnan-xiaozhan/pull/156) 并同步评论 [Issue #155](https://github.com/Iskuyal/lingnan-xiaozhan/issues/155)。第二轮真实 AI 评测、部门 14 题人工签字、微信体验版双端真机验收、3–5 名学生实测、新版真机视频、正式 01–08 重编及学校统一上报回执仍待完成，详见[待办总表](tasks/pending.md)。

## 2026年12月18日 RC1 候选 26902f8

[最新复核与交付证据](evidence/rc1-20261218/closeout/README.md)覆盖此前同日中间结果。候选源码已推送，CI 与本地 1863 项测试通过。28 页原生采集、三档复排、两线退修复验、八项模拟器材料和干净构建已完成。AI 部署中的升学检索模块与本地不同，三项锁文件有差异。第二轮真实调用、双端真机、学生试用与提交仍待办。

## 2026年12月18日 RC1 第二批修复

基于 23b3b79，4f6c159 修复本机写入、专注撤销、口令解析和问答来源。43a395c 增补第二轮评测与全页复排，22d5c49 增加固定提交打包。类型检查和完整仓库 1850 项测试通过。历史 1791 项及旧演练包仍对应旧版本。[收尾计划](planning/rc1-closeout-20261218.md)与[部门离线重放](evidence/rc1-20261218/department-guard-replay.md)说明证据范围。

## 2026年12月18日 RC1 独立复审与演练

[候选源码 8fbb9a7 的验证与材料记录](evidence/rc1-20261218/README.md)更新了下方同日早期结果。初审 7 项退修，修复后两条独立复审通过。全量 1791/1791、类型检查、构建、严格预检及远端 CI 通过。第二轮三项预算已登记同一次真实用量回读，业务评测未重跑。01–08 演练包核验通过，尚未合入、发布或正式提交。


## 2026年12月18日 RC1 集成分支修复与体验复验

远端已存在集成基线 `cd5767f`，12 月 17 日的“未推送”仅描述当时状态。主线检查基线为 `5b303bf`。本轮在集成分支修复备份读取异常、超限截断、回滚误报与跨周混算，落实[四张定稿图](design/rc1-recovery/README.md)，更新校园验收脚本、依赖锁及失物招领云函数 CI 覆盖。

- 以 `cd5767f..a2a1519` 为变更范围，本地类型检查、构建、1785 项测试（0 失败、0 跳过）及国赛静态预检通过。答辩 G0 有 4 个既有未引用条目警告，第二轮真实用量尚未登记。
- 本机使用内存存储注入读写失败，验证合并、覆盖和重试还原。回滚重试依赖当前页面仍在内存中，退出小程序后不保证保留。
- 微信开发者工具验证校历、体测、首页展开、跨周口令、超限拒绝与正常预览。模拟器未写入真实备份。浅深色配置有自动化断言，实际系统切换待双端验收。
- 根目录与四个云函数在独立目录干净安装及依赖审计通过。远端 CI 以对应提交的 Actions 结果为准。本轮未部署、未发布，未进行 AI 付费评测、真人签字或国赛提交。

## 2026年12月17日 双线并行特性集成、双轴审查缺陷 TDD 修复与门禁全绿（本地待推送）

基于已推送的 `origin/main@5b303bf` 切出集成评审分支 `feat/integrate-rc1-2026-12-17`，以 `--no-ff` 零冲突合入队员 A 线 `feat/campus-darkmode-backup`（`1f6c2c5`）与负责人线 `origin/feat/timetable-student-boost`（`044d686`），并针对 `044d686` 的双轴代码审查结论及跨分支缺口完成先红后绿 TDD 修复（**纯客户端、测试与文档改动，`cloudfunctions/**` 零变更，未触发付费 AI 云调用，尚未推送远端**）：

1. **队员 A 线特性集成（[深色模式与双校区/考试周设计说明](design/campus-darkmode-2026-12/README.md)）**：合入 `miniprogram/theme.json`、`miniprogram/app.json` 末尾追加 2 行深色声明（`"darkmode": true` 与 `"themeLocation": "theme.json"`，原生导航栏/底栏 `@variable` 占位切换暂缓待负责人拍板）、`styles/ui.wxss` 深色 AA 令牌与 `.u2-lite` 手动省电流畅模式、`services/backup.ts` 本机数据备份恢复与原子回滚、`data/campus-directory.ts` 10 条官网可核实广清双校区公开黄页（核查日 `2026-12-17`）、`pages/goals/exams.ts` 考试周考场速记卡与 `pages/calendar` 6 类高频考证关注清单（不编造 2027 考期）。
2. **负责人线特性集成与 10 项审查缺陷/集成缺口 TDD 修复（[课表高频刚需与轻协作设计说明](design/timetable-student-boost-2026-12/README.md)）**：
   - `services/timetable/tools.ts`：修复多人空档热力 `bestPartial` 阈值反转（3 人及以上且最大次优空闲 `< 2` 时不再误标 `0/3` 或 `1/3` 格）；`GpaSummary` 暴露 `rawGpaSum` 并在 `calculateTargetGpaPlan` 优先使用且采用 `Math.ceil`（配合 `maxAchievableGpa` 下取整），消除 `0.01` 向下舍入偏差。
   - `services/timetable/ics.ts`：补齐 `Asia/Shanghai` `VTIMEZONE` 块、UTF-8 码点安全 75 字节 RFC 5545 折行、含 `courseIndex` 与 `weekday` 的防碰撞 `UID`、跳过 `weeksRecognized === false` 课程，并按 `weekdayOf` 将非周一开学日对齐至第 1 周周一。
   - `services/timetable/notes.ts` 与 `services/timetable/index.ts`：复用 `services/dates/index.ts` 的 `compareText` 与 `isValidDate`（移除 `localeCompare` 与重复正则），补充 `wx` 存储可用性守卫；新增 `removeCourseNote` 并在 `deleteCourse` 成功后同步清理孤儿随手记。
   - `pages/timetable` 与 `ui/timetable/page.wxss`：`demoMode` 下禁止随手记写入本机存储并提示仅作预览；`onNoteAbsenceReset` 确认回调校验 `sheetCourse.id` 防切课串写；删课与退出示例课表时重置随手记状态；为 4 枚符号按钮补齐 `aria-label`，并渲染「未完成 X · 已完成 Y」计数。
   - `pages/timetable/tools`：新增 `onShow` 在从设置/导入页返回时重读课表与作息，保留已加队友、当前周次与已填试算成绩；`onPeerAliasInput` 截断上限对齐 `maxlength="8"`；部分作息缺失时按 `allDayEventCount > 0` 显示全天提示；移除用户可见文案中的字面反引号 `.ics`，禁用态按钮 `hover-class` 切为 `none`；对齐 `.tt-seg` 高度 `40px`、字号 `>= 12px`、字重 `400/600/700`、`.tt-cell-busy` 灰底 AA 对比度，非 AI 标签/次优格改用 `--warn`/`--warn-soft`/`--warn-line`。
   - `pages/home`：新增 1 分钟倒计时刷新定时器（`onShow` 启动、`onHide`/`onUnload` 清理，注入 `fixedClock` 时不启动），本地复用已加载课表与作息刷新，不重复请求云函数。
   - **跨分支集成补齐**：`services/backup.ts` 白名单扩充至 8 键（纳入 `ln_timetable_course_notes_v1`，支持按 `courseId` 与 `todo.id` 合并、覆盖、校验与回滚）并在 `pages/campus` 抽屉展示 `courseNotes`；`app.wxss` `prefers-reduced-transparency` 与 `styles/ui.wxss` `.u2-lite` 补入 `.tt-seg`；深色模式补覆写 `.tt-add-btn`（`#c41c23` / `#ffffff`）与 `.tt-gpa-hero`（`#c41c23 -> #9c141a` / `#ffffff`）保证白字对比度 `>= 4.5:1`；`pages/home`、`pages/timetable`、`pages/timetable/tools`、`pages/study` 4 页补齐根容器 `liteMode` 绑定（累计 10 页）；`tests/timetable-student-boost.test.cjs` 为 `globalThis.wx` 补齐 `try/finally` 清理；登记 `docs/design/README.md` 两项设计主题索引并更新设计稿令牌状态。
3. **验证结果与未验边界**：`npm run typecheck`、`npm run build`（确认 `dist/theme.json` 已产出）、`npm test`（**1775/1775 通过、0 失败、0 跳过、0 取消**，较 `5b303bf` 净增 26 项，本轮先红 11 项后全绿）、`npm run check:national:static`、`npm run check:defense-g0`（0 错误、4 警告）、`npm run docs:check` 与 `git diff --check` 全部退出码 0；`cloudfunctions/**` 差异为空，`miniprogram/app.json` 仅新增 2 行。未验边界：微信开发者工具模拟器与 iOS / Android 真机渲染/交互尚未实测；`app.json` 原生导航栏/底栏 `@variable` 占位切换尚未启用；4 项国赛人工收尾与 `docs/tasks/pending.md` 所列非阻塞项仍待负责人完成（详见 [待办总表](tasks/pending.md)）。

## 2026年12月17日 RC1 前双轴审查与 5 项交互/无障碍修复及单测修绿

基于 `main@dc4c455` 完成失物招领日期敏感单测修复、基线 `75c2b4c...dc4c455` 的规范与规格双轴审查，并按 TDD 修复全部 3 项交互缺陷与 2 项样式无障碍遗漏（**纯客户端与测试改动，未改动云函数、未触发付费 AI 云调用、未推送远端**）：

1. **修复日期敏感单测（`tests/lost-found-real-device-fixes.test.cjs`）**：将 `listPosts` 超过 100 条分批读取用例的硬编码 `2026-12-01 ~ 2026-12-03` 改为按当前本地日期动态计算近 7 天窗口，避免触碰已部署 `lost-found` 云函数。
2. **修复 3 项交互缺陷与 2 项样式无障碍遗漏**：首页搜索 `onTriageBlur` 改为 180ms 延后收起并在交互/隐藏/卸载时清定时器、芽点透传 `data-layer` 并新增 `{ kind: 'notice' }` 课表导航意图直达 `openNoticeEntry`、`onTriageScenario` 同步清空 `triageText`；课表 Rise 删除弹窗主体改为 `catchtap="stopDeleteDialogTap"` 阻断冒泡；专注页 `onCompleteAndCheckIn` 防止 `finished` 态重复入账并禁用 `#focus-complete`、移除与 Arrive 悬浮条重叠的原生 `wx.showToast`、`onPickPreset` 清除旧浮条；`ui/timetable/page.wxss` 的 `.edit2-wk.outside` 改为 `--text-3`（`#6e6e73`，灰底 4.66:1 达标 AA）；`app.wxss` 的 `prefers-reduced-transparency` 降级块补齐 9 处遗漏玻璃选择器。
3. **验证结果与未验边界**：`npm run typecheck`、`npm run build`、`npm test`（**1749/1749 通过、0 失败、0 跳过**，含新增 5 项与扩展 1 项先红后绿回归测试）、`npm run check:national:static`、`npm run check:defense-g0`（0 错误、4 警告）、`npm run docs:check` 与 `git diff --check` 全部通过。真机 iOS / Android 磨砂渲染与交互实拍、部门 14 题人工签字、学生体验版试用及 RC1 交付包重编提交仍待负责人完成（详见 [待办总表](tasks/pending.md)）。

## 2026年12月11日 Liquid Glass 控件层与交互动词第一批重构落地（纯客户端浅色模式）

按新安装 `bilalgursen/liquid-glass` 技能与负责人确认的六项推荐结论，产出 [Liquid Glass 控件层与交互动词重设计提案](design/liquid-glass-2026-12/README.md)（01–05 屏，320px 与 390px 双宽渲染 **5/5 零横向溢出**），完成第一批纯客户端浅色模式重构并通过微信开发者工具模拟器 7 屏实拍确认（**未改动云函数、未触发付费 AI 云调用、保持原生底栏**）：

1. **双层令牌与三档降级（`miniprogram/app.wxss`、`styles/ui.wxss` 及 8 份次级 WXSS 71 处回退值同步）**：
   - 严守「内容层素白同心实体（`20px / 16px / 8px`）+ 控件层液态玻璃（`999px / 28px`）」双层秩序，保持 WCAG 2.1 AA 对比度（正文白底 `16.83:1`、次级灰底 `4.66:1`、岭南红白字 `5.94:1`、AI 棕金 `6.16:1`）、最低 `12px` 字号与 `400 / 600 / 700` 三档字重。
   - 新增液态玻璃控件族令牌（`22px / 30px` 磨砂、镜面顶边、红染主钮与滑槽透镜）、三条液态阻尼曲线（`0.38s` / `0.25s` / `0.08s`），提供 `@media (prefers-reduced-transparency: reduce)` 纯白实体回退与 `@media (prefers-reduced-motion: reduce)` 0s 直切分支，并补齐 `button.<class>:not([size='mini'])` 高优先级覆盖与 `minmax(0, 1fr)` 栅格轨道，修复微信基础库 `style: "v2"` 默认注入 `184px` 按钮宽度导致的溢出问题。
2. **七个核心界面与六个动词交互落地**：
   - **首页（`pages/home`）**：顶栏壁纸与导入图标合并为 `40px` `GlassButtonGroup`（Share）；搜索栏升级为 `48px` `GlassSearch`（Find），静息单行、聚焦或输入后展开 4 枚单选高亮图层芽点（按 `layerKey` 唯一匹配）与实时本机分诊命中卡（0 云调用）；「此刻课表卡」改为 `20px` 同心白面配内嵌圆头 `4px` 岭南红标尺。
   - **课表页与助手浮层（`pages/timetable` 与 `ui/timetable/page.wxss`）**：顶栏周次步进与设置/导入升级为双 `40px` 玻璃工具组；视图切换升级为 `40px` `GlassTabs` 透镜分段；调课提交落地单屏唯一 `Merge` 液滴融合按钮与 `Arrive` 磨砂撤销浮条；课程详情底抽屉升级为 `28px` 磨砂浮层，详情删课接入 `Rise` 28px Apple Alert 确认弹窗（取消在左、删除课程在右）。
   - **学习页（`pages/study`）、校园页（`pages/campus`）、AI 透明页（`pages/campus/ai-trust`）与专注计时页（`pages/study/focus`、`services/goals/focus.ts`）**：学习页右上角单图标改为 `40px` 正圆玻璃钮、主次按钮统一 `48px` 同高 `12px` 间距；校园 2×2 保持素白 `16px` 同心瓦片；专注计时页落地柔光表盘舞台、`40px` 透镜预设、`48px` 双玻璃控制与新增 `Arrive` 悬浮撤销浮条（`removeFocusSession` 支持本机撤销刚写入的专注记录与关联打卡）。
3. **验证结果与未验边界**：
   - `npm run typecheck`、`npm run build`、`npm run check:national:static`、`npm run check:defense-g0`（0 错误、4 警告）、`npm run docs:check` 与 `git diff --check` 全部通过。
   - 微信开发者工具模拟器（`351×760`，0 付费云调用）完成 7 屏实拍核验（首页静息、首页搜索展开、课表周视图、课表磨砂删课弹窗、学习页、校园页、专注计时页），实拍暴露的微信 v2 `184px` 按钮宽度溢出与首页搜索双高亮已修复并重拍确认无溢出。
   - 定向 UI、样式、课表与底栏回归测试 **36/36 通过**（`tests/apple-craft-ui.test.cjs` 扩充至 5 项，新增覆盖专注撤销、首页搜索聚焦预览、课表磨砂删课弹窗与 v2 按钮宽度防回归）；全量 `npm test` **1743/1744 通过**，唯一 1 项失败为既有无关测试 `tests/lost-found-real-device-fixes.test.cjs:234` 中硬编码帖子日期 `2026-12-03` 在 `2026-12-11` 自然滑出 `recent` 七天筛选窗口（本轮未改失物招领云函数与该测试）。
   - 真机 iOS / Android 磨砂渲染性能验证与深色模式 `theme.json` 适配尚未执行。

## 2026年12月6日 apple.com 精密排印、零圆角平面与三条动效曲线升级落地（纯客户端）

按负责人定稿的 [apple.com 精密排印与动效升级提案](design/apple-typography-motion-2026-12/README.md)（01–04 屏，320px 与 390px 双宽渲染 4/4 零横向溢出），在第一轮去 AI 味重构基础上完成排印、间距、色彩、构件与动效五项精密升级（**纯客户端改动，未改动云函数、未触发付费 AI 云调用、未修改后端契约**）：

1. **全局令牌与无障碍护栏（`miniprogram/app.json`、`app.wxss`、`styles/ui.wxss` 及 20 份次级 WXSS）**：
   - 将画布与窗口底色升级为 `#f5f5f7`，中性灰阶统一为 `#ffffff` / `#fafafc` / `#e8e8ed` 与 `#1d1d1f` / `#6e6e73`（白底 `5.07:1`、灰底 `4.66:1` 达标 AA），保留岭南红 `#c41c23`；`--text-3` 继续保持 `#6e6e73` 守住 AA 门禁，新增 `--icon-muted: #86868b` 承载非关键箭头图标及深色映射，新增 `--accent-orange: #f56300` 等四色仅限 6px 状态圆点。
   - 收口为 `400 / 600 / 700` 三档字重、八档移动字阶（最低 12px）与固定 `12px` 间距韵律；内容卡片与分组平面一律改为 `0px` 零投影，按钮收口为 `980px` 实心 + 1px 描边两档胶囊（`11px 21px` 与 `8px 15px`），仅浮层抽屉保留 `3px 5px 30px rgba(0, 0, 0, 0.22)`；引入 `.32s` / `.4s` / `.02s cubic-bezier(0.4, 0, 0.6, 1)` 三条实测曲线与 `@media (prefers-reduced-motion: reduce)` 降级分支；全站 20 份次级 `.wxss` 文件 267 处 `var()` 回退值已逐一同步。
2. **核心主入口与子页升级**：
   - 同步重构首页（`pages/home`）、课表与课表共享样式（`pages/timetable` 与 `ui/timetable/page.wxss`）、学习页（`pages/study`，升级 44/48 大数与 980px 双胶囊操作组）、校园页（`pages/campus`，严格 `1fr 1fr` 12px 矩阵）、专注计时页（`pages/study/focus`，纯白 0px 平面 + 44/48 读数 + 等比双胶囊）与 AI 透明页（`pages/campus/ai-trust`）。
3. **验证与未验边界**：
   - `npm run typecheck` 通过；`npm test` **1743 项全部通过、0 失败、0 跳过**（`tests/apple-craft-ui.test.cjs` 扩充至 4 项，锁死全局令牌、12px 字号下限、400/600/700 三档字重、零卡片投影、三条动效曲线与 `prefers-reduced-motion` 分支）。
   - 微信开发者工具模拟器实拍、真机实测与深色模式 `theme.json` 适配尚未执行（本轮仅完成静态设计图与本地客户端构建校验）。

## 2026年12月6日 Apple HIG 去 AI 味视觉重构与无障碍修色落地（纯客户端）

按负责人定稿的 [Apple HIG 去 AI 味重设计提案](design/apple-craft-2026-12/README.md)（01–07 屏，320px 与 390px 双宽渲染 7/7 零横向溢出），完成浅色模式全局令牌、四个主入口、专注计时页与 AI 透明页的纯客户端重构（**未改动云函数、未触发付费 AI 云调用、未修改后端契约**）：

1. **无障碍令牌与字阶修口（`miniprogram/app.wxss`、`styles/ui.wxss`、`app.json` 及 21 份子页 WXSS）**：
   - 将 AI 核验语义色 `--ai` 由 `#a67f1c`（在浅黄底仅 3.37:1 不达标）深化为 `#7a5600`（在 `#fbf6e8` 上 6.16:1、在白面上 6.65:1），同步升级中性分组表面 `#f2f2f7` / `#ffffff`、文字层级 `#1c1c1e` / `#58585e` / `#636366`、警告 `#8c4600` 与完成 `#146b5e`；全站 21 个 `.wxss` 文件 391 处 `var()` 回退值已逐一同步。
   - 重构涉及的核心样式表全部消除低于 `11px` 的小字号，统一矢量图标体系（新增 10 枚 1.75px 线宽 SVG，替换 `v2-ask.svg` 原四芒星图标与单字方块图标）。
2. **四个主入口与核心子页去 AI 模板化改造**：
   - **首页（`pages/home`）**：取消大红渐变广告牌、金边 AI 分诊盒与六枚金胶囊墙，收敛为 44px 静默单行搜索直达栏、左侧 4px 岭南红标尺「此刻课表卡」、今日时间轴与单行近期目标。
   - **课表页（`pages/timetable` 与 `ui/timetable/page.wxss`）**：精简顶栏为周次大标题与右侧单色圆钮；将重复的问课表入口与技术术语胶囊整合为底部统一分组工具列表，移除 `✦` 星星与多余「返回今天」。
   - **学习页（`pages/study`）与专注计时页（`pages/study/focus`）**：去除营销体句号口号、双列彩边单字瓷砖与发光粗圆环；改用白面目标概览卡配细进度环、单屏唯一主红按钮、5px 精密细环表盘、分段预设器与单行统计条。
   - **校园页（`pages/campus`）与 AI 透明页（`pages/campus/ai-trust`）**：移除顶部占位红盾名片与课表工具箱无语义金框；AI 透明页取消深色渐变仪表盘与「工程护城河」等评委黑话，改为纯白月度预算进度条与分组键值列表。
3. **验证与未验边界**：
   - `npm run typecheck` 通过；`npm test` **1742 项全部通过、0 失败、0 跳过**（新增 `tests/apple-craft-ui.test.cjs` 3 项锁死 AA 对比度、11px 字号下限与去 AI 味结构断言）。
   - 微信开发者工具模拟器截图、真机实测与深色模式 `theme.json` 适配尚未执行（本轮仅完成静态设计图与本地客户端代码构建测试）。

## 2026年12月3日 国赛冲刺体验与边界全面收口及 `lost-found` 部署回读通过

紧接当日较早一次收口，完成全部 Agent 可执行的代码加固、跨页体验闭环、国赛筹备模板及新版 `lost-found` 云函数部署回读（代码提交 `23fe3d4`，**未新增付费 AI 云调用**）：

1. **设计先定稿后实现（[national-polish-2026-12](design/national-polish-2026-12/README.md)）**：产出 01–04 四屏 HTML 源图与 `390px @2x` PNG 评审件，320px 与 390px 渲染校验均为 **4/4 零横向溢出**。
2. **安全、分诊、分享与键盘/安全区收口（`lost-found` 已部署回读一致）**：
   - `cloudfunctions/lost-found`（`moderation.ts` / `types.ts` / `index.ts`）将微信 `45009` 日配额单独映射为 `quota_exhausted` 并提示稍后/次日重试；新增可选第三方 OpenAI 兼容文本审核适配器（`LOST_FOUND_SAFETY_PROVIDER=openai`，保持 Fail-Closed，未通过安全检测绝不写库），同步更新 [部署关卡说明](development/cloud/deployment.md)。
   - **云函数部署与逐字节回读（`cloudbase-d2gjtbbwu3575cd7b`）**：旧版已备份至 `artifacts/rollback-2026-12-03-polish/lost-found`；严格按 `build -> npm ci --omit=dev --ignore-scripts -> deploy`（不加 `--remote-npm-install`）上传，0 漏洞、0 原生二进制文件；`lost-found`（Active / 20s / Nodejs16.13 / 5781 文件 / 6.8 MB）回读至 `artifacts/verify/deploy-readback-lost-found-20261203-polish`，**16/16 根文件 SHA256 一致、104/104 锁文件依赖版本匹配**，已确认 `45009`、`quota_exhausted`、`createThirdPartyApi`、`LOST_FOUND_SAFETY_PROVIDER` 生效。
   - `miniprogram/services/triage.ts` 扩充至 12 类校园意图（补齐课表工具箱含 `?tab=gpa`、校历、体测、资讯，0 云调用），并将首页第 6 枚固定芯片由受控门禁失物招领换为全员可用的「约自习与绩点」（输入失物关键词仍可分诊至失物页）。
   - `miniprogram/services/share.ts` 补齐剩余 5 个核心页（课表、答辩、体测、目标日、AI 透明看板）的微信原生转发（公开页同步朋友圈分享），0 隐私泄露。
   - 修复 `pages/timetable/tools/index.wxss` 覆盖底部安全区缺陷，为首页、工具箱、答辩页、资讯页全部输入控件补齐 `cursor-spacing="24"`。
3. **本机演示课表与跨页细节升级**：
   - 新增 `miniprogram/services/timetable/demo.ts`（9 门示范课含周六选修课与学分），默认关闭绝不静默塞假课表；用户在课表空态主动点击「先用示例课表体验」后跨课表、首页、海报与工具箱联动，零云写入、可一键清除，检测到云端真实课表时自动退出清理。
   - 课表页补齐直达「约自习 / 绩点」与「课表壁纸」快捷入口；导入页明示「12 门课清晰截图识别边界，整学期建议 Excel」。
   - 海报页支持上一周/下一周切换，海报页与课表工具箱同步诚实提示当周周末课数；课表工具箱新增「带首个共同空档去专注计时」直达闭环。
   - 专注计时页承接 `topic` 参数并修复提前完成注水问题：按实际经过分钟入账（不足 1 分钟按 1 分钟计，跑满才记全额，0 秒不再虚记 45 分钟）。
   - 资讯列表页新增纯本机关键词搜索与「全部 / 校园动态 / 团委通知」栏目筛选（0 新增云请求）；校历页核实 2027 考期尚无官方公告、不编造日期，当已公布考试日期全部结束后显示「手动新建本机目标日」兜底卡。
4. **国赛筹备模板与指南（不覆盖 11-17 归档包）**：新增 [国赛 2026-12 筹备工作台](competition/national-2026-12-prep/README.md)、[本校学生体验版试用空白模板](competition/national-2026-12-prep/student-pilot-template.md) 与 [3 分 30 秒真机演示视频分镜脚本](competition/national-2026-12-prep/demo-video-storyboard.md)。

**本地验证结果（2026-12-03，全部退出码 0）**：

- `npm run typecheck` 通过；`npm test` **1739 项全部通过、0 失败、0 跳过**（新增 `tests/national-polish.test.cjs` 12 项覆盖全部收口项）。
- `npm run verify:lost-found-phase2` **37/37 项通过**；`npm run eval:lost-found -- recall` Recall@1/3/5 均为 3/3、负样本漏入 0/2；`npm ci --omit=dev --ignore-scripts --prefix dist/cloudfunctions/lost-found` 后 `verify:lost-found-phase3` **离线 23/23 通过、0 失败**（真云/真机 10 项仍按口径标 `BLOCKED`）。
- `npm run check:national:static`、`npm run check:defense-g0`（0 错误、4 警告）、`npm run docs:check`（0 错误）与 `git diff --check` 全部通过。

**未完成与待负责人处理项**：

- 负责人签字确认部门 14 题初核表（重点 f07 / f12）；
- 上传微信体验版补真机实拍与新版 3 分 30 秒演示视频，并邀请 3–5 名本校同学实测填写脱敏反馈表；
- 12-10 冻结 RC1、12-11 至 12-14 重编 01–08 八项国赛交付包并演练干净目录解压构建。

## 2026年12月3日 国赛收口修复、云函数部署回读及失物 AI 双链路真云冒烟通过

在 `main@46d1778` 基础上完成 6 项代码修复、1 项待评审设计图提案和 1 项门禁脚本跨月修复（`main@0ac915b`），随后完成 **`ai` 与 `lost-found` 云函数部署回读及真实云端只读/冒烟验证**，并修复了冒烟当场暴露的客户端拍照草稿解析兼容缺陷。

1. **云函数部署与逐字节回读（`cloudbase-d2gjtbbwu3575cd7b`）**：
   - 部署前已将旧版下载备份至 `artifacts/rollback-2026-12-03/`；严格按 `build -> npm ci --omit=dev --ignore-scripts -> deploy`（不加 `--remote-npm-install`）上传，0 漏洞、0 原生二进制文件。
   - `ai`（Active / 60s / Nodejs16.13 / 5883 文件 / 7.0 MB）：回读 `artifacts/verify/deploy-readback-ai-20261203` **22/22 根文件 SHA256 一致、106/106 锁文件依赖版本匹配**，已确认 `AI_GATE_WAIT_MS`、`AI_SAFETY_EXTRA_BODY_JSON`、`markAccountingGateFailed` 生效。
   - `lost-found`（Active / 20s / Nodejs16.13 / 5781 文件 / 6.8 MB）：回读 `artifacts/verify/deploy-readback-lost-found-20261203` **16/16 根文件 SHA256 一致、104/104 锁文件依赖版本匹配**，已确认 `fetchAllWhere`、`candidateBrief` 生效。
2. **真云只读检查与失物 AI 双链路冒烟（共 2 次付费调用，0 业务表写入，0 临时云图残留）**：
   - **只读与零云调用验证（0 费用）**：`ai.transparency` 通过（143ms、`safetyProvider=openai`、`safetyFailMode=closed`）；`lost-found.listPosts` 通过（3,533ms，实测新 `fetchAllWhere` 正常）；原生模拟器打开 `pages/advancement/index` 的 `onLoad` 实测 **0 次 AI 云调用**（`modelPhase=fallback`、`modelRetryLabel=用 AI 依据原文解释`）。
   - **失物 AI 匹配真云冒烟（`lost-found-match`，1 次调用）**：服务端 14,020ms / 端到端 16,116ms，`ok=true`、`safety.checked=true`、`parsedKind=rerank`，正例判定 `high`（3 条相符 + 1 条需人工核验，0 归属裁定）、干扰例判定 `low`（3 条冲突），模型费 `0.000265` 元。
   - **失物拍照脱敏起草真云冒烟（`lost-found-draft`，1 次调用）**：走通 `prepareDraftPhoto -> uploadFile -> ai.vision -> discardDraftPhoto` 完整链路（`deleted=1` 无残留），服务端 19,903ms / 端到端 21,691ms，`ok=true`、`safety.checked=true`，成功在公开描述中隐去姓名学号并给出脱敏提醒与私密特征建议，模型费 `0.000277` 元（原始证据落盘 `artifacts/verify/live-cloud-draft-smoke-20261203.json`）。
   - **冒烟暴露并即时修复的客户端缺陷**：真实视觉模型将 `sensitiveHints` 与 `privateTraits` 返回为分号分隔字符串而非数组，原 `miniprogram/services/lost-found/ai.ts` 会将其静默清空；已在 `DRAFT_SYSTEM_PROMPT` 明示 JSON 字符串数组结构并为 `strings()` 补充字符串拆分兼容与回归单测（纯客户端改动，不影响已部署云函数）。
   - **费用与配额结算（2026-12）**：月累计 **172** 次调用、**0.043649 元**（上限 50 元，占比 0.087%）；`2026-12-03` 个人日限额已用 **2/60**（余 58）。
3. **本轮代码收口明细（`0ac915b` 及客户端补丁）**：
   - **微信原生分享补齐与部门详情可信条修补**：新增 `miniprogram/services/share.ts` 并在 11 个主要页面接入 `onShareAppMessage`（公开内容页同步接入 `onShareTimeline`）；失物详情分享仅含公开标题与区域、不暴露私密核验特征，受控未开放时回退校园入口。同步补全 `miniprogram/pages/departments/detail/index.ts` 遗漏的 `withTrust` / `toggleTrust` 绑定。
   - **失物招领真机缺陷修复与 100 条分批读取**：`miniprogram/services/lost-found/trace.ts` 补入真实课表岭南楼宇；`miniprogram/pages/lost-found/publish/index.ts` 修复 `?type=lost` 深链自动加载课表轨迹、大照片 1MB 预压缩并更正旧文案；`cloudfunctions/lost-found/posts.ts` 与 `matches.ts` 改用 `fetchAllWhere` 分批读取并附带公开摘要 `candidateBrief`。
   - **升学问答进页 0 次云调用与 AI 云函数加固**：升学 `onLoad` 改为本地官方原文示例；`cloudfunctions/ai` 记账闸门支持在途短等 `AI_GATE_WAIT_MS`（默认 8000ms），新增 `AI_SAFETY_EXTRA_BODY_JSON` 并同步[AI 云函数说明](development/cloud/ai.md)。
   - **AI 可信看板、学习计划本机打卡、两批体验升级与门禁脚本修复**：`miniprogram/pages/campus/ai-trust/index.ts` 补齐全部 8 项 AI 能力清单；已定稿并落地[学习计划本机打卡](design/study-plan-checkin-2026-12/README.md)（同步[ADR-0005](adr/0005-ai-study-constraints.md) 2026-12-03 增补）；经负责人定稿[三屏体验升级设计图](design/experience-upgrade-2026-12/README.md)，新增本机「问岭南」AI 场景分诊器（`miniprogram/services/triage.ts`，0 云调用）、沉浸式学习专注计时页（`pages/study/focus/index`，绑定学习计划一键打卡）及原生 Canvas 2D 课表壁纸与备考成就海报页（`pages/poster/index`，3 套品牌配色与相册保存），同步升级首页与学习聚合页打卡/专注联动；经负责人定稿[第二批校园工具箱设计图](design/campus-toolbox-2026-12/README.md)，补齐校园页 2×2 四格入口、校历已公布未过期事项一键设为本机目标日、课表工具箱子页（`pages/timetable/tools/index`，30 位不含课名教室的共同空档位掩码口令与纯本机 5.0 制学分绩点试算）、体测 7 项可视化短板条与精确下一档差距（严格不保存成绩，支持仅传名称新建「体测冲刺」目标日）及答辩页本机复盘历史本与纯本机三维度自建提纲演练（纯客户端改动，不触碰 G0 冻结素材白名单，无需重部署云函数）；修复 `scripts/verify-lost-found-phase3.cjs` 固定日期跨月失效问题。

**验证结果（2026-12-03，全部退出码 0）**：
- `npm run typecheck` 通过；`npm test` **1727 项全部通过、0 失败、0 跳过**（含本轮新增 33 项单测）。
- `npm run verify:lost-found-phase2` **37/37 项通过**；`npm run eval:lost-found -- recall` Recall@1/3/5 均为 3/3、负样本漏入 0/2；`verify:lost-found-phase3` **离线 23/23 通过、0 失败**（真云/真机 10 项仍按口径标 `BLOCKED`）。
- `npm run check:national:static`、`npm run check:defense-g0`（0 错误、4 警告）与 `npm run docs:check` 均通过。

**未完成与需负责人确认项**：
- 负责人签字确认部门 14 题初核表（重点 f07/f12）；
- 上传微信体验版补真机实拍与新版演示视频，邀请 3–5 名本校同学实测留档；
- 12-11 至 12-14 基于唯一 RC1 提交重编国赛八项交付包并演练干净解压构建。

## 2026年12月2日 主分支合并、审核防误拒修复部署回读及低清图/守门题补测完成

主分支与功能分支已统一至 `main@a42951d` 并推送远端；本轮再补两项修复并完成云端部署回读与补测验证，详见[12-02 合并后云端部署与补测记录](evidence/national-2026-12/post-merge-verification-20261202.md)：

1. **审核防误拒回归发现与修复**：合并后首轮测试 3 张低清课表图时，`vision` 系统提示词被第三方审核误判为「提示注入」导致 3/3 `content_rejected`。已在 `cloudfunctions/ai/safety.ts` 明示不得仅因应用自身系统提示词或 JSON 格式说明拒审（保留数据隔离与违法拦截），重部署 `ai` 云函数（`5883` 文件、`7.0 MB`），下载回读 `artifacts/verify/deploy-readback-ai-20261202` **22/22 根文件 SHA256 逐字节一致**，复跑 0 误拒。
2. **vision 3 张低清图实测**：0.55× 降采样 3 图中 2 张成功（`01-grid@lowres.png` 12/12、`03-card@lowres.png` 12/12）、`02-compact@lowres.png` 在 59.9 秒输出审核处触发 60 秒硬顶超时；2 张成功样本字段正确 **135/168（80.36%，0 编造，未达 90% 硬线，如实记录）**，P50 36.8s / P95 42.0s，费用 0.008153 元；与原图 100.00%（252/252）形成对照，验证人工校对环节的必要性。
3. **升学守门题核验（0 次云调用）**：第一轮 `g01–g04` **4/4 全部本地通过**（`canAskModel=false`）；第二轮 `g01–g04` **3/4 本地拦截通过**，`g03`（考核大纲下载）交由云端「无法核实」规则兜底。
4. **部门 f14、课表 t01 与 t09 边界**：`miniprogram/pages/departments/qa.ts` 补入 `上述` 排除词后，真云重跑 f14 **`replaced=false`** 原样准确上屏（10.4s / 0.000305 元）；课表助手 t01 冒烟 1/1 机判通过（9.2s / 0.000340 元）；已书面记录 t09 单条课程记录不支持分周次改地点的能力边界。
5. **费用与配额（2026-12）**：月累计 **156** 次、**0.040975 元**（上限 50 元）；`2026-12-02` 个人日限额已用 **8/60**（余 52）。
6. **升学时延口径定案（2026-12-02 负责人确认）**：取消升学问答 ≤8 秒内部硬线（非赛事硬门槛）；历史 0/9 未达标记录如实保留、不动冻结题集，国赛材料改为如实披露 Fail-Closed 双向审核下的实测耗时及本地原文先行/取消/降级体验权衡，该项不再阻塞 12-05 Go/No-Go。
7. **阶段 3 核心闭环与多端布局回归完成（2026-12-02）**：详见[阶段 3 回归报告](evidence/national-2026-12/stage3-regression-20261202.md)。四个生产云函数回读核验 0 代码漂移（`ai` 22/22、`timetable` 8/8、`lost-found` 16/16、`newsSync` 7/8 仅锁文件差异）；真云限定周次变更/撤销回归通过（原课表 51 门课逐条未变）；原生模拟器课表助手确认写入/取消不变/不可用降级 4/4 通过（0 付费 AI 调用）；12 个核心页面在 320px 与 390px 下均 **12/12 零横向溢出**；已修复失物招领 5 页与学习计划页底部安全区缺口及 3 个表单/弹层页面的 `cursor-spacing` 键盘间距；已整理部门 14 题三轴逐题初核表（14/14 支持、0/14 未支持，待负责人签字确认）。

**后续核心待办**：负责人签字确认部门 14 题初核表（重点 f07/f12）；上传微信体验版、补真机实拍与新版演示视频，视条件邀请 3–5 名本校同学实测留档；12-11 至 12-14 基于唯一 RC1 提交重做国赛八项材料包并演练干净解压构建。

## 2026年12月1日 部门 14 题与课表助手 12 题产品同源重跑及安全隔离修复复验完成

2026-12-01 日限额刷新后完成产品同源重跑，针对暴露的第三方审核提示词劫持与部门 3 项细节实施修复（`a787f15`，已推送分支 `feat/national-ai-batch2-rerun`），重新部署 `ai` 云函数（22/22 根文件 SHA256 回读一致）并完成云端复验。详见
[12-01 重跑与复验记录](evidence/national-2026-12/first-eval-rerun-20261201.md)。

| 场景 | 结果 | 判定 |
| --- | --- | --- |
| vision 3 张原图（11-29） | 3/3 成功，12 门课样本字段准确率 **100.00%**（低清 3 张未跑） | ✅ 达标（≥90%） |
| 部门问答 14 题（12-01 重跑 + 抽检） | **14/14 成功**，上屏未支持事实 **0/14**；部署修复后抽检 **f04、f11 已恢复完整上屏**，f14 原始回答已准确引用 2026-03-10 志愿活动报道（注：守卫对「上述校区」有一次保守替换，无编造） | ✅ `unsupportedDisplay=0` 满足 |
| 升学问答 10 事实（11-30） | **9/10 事实准确**（f09 已定案保持现状；守门 4 题未跑）；端到端 ≤8 秒 **0/9** | ⚠️ 事实达标（90% ≥ 80%），8 秒时延硬线未达标 |
| 课表助手 12 题（12-01 修复后复验） | **12/12 成功，机判 12/12 全通过**，**0 审核劫持 / 0 空正文 / 0 超时**；服务端 P50 13.7s / P95 27.1s，端到端 P50 15.6s / P95 28.9s | ✅ 云端 JSON 协议闭环通过（端上确认写入/撤销 UI 仍待模拟器/真机手测） |

**费用（2026-12 新月）**：累计 120 次账面调用、115,143 token、**0.028799 元**（上限 50 元，复验轮 0 失败）；2026-12-01 个人日限额 60 用 41、余 19；`AI_SAFETY_PROVIDER=openai`，未消耗微信 `msgSecCheck` 配额。

**失物招领真云 R4 与 01–04 屏走查补齐（12-01）**：新增 `scripts/verify-lost-found-cloud-closeout.cjs` 并实测通过——8 个 `lost_found_*` 集合在真实云端客户端直读/直写 **8/8 全部返回 `-502003 DATABASE_PERMISSION_DENIED`**（0 缺集合、0 越权洞）；04 屏校园 AI 可信与成本看板真实云端只读验证通过（`¥0.03 / ¥50.00`、`120` 次、`Fail-Closed`）；01–04 屏原生模拟器截图与 320px 窄屏溢出校验 **4/4 零横向溢出**，详见[失物招领收口核对记录](evidence/national-2026-12/lost-found-closeout-20261201.md)。

**仍受限未验**：多微信号真机并发交接与 11-28 布局修复后的真机复测；课表助手 UI 弹窗确认写入与撤销交互；升学守门 4 题（g01–g04）与 vision 3 张低清图；分支 `feat/national-ai-batch2-rerun` 与远端 `origin/main`（5 个分叉提交）待通过 PR 合并。

## 2026年11月30日 补跑首评及代码审查修正：升学事实 9/10（8 秒硬线未过），部门与课表执行器已修待重跑

日限额恢复后补跑升学剩余题与课表助手，随后完成全量代码与产物审查并修正执行器与文档口径。详见
[首评补充与审查修正记录](evidence/national-2026-12/first-eval-supplement-20261130.md)。

| 场景 | 结果 | 判定 |
| --- | --- | --- |
| vision 3 张原图 | 3/3 成功，12 门课样本字段准确率 **100.00%**（低清 3 张未跑） | ✅ 达标（≥90%） |
| 部门问答 14 题 | **11-29 原批次作废**：执行器漏传产品 `system` 与守卫，8 题编造含「山东大学」 | ❌ 原批次作废，执行器已修待重跑 |
| 升学问答 10 事实 | **9/10 事实准确**（f01–f08、f10 已逐题核对；守门 4 题未跑）；端到端 ≤8 秒 **0/9** | ⚠️ 事实达标（90% ≥ 80%），**8 秒硬线未达标** |
| 课表助手 12 题 | **11-30 原批次非产品闭环**：执行器手写自然语言提示词，未走 JSON 协议与确认写入 | ❌ 原批次非闭环，执行器已修待重跑 |

**审查修正的四项核心问题**（不改冻结题集、未发起新云调用）：

1. **部门执行器补齐产品路径**：`scripts/eval-national-questions.cjs` 改为复用 `qa.qaChatEvent`（注入随包组织语料与防编造纪律）并在返回后跑 `qa.guardTurn`。
2. **课表助手执行器对齐 JSON 协议**：改为复用 `ta.buildSystemPrompt` 与 `ta.parseAssistantReply` / `ta.summarizeChange` 按题型校验 JSON 协议（含产品不支持删除、t07 走 `out_of_scope` 的契约）。
3. **升学配置与机判对齐**：`maxTokens` 从临时 2048 调回生产 `ADVANCEMENT_MAX_TOKENS`（`1200`，实测 f05/f07 实际输出 596/541 均在 1200 内）；修正 `machineVerdict` 不再把模型拒答算作事实题通过。
4. **文档与快照口径修正**：如实记录升学端到端 wallMs 12.0s–24.1s（**≤8 秒 0/9 未达标**）；`f09` 的守门源码路径更正为 `miniprogram/services/advancement/index.ts`；恢复未重跑的 `usage-before-vision.json` 与 `usage-before-department.json` 为 11-29 基线并修正 `probedAt` 时间。

**f09 已定案**：保持现状，保留 `miniprogram/services/advancement/index.ts` 对「分数线」的 `OUT_OF_SCOPE` 越界保护，升学事实以 **9/10（90%）** 归档，不改代码、不重部署云函数。

**费用**：当月累计 **0.093503 元**（上限 50，358 次调用）；11-30 实际新增约 52 次调用 / 0.009030 元；
11-30 日限额快照 60 用 19、余 41。`AI_SAFETY_PROVIDER=openai`，未消耗微信 `msgSecCheck` 配额。

**仍受限未验**：多微信号真机并发交接；部门 14 题与课表助手 12 题待刷新当日用量快照后用新执行器重跑并人工复核；升学守门 4 题 g01–g04 未跑。

## 2026年11月29日 批次2真实首评执行：vision 100% 达标，问答部分完成（日限额止损）

安全通道修复后完成真实首评。**课表截图识别 3/3 成功、字段准确率 100.00%（252/252），达标**；
部门问答 14/14 全通；升学问答因**个人日限额 60 次用尽**在 7/10 处止损；课表助手未执行。
详见[首评结果](evidence/national-2026-12/first-eval-results-20261129.md)。

**修掉的 5 个前置故障**（每个都是实测确认后才进下一步）：

1. 内容安全 `403 upstream_refused` → 根因是密钥**无 `deepseek-v4-flash-fast` 模型权限**（假密钥返 401、
   直连服务商 200），改审核模型解决；
2. 模型名 `deepseek-v4.1-flash` 返 400 → 控制台保存时前缀被截断，需完整 `deepseek/deepseek-v4.1-flash`；
3. 输出检测 `1000ms` 超时 → `AI_SAFETY_TIMEOUT_MS` 被配成下限值；
4. **记账闸门卡死**（首评被 60 秒硬顶切断留下）→ **新增 `releaseGate` 维护者动作**：先核对明细与汇总
   差额，差额 >0 拒绝清理，实测差额 0 后放行。这是本轮唯一的云函数功能新增；
5. 整表识别必然超时 → 纯模型跑 72 门课实测 **88.3 秒且 8192 token 截断**，而 `AI_MAX_TOKENS` 硬钳
   8192、云函数上限 60 秒不可调高。**样本规模降到 12 门课**——这是能力边界，不是放宽判据。

**vision 首评（达标）**

| 图 | 版式 | 识别/真值 | 准确率 | 耗时 |
| --- | --- | --- | --- | --- |
| `01-grid.png` | 表格网格 900px | 12/12 | 100% | 27.4s |
| `02-compact.png` | 紧凑表格 500px | 12/12 | 100% | 38.8s |
| `03-card.png` | 卡片列表 390px | 12/12 | 100% | 38.2s |

七字段 36/36 全对，多识别 0、漏识别 0。**P50 38.2s / P95 38.8s**，费用 0.008030 元。

**中途发现并修掉的样本缺陷（关键）**：首轮仅 24%/16%/52%，逐图核对后确认**不是模型问题，是样本 bug**——
源表跨节大块课（`1-4`/`5-8`/`9-12`）被精确匹配漏渲染，图上不显示却计入分母，导致周六 16 门被误判成
「模型漏识别」。修正为按起始节归行且每课只画一次，加 2 项回归断言。

**问答首评**

- 部门 14/14 链路全通，P50 12.3s / P95 28.0s，费用 0.002474 元。语义三项（`supportedAnswer` /
  `missingExplained` / `unsupportedDisplay`）**执行器不自动打分**，人工复核清单见证据文档第 6 节。
- 升学 5/10 成功后在 f07 命中 `quota_exhausted`（今日 60 次用尽），f08–f10 未执行。修掉了 `scope`
  缺 `category` 的构造错误（由语料反查，跨类别不猜）。**分母不足 10，不声称达标**。
- 课表助手 12 题**未执行**（日限额耗尽）。

**费用**：当月累计 **0.084473 元**（上限 50），本轮新增约 40 次真实调用 / 0.056967 元；
个人日限额 `remaining: 0`。`AI_SAFETY_PROVIDER=openai`，未消耗微信 `msgSecCheck` 配额。

**验证（退出码全 0）**：`npm test` **1603 项全通过、0 失败 0 跳过**（新增 8 项：releaseGate 5 + 样本回归 2 + category 1）；
typecheck、phase2 37 项、`npm ci`(0 漏洞) 后 phase3 离线 23 项、`check:national:static`、`docs:check` 全通过。

**仍受限未验**：多微信号真机并发交接；课表助手 12 题与升学 f05/f08–f10 待日限额恢复后补跑；
整表 72 门课的识别在当前 token 上限下不可行。

## 2026年11月28日 批次2真实云闭环：部署完成并回读一致，首评被内容安全通道 403 阻断

负责人授权后执行真实云闭环。**部署全部完成并通过回读判据**；真实 AI 首评在**内容安全通道**被阻断，
按止损规则停止。详细现场见[真实云执行记录](evidence/national-2026-12/cloud-real-run-20261128.md)。

**已完成**

1. **回读与备份**：`ai`/`timetable`/`lost-found` 均 Active（60/20/20 秒，Nodejs16.13）；旧包完整下载留档
   `artifacts/rollback-2026-11-28/`。回读确认**旧线上确实没有批次 1 改动**（无 `moderation.js`/`drafts.js`，
   `lost-found` 的 `openapi` 为空数组）。
2. **部署 `ai` + `lost-found`**：严格 `build → npm ci --ignore-scripts --prefix dist/... → deploy`（不加
   `--remote-npm-install`，装完不再 build）。回读判据全过：根文件**逐字节 22/22、16/16 一致**；
   锁文件与实际安装**106/106、104/104 零版本差**；批次 1 特征在回读包里逐项确认（`transparency`、
   `moderation.js`、`drafts.js`、`security.msgSecCheck` 声明）。
3. **真实用量回填**：小程序端读回当月 94 次调用 / 0.027506 元 / 日余量 60，四份 `usage-before-*.json`
   置 `READY`；`npm run check:national` **严格预检通过（exit 0）**。
4. **`transparency` 新动作线上实测可用**，且只返回白名单字段（无 `userKey`、无明细、无个人限额）。

**阻断（非预期审核故障，按止损停止）**

`transparency` 暴露了关键事实：线上 `safetyProvider` 是 **`openai`（第三方审核）**，不是文档默认的 `wechat`。
`vision` 首评返回：

```text
内容安全检测不可用：HTTP 403（鉴权失败…）：{"error":{"type":"permission_error","code":"upstream_refused"}}
… （AI_SAFETY_FAIL_MODE=closed，拒绝调用）
```

另发一条最小 `chat` 得到**同一个 403**，确认是**全局阻断**而非 vision 特有问题 ⇒ 部门/升学/课表助手
必然同样失败，继续跑只会重复消耗失败计数。按止损规则：**不重试、不改线上配置、不删失败样本**。

**费用**：`calls` 94→98、`failures` 0→4，`costYuan` **0.027506 元未变**——失败发生在进模型之前，
**本轮真实付费模型调用 0 次**，无未知费用。

**流程修复（我的执行器缺陷，已修并加断言）**：首跑在第 1 张就失败，原因不在云上——
① `bands` 没进 `evaluate` 的 payload，automator 序列化后取不到闭包变量抛 ReferenceError，整条链无写回；
② 记录行只取 `result.detail`，客户端管线失败时现场被丢干净。已改为 `bands` 走 payload、管线加 `started`
标记、上传/识别错误分开收口、记录新增 `pipelineStage`/`pipelineError`，并加 4 项断言锁死。

**未完成**：三套题集首评（0 题执行）、01–04 屏 AI 界面单账号走查、320px 截图、`lost_found_*` 8 集合
安全规则核对（CLI 无读规则命令，需控制台或客户端直读实测）。多微信号真机继续为受限未验。

**解除阻断需要负责人决定**：修第三方审核密钥（先在本地 `npm run probe:safety-key` 验证再改线上），
或 `AI_SAFETY_PROVIDER` 切回 `wechat`（要求小程序端触发，本轮已具备该通道）。`AI_SAFETY_FAIL_MODE=open`
不建议——文档写明生产不得使用。

## 2026年11月28日 国赛AI升级批次2（Track C+D）离线就绪，真实调用被 CLI 令牌缺失阻断

按[国赛 AI 升级实施计划](planning/national-ai-upgrade-plan-2026-11-28.md)推进**批次 2（Track C + Track D）**。本轮完成全部**不依赖云环境**的工作并留下可复跑证据；**未发起任何真实付费 AI 调用、未部署云函数、未写云数据库、未推送远端**，`.xls` 原表与任何令牌均未进仓库。

**先说阻断（这是本轮结论的边界，不是疏漏）**

本机**不存在** `WECHAT_DEVTOOLS_CLI_TOKEN`。`D:\微信web开发者工具\cli.bat` 存在且可执行、IDE 已在 12904 端口运行，但 CLI 直接拒绝建连：

```text
× initialize error: CLI access token validation is enabled.
  Provide the token with --token <token> or the WECHAT_DEVTOOLS_CLI_TOKEN environment variable.
```

因此**云端回读 / 部署 / 小程序端自动化**三条路同时不可用；内容安全是 `AI_SAFETY_PROVIDER=wechat`（云调用），控制台、CLI、HTTP 触发只会拿到 `-501001`，**没有等价替代通道**。按阶段 2 止损规则，四份用量快照如实保留 `result: null` 与 `status: BLOCKED_NO_CREDENTIAL`，**没有任何猜测的用量、费用或准确率数字**。

**Track C2 · `.xls` 脱敏渲染多模态评测**

1. **脱敏渲染脚本**（`scripts/render-national-vision-samples.cjs`）：解析 72 条课程（6 个节次行 × 7 个星期列，逐行正则全部命中、0 行解析失败），生成 **3 种版式 × 原图/低清 = 6 张 PNG** 到 `artifacts/national-vision-samples/`（`artifacts/` 已 gitignore，**不入库**），并为每张产出 **72 条 × 7 字段**的逐字段真值 `truth.json`（字段名与 `vision` 提示词同名）。
2. **脱敏处置**：29 位真名教师 → `师A`…`师AC`；楼宇+房号 → `教学楼NN-MMM`；学院/专业/班级/人数/校区**不渲染**。**核验方式**：对产物全文扫描 40 个真实标识串，命中 **0**。**课程名刻意保留原值**——计划列出的脱敏对象是学院/专业/班级/姓名/教师，课程名属通用目录且不指向个人；换名会连带抹掉全角括号、长课程名这些真实识别难点，让准确率虚高。
3. **体积上限**：初版 `03-card.png` 实测 1,022,758 字节，已贴到 `AI_MAX_IMAGE_BYTES`（1 MB）的 97.5%，上传阶段必被拒。脚本改为**超限自动降 DPR 重出**（2.0→1.6→1.3→1.0），降像素密度不裁内容，现在 619,798 字节。
4. **判分口径冻结**（`scripts/lib/national-vision-score.cjs`，14 项断言锁定）：7 字段；分母 = 真值课程数 × 7；真值有而识别没有的课**全字段记错**；多识别的课**不进分母**但标 `fabricated`；周次按**集合**比较；地点只比楼宇+房号；识别不出不猜、不给部分分。
5. **首评执行器**（`scripts/eval-national-vision.cjs`，11 项断言）：走产品同一条小程序端路径（`preparePhotoUpload` → `uploadFile` → `ai`(`bands: 'auto'`) → `discardUpload`）；调用前三道闸（图 ≤1MB、用量快照当日有真实 result 且余量够、令牌存在）任一不过即 `exit 3` **不发请求**；命中 `quota_exhausted`（含 45009）/`-501001`/非预期 401-403/未知费用即停后续付费请求。
6. **真实实测：未执行**。字段准确率硬线 ≥90% **无结论**——无实测即无准确率，不填 0 也不填通过。详细阻断现场与执行步骤见[vision 首评记录](evidence/national-2026-12/vision-first-eval.md)。

**Track C3 · 三套冻结题集首评**

1. **执行器就绪**（`scripts/eval-national-questions.cjs`，15 项断言），**题集一个字未改**。不复用既有 `eval-department-cloud.cjs` 的原因：它要求「来源快照必须与题库同目录」（国赛题集的 `sourceSnapshotFile` 指到兄弟目录），且只接受固定 kind 集合（国赛用 `missing`/`unsupported`/`event_date_unknown`）——硬改会动到历史评测记录。
2. **升学事件只带 `passageIds`**：段落正文由服务端从自己的语料取，客户端无法伪造原文（有断言锁死 `expectedAnswer` 不出现在事件里）。
3. **不自动打分**：语义三项（supportedAnswer / missingExplained / unsupportedDisplay）与课表改动题正确性恒为 `null`，留人工复核——把「没复核」写成「答对」是最容易发生的失真。
4. **严格预检补强**：`check:national` 原来只查 `usageSnapshot` 是否仍是占位文本，会放过「写了路径但没跑 usage」；本轮补为**必须存在、可解析、且 `result.ok === true`**，并新增 2 项断言。当前实测精确报出 3 条「尚无真实用量」+ 1 条凭证缺失。

**Track D · 部署与回归**

- **8 个集合核对**：源码实际引用的 `lost_found_*` 集合与手册清单**逐项一致**（8/8，无遗漏、无多余）。
- **部署流程已写明未执行**（依赖令牌）：`build` → `npm ci --ignore-scripts --prefix dist/cloudfunctions/<name>`（不加 `--remote-npm-install`，之后不再 build）→ `deploy` → `download` 回读哈希与锁文件。
- **320px 回归**：静态扫描确认唯一超过 320px 的固定宽度是 `.week-grid { width: 518px }`，它位于 `<scroll-view scroll-x>` 内（`grid-scroll`，设计即横向滚动），**不构成溢出缺陷**；其余 350px 命中全是 `@media (max-width: 350px)` 阈值。真机/模拟器像素级回归同样依赖令牌，**未执行**。

**验证（全部退出码 0）**

- `npm run typecheck` 通过；`npm test` **1591 项全通过、0 失败 0 跳过**（本轮新增 48 项：vision 判分 14 / 样本脱敏 8 / vision 执行器 11 / 题集执行器 15 / 预检补强 2，其中预检原有 7 项 → 9 项）；
- `npm run verify:lost-found-phase2` **37 项**；
- `npm ci --ignore-scripts --prefix dist/cloudfunctions/lost-found`（0 漏洞）后 `npm run verify:lost-found-phase3` **离线通过 23 项 / 失败 0 / 待真云真机 10 项**；
- `npm run check:national:static` 通过；`npm run check:national` **按设计不通过**并精确报阻（3 条用量 + 1 条凭证）；
- `npm run docs:check` 261 篇 / 1762 引用 / 0 错误。

**仍是离线证据（不因本轮而改变）**：云函数未部署、未回读线上版本；真实模型效果、成本、P50/P95 与字段准确率**全部未测**（零付费调用）；双微信号真机并发交接与 320px 真机渲染仍为受限未验，不伪造真机证据。

## 2026年11月28日 国赛AI升级批次1（Track A+B）离线实现完成

按[国赛 AI 升级实施计划](planning/national-ai-upgrade-plan-2026-11-28.md)与[执行提示词](tasks/national-ai-upgrade-prompt.md)完成**批次 1（Track A + Track B）**的 TDD 编码与离线验证。本轮**未发起任何真实付费 AI 调用、未部署云函数、未写云数据库、未推送远端**；`.xls` 原表与任何令牌均未进仓库。

**Track A · 失物招领安全与 AI 找回闭环（01 / 02 屏）**

1. **A1 UGC 内容安全**：`cloudfunctions/lost-found/config.json` 声明 `permissions.openapi: ["security.msgSecCheck"]`；新增 `moderation.ts`（可注入桩，三态判定：违规 `content_rejected`、超时 `model_unavailable`、接口不可用/无票据 `internal`，**绝不把未检测当通过**；空文本放行但 `checked=false`，不冒充已检；`detail` 不回显用户原文）。接入发布/编辑/关闭原因（`posts.ts`）与认领关系/核验回答/补充/处理备注（`claims.ts`），既有联系方式正则仍然先拦（分类保持 `invalid_request`）。入口 `moderationGate()` **永远返回 gate 对象**，因此生产路径不可能落到「不做检测」分支；无 `cloud.openapi.security` 时按 `internal` 拒绝。
2. **A2 AI 拍照脱敏起草**：`ai/access.ts` 的 `assertOwnPhotoFile` 扩展为逐条匹配两条受控前缀（`timetable-imports` 与 `lost-found-drafts`），不合并成宽松正则；新增 `lost-found/drafts.ts` + `prepareDraftPhoto` / `discardDraftPhoto` 两个动作（路径由服务端按本人 openid 生成，删除只认本人前缀）；新增 `miniprogram/services/lost-found/ai.ts`（`vision` + `feature: 'lost-found-draft'`，返回类别/标题/公开描述 + 敏感提醒 + 私密核验特征建议，**无论成功失败都删临时云图**，失败一律降级不阻断手工发布）；发布页落地 01 屏 AI 卡片与一键采纳/忽略。**私密核验特征不进模型**（用 sentinel 断言事件里不出现）。
3. **A3 跨帖 AI 可解释匹配**：因云函数内部互调 `ai` 会丢票据（-501001），重排由**客户端**发起（`feature: 'lost-found-match'`），服务端新增 `persistMatchRerank` 只做鉴权/校验/落库。`matchChatEvent` 逐字段挑公开字段（`verificationTraits`、`postId` 都不进事件），候选只取前 5 条；服务端用 `explanationsLeakPrivate` 做零泄漏检查，命中即整批退回 `rules-v1`（`degraded: true`，不写 `modelVersion`）；无 `modelVersion` 不标 AI；`needsHumanVerification` 恒为真。详情页落地 02 屏双态（金色「AI 优选 / 仅用公开字段 · 不含私密特征」+ amber「规则候选 / 未经 AI 比对」），反馈动作「有帮助/不相关」可用，并显式写明「AI 只排序与解释，不裁定归属」。
4. **A4 本机课表轨迹回溯**：新增 `miniprogram/services/lost-found/trace.ts`，纯端侧读 `listCourses()` + `loadSettings()`，只产出 `locationArea` / `timeSlot` 两枚枚举 + 一句展示文案（结构上就三个键）；`第一教学楼` 这类更长楼宇名判为「识别不出」而不是折成 `一教`（避免把门牌前缀当片区）；发布页寻物态给「从昨天课表回填地点与时段（纯本机读取 · 不上传）」胶囊。源文件断言不含 `callFunction` / `wx.cloud` 等任何云调用。

**Track B · 可信 AI 透明卡片与校园成本看板（03 / 04 屏）**

1. **B1 前台可信证据条**：`services/ai.ts` 的 `AiCallResult` / `aiResultOf` 补齐 `elapsedMs`（缺失/负数/NaN 收敛为 0，页面显示「—」，不猜耗时）；新增 `services/ai-trust.ts` 统一视图逻辑，三种文案互斥：已核验态「依据 N 条来源 · 内容安全已检 · X.Xs」、未检测「未执行内容安全检测，请谨慎参考」、引用降级「未通过引用核对（已退回原文）· 安全通道：已检」。检测过但无出处同样走琥珀态。部门问答（`qa.wxml` + `qa.ts` 的 `withTrust` / `toggledTrustTurn` / `replaceConversation`）、升学问答（模型解释未过校验即带 `degradedReason: 'reference'`）、课表助手（证据条挂在助手气泡下方，失败不渲染空壳）三处落地；样式抽到 `app.wxss` 以免三处漂移。
2. **B2 校园只读成本看板**：`cloudfunctions/ai/index.ts` 新增 `action: 'transparency'`——**免管理员校验但要求 openid 有效**、**跳过个人日/分限额与记账闸门**、字段在 `transparencyOf()` 里一次性白名单（`month/calls/failures/costYuan/capYuan/warnThresholdYuan/warn/exceeded/safetyProvider/safetyFailMode`），响应里不出现 `userKey`、明细、`userDailyLimit` 或密钥；读不到时如实 `internal`，**不返回 0 元假数据**。原有 `usage` 仍只对维护者开放（回归用例锁定）。新建 `pages/campus/ai-trust/`（四件套）落地 04 屏，`app.json` 注册路由，校园页底部加轻量只读入口。

**验证（全部退出码 0）**

- `npm run typecheck` 通过；`npm test` **1541 项全通过、0 失败 0 跳过**（本轮新增 74 项：moderation 18 / draft-photo 10 / ai-draft 13 / ai-match 12 / trace 14 / ai-trust 15（含 3 项页面结构）/ transparency 12，另既有 `ui-v2-a-tabbar` 1 项按新增路由更新白名单）；
- `npm run verify:lost-found-phase2` **37 项全通过**；
- `npm run eval:lost-found -- recall` 正例 Recall@1/3/5 = 3/3、干扰排在正例之前 0 条、无候选 1/1、负样本漏入 0/2、限额触发 0 次；
- `npm ci --ignore-scripts --prefix dist/cloudfunctions/lost-found`（0 漏洞）→ `npm run verify:lost-found-phase3` **离线通过 23 项 / 失败 0 / 待真云真机 10 项**；
- `npm run check:national:static` 通过；`npm run docs:check` 0 错误；`git diff --check` 退出码 0。

**先红后绿**：六个新用例文件都是先跑出模块缺失/断言失败的红，再写最小实现转绿；过程中修正了三处**测试自身的错误前提**（`moderation` 选项形状、hash 段位数、周次上下文），不是放宽实现。

**仍是离线证据，真实环境待验（不因本轮而改变）**：云函数未部署、未回读线上版本；`transparency` 是新动作，`persistMatchRerank`、`prepareDraftPhoto` / `discardDraftPhoto` 也是新动作，`elapsedMs` / `transparency` 是新增响应字段，**部署顺序必须先后端后前端**；云调用（`msgSecCheck`）必须由小程序端触发，控制台/CLI 触发只会得到 -501001，本轮所有内容安全用例都是桩；AI 拍照起草与跨帖重排的**真实模型效果与成本未测**（本轮零付费调用）；双微信号真机并发交接仍受限未验。

## 2026年11月28日 国赛AI升级定稿与执行规划落盘

负责人已正式确认 [国赛 AI 升级 01–04 屏设计](design/national-ai-upgrade-2026-11/README.md) **定稿**，并明确三项实施前提：① 微信开发者工具安装路径已核实为 `D:\微信web开发者工具\cli.bat`，`WECHAT_DEVTOOLS_CLI_TOKEN` 由负责人临时注入环境变量使用，严禁入库或落日志；② 同意将本机 `E:\Downloads\2026-2027学年第一学期班级课表.xls` 脱敏后渲染成多形态截图用于阶段 2 `vision` 多模态评测（原表与生成图片均放 `artifacts/` 不入库）；③ 保持「无法进行多微信号真机测试」的边界。已落盘[国赛 AI 升级实施计划](planning/national-ai-upgrade-plan-2026-11-28.md)与[执行提示词](tasks/national-ai-upgrade-prompt.md)，按 Track A–D 与两批次交付推进。

## 2026年11月28日 失物招领合入主线与国赛AI升级设计

按负责人确认将 `codex-lost-found-controlled-experience`（失物招领 v2 五页重构、阶段 1–3 设计与离线门禁）合入 `main`，并正式将失物招领纳入国赛主线（同步调整[国赛冲刺执行计划](planning/national-2026-12-17-plan.md)暂停清单）。`lost-found` 云函数已由负责人部署；受限于外部条件，**无法进行多微信号真机测试**，双账号真机并发交接保持未验状态。同步启动国赛 P1 增补能力设计：在 `docs/design/national-ai-upgrade-2026-11/` 绘制 4 屏评审图（失物 AI 拍照脱敏起草与本机课表轨迹回溯、失物 AI 可解释匹配与降级、AI 回复可信证据条、校园 AI 可信与成本看板），待定稿后编码实施。阶段 2 真实 AI 首评仍待 CLI 令牌与真实课表截图（负责人提供的 `2026-2027学年第一学期班级课表.xls` 为 Excel 文件，尚需截图样本）。

## 2026年11月28日 阶段1基线核验（定时任务 08:00）

按计划「同步前置」复核：`git fetch` 因本机网络重置失败，改用 GitHub API 核对远端 `main` = `e8d758f`，与本地 HEAD 一致（`rev-list --left-right --count` = 0/0），无未推送或待拉取内容。备份可验证：`backup/local-20261127`（`d790773`）、`artifacts/local-20261127.bundle`（32,557,331 字节，`git bundle verify` 通过）、`artifacts/patches/local-20261127.patch`（78,906,421 字节，可解析 25 文件）；[执行计划](planning/national-2026-12-17-plan.md)与 Issue #155 均在。回归：**1032/1032 测试、0 失败 0 跳过**，`npm run typecheck` 通过，`npm run docs:check` 243 篇 / 1653 引用 / 0 错误。定时任务清单 30 条，国赛阶段 11-28 → 12-17 逐日覆盖齐全。本轮未新增真实 AI 调用、未部署、未提交赛事材料。完整证据见 [阶段1基线核验](evidence/national-2026-12/baseline-20261128.md)。

## 2026年11月28日 阶段2准备（AI首评题集冻结）

国赛阶段2离线准备完成：[阶段2证据目录](evidence/national-2026-12/README.md)已冻结部门问答14题、升学问答10事实+4守门、课表助手12题、截图识别评测计划（字段准确率≥90%）与三份预算文件；时延口径已冻结（升学端到端≤8秒；部门/课表本轮记录P50/P95，不设拍脑袋硬线）。真实模型调用尚未执行：本机无 WECHAT_DEVTOOLS_CLI_TOKEN 与云环境凭证，按目录前置清单待凭证与真实课表截图就绪后执行。为保证首评可执行，已补 13 条课表冻结快照 [timetable-fixture-20261128.json](evidence/national-2026-12/timetable-fixture-20261128.json)，并把 t02/t05 移到周五 9-10 空档；新增 `scripts/national-preflight.cjs` 与 7 项专项测试，`npm run check:national:static` 通过，全量 1032 项测试、类型检查、构建与文档检查通过。未修改题面刷分、未新增真实AI请求。

## 失物招领 v2 五页界面重构

根据 2026-11-28 的真机截图，已修正列表和发布页紧凑控件的宽度、我的页签与空态发布入口，以及发布类型联动。微信开发者工具在 390px 下使用离线夹具点测 6 项通过，涵盖筛选、发布类型、地点回填及我的页签和发布入口。320px 和 390px 设计对照见 [v2 设计稿第 13–15 屏](design/lost-found-v2/README.md)。修复版待真机复测。

[01–12 屏设计稿](design/lost-found-v2/README.md)已定稿。隔离分支已实装列表渐进筛选、公开和私密发布表单、详情操作分层、认领审核与交接时间轴，以及我的发布和认领页签。校园入口沿用受控显示条件并换用岭南红图标。五页完整视觉走查与真实云端受控体验仍待验证。

## 2026年11月27日 失物招领受控体验阶段3：依赖锁定、可执行离线门禁与受控体验手册（真实云/双账号/真机待验）

阶段二终版冻结为 **`94a1a5e8789ddfafc5a725cc2a6897534aff336e`**，阶段三以它为起点，
在 `codex-lost-found-controlled-experience` 隔离工作树推进，**未合入 `main`**，主工作区赛事材料未触碰。

**已完成（本机可验证的部分）**

1. **函数级依赖锁定**。`cloudfunctions/lost-found` 此前是四个云函数里唯一没有
   `package-lock.json` 的（`ai` / `timetable` / `newsSync` 都有）。本轮补齐：
   锁 **104** 个传递依赖，`wx-server-sdk` 固定 **4.0.2**；并在 `package.json` 补上与另外三函数
   **同口径**的 `overrides`（`axios` 0.34.0 / `qs` 6.16.1 / `lodash.set→set-value@4.1.0` /
   `lodash.unset` 4.18.0）。不加 `overrides` 时实测 `npm audit` 报 **6 个通告**
   （1 moderate / 5 high），加后 **0 漏洞**；`dist` 上 `npm ci --ignore-scripts` 后
   `npm audit --audit-level=low` 仍为 0，锁文件 104 条与磁盘实际安装 **104/104 一致**，
   无 `*.node` / `binding.gyp`（可安全上传 Linux 运行时）。
2. **可执行的离线门禁** `npm run verify:lost-found-phase3`（`scripts/verify-lost-found-phase3.cjs`）：
   **离线通过 23 项 · 失败 0 项 · 待真云/真机 10 项（打印为 `BLOCKED`，不计通过）**。
   覆盖：开关关闭时三角色各 18 个 action + 1 个拼错 action 全拒且 `data` 为空；
   开关打开但 C 未受邀全拒、A 受邀正常进入；`event` 内塞 `__gate`/`enabled`/`allowlist` 无法开闸；
   开关字符串 8 个非 true 取值一律按关闭；代码实际引用 **8** 个集合与手册逐项一致；
   小程序端无任何集合名字面量；五个页面深链直达均为受控拒绝态且无写入口；
   主路径 8 步（含「单方确认后申请仍 `accepted`」与「双方确认后申请 `completed` + 帖子 `resolved`
   + `resolvedClaimId` 三者一致」）；C 读申请列表被拒、B 不能自审、同编号重复确认幂等。
3. **受控体验运行与验收手册**：
   [阶段三手册](evidence/lost-found-controlled-experience-phase3/README.md)
   与[实跑结果与证据分层](evidence/lost-found-controlled-experience-phase3/README-phase3-delivery.md)。
   手册逐项写明环境变量（`LOST_FOUND_ENABLED` 默认关闭、`LOST_FOUND_ALLOWLIST` 只填 A/B、C 不在名单）、
   8 个集合的安全规则（一律 `{"read": false, "write": false}`，全部读写经云函数管理端；
   并说明为何**不采用**领域文档里「`posts` 公开只读」的写法）、建议索引（逐条对应真实查询调用点）、
   三角色走查表、`build → npm ci → 不再二次 build → 不加 --remote-npm-install`
   的部署命令与**先后端后前端**顺序、样本清理与即时回退、关闭开关后的复测。

**未完成（缺资源，未执行、未伪造）**

真实云函数部署与版本回读、8 个集合在云端的创建与安全规则、索引生效与读放大、
客户端直读/直写被拒（平台权限）、A/B 双账号真实身份主路径、C 真实身份越权、
并发确认、弱网/断网核对、样本清理残余核对、关闭开关后的真实链路复测——共 **10 项**，
逐项缺什么、谁能提供见手册第 7、8 节。**本机未安装微信开发者工具**（三个常见路径均不存在），
无 CLI、无模拟器、无登录态；也没有隔离环境 ID、CLI 令牌、A/B/C 测试账号与真机。

**已知边界（不改，只记）**：`listPosts` 与 `ruleRecall` 的候选池都是 `where({deleted:false})`
后在内存过滤分页、没有 `.limit()`，而云数据库单次 `get()` 有返回条数上限。
**受控体验的样本量必须压在 100 条以内**，否则列表与候选会静默丢数据；真实试点前需改为服务端分页。

验证：`npm run typecheck` 退出码 0；`npm run build` 退出码 0；
`npm run verify:lost-found-phase2` **37 项全通过**；`npm run verify:lost-found-phase3`
**离线 23 项通过 / 0 失败 / 10 待验**；`npm test` **1432 项全通过**；
`npm run eval:lost-found -- recall` 正例 Recall@1/3/5 = **3/3**、相似干扰排在正例之前 **0** 条、
无候选 1/1 正确、明确负样本漏入 **0/2**、样本入库触发限额 **0** 次；
`npm run docs:check` 0 错误（247 个 Markdown / 1682 个本地引用）；
`git diff --check 94a1a5e..HEAD` 退出码 0。

**建议**：离线部分已无可再推的项。不建议在缺 A/B 双账号与真机时宣称受控体验已完成——
计划第 3 阶段的进入条件原文要求「A/B 两个独立微信账号完成主路径，C 复核越权拒绝；
验证入口关闭后直接访问仍受控」，三条都需要真实身份。

## 2026年11月27日 失物招领受控体验阶段2 收口（第九轮：重放拒绝的措辞与「没有结案」这句假话）

在 `codex-lost-found-controlled-experience`（起点 `0de28ee2708af3bcba0409798c0e7230541ee53f`）
修掉第八轮复审留下的两处**非本轮引入、非阻断**问题。仍交付到阶段二复审，不进入阶段三：
**不部署云函数、不改阶段三配置、不新增页面、不新增云函数 action**。
一份既有用例文件内 **+2 项**回归，共 **18 项**。

1. **重放的确定性拒绝被渲染成「未提交 · 需修改」**（`miniprogram/pages/lost-found/claim/index.ts`）。
   补完结案这条路径没有输入框可改、也没有「重新提交」这一步，可它复用了提交核验 / 审核的
   `rejected` 面孔，用户会去找一个不存在的入口。现在单列 `stale` 一态，文案为
   「未提交 · 状态已变化」，措辞说明「不需要改内容，以页面显示为准」。
   `rejected` 保留给真有内容可改的两条路径。
2. **「这条申请没有结案」与库内状态相反**（`cloudfunctions/lost-found/claims.ts`）。
   该消息出现在 `attemptConfirm` 的幂等分支与 `finishReplay` 末尾：两处的前置条件都是
   `fresh.status === 'completed'`，即**申请已经结案**，真实情形是「帖子没记下它」
   （`settleClaimConsistency` 试过补齐但补不上）。文字已改为
   「这条申请已结案，但帖子没记下它，请刷新后重试」。

**红绿不是推测。** 先把源码改动 stash 出去、只留新用例，构建后实测
`tests 18 / pass 16 / fail 2`；恢复源码后同一文件 `tests 18 / pass 18 / fail 0`。
两项新用例在未修复的代码上确实为红。

**一处判断被实测推翻，记录在此以免后人重犯。** 复审时曾怀疑这两处出口「写了库却没表态」，
打算补 `reconciled: true`。实测（单方确认 + 帖子 `suspended`/`resolved` 且 `resolvedClaimId` 为空）
表明：走到这两条出口时本轮**一次也没写成功**——`settleClaimConsistency` 的补齐冲突、
`reconcileSettlement` 对不活跃帖子无对象可写。加 `settledByServer` 或 `reconciled`
会把一次确定没写库的拒绝说成「库已变」，比原措辞更假，因此**不加任何「已写库」标志**，
只修正措辞；`finishReplay` 中 `!singleSideConfirmed || !postStillActive` 那一支同样保持无标志
（单线程流程走不到，只在并发窗口出现，那时对账对已关闭帖子也没有可写对象）。

验证：`npm test` **1432 项全通过**（第八轮 1431，本轮 +1 条用例、另 1 条既有用例按新语义更新）；
`npm run verify:lost-found-phase2` **37 项全通过**；`npm run typecheck` 退出码 0；
`npm run docs:check` 0 错误（245 个 Markdown / 1672 个本地引用）；`git diff --check` 退出码 0。

**冻结前的一处门禁名称更正。** `scripts/verify-lost-found-phase2.cjs` 第 37 步此前标「（17 项）」，
而 `tests/lost-found-phase2-final-closeout.test.cjs` 实际跑出 `tests 18`。已更正为「（九轮·最终）…（18 项）」，
使门禁上印的数字与 `node --test` 的输出一致；步数与项数（37）不变。
`README-closeout.md` 补第 16 节记录本轮两处措辞收口，第八轮第 15 节里的「17 项」「1431」作为历史事实保留不动。

**仍是内存桩 + 页面桩，真实云与双账号真机待验。** 本轮的措辞与状态机改动只在桩上验证过；
`stale` 是页面新增的 `failure` 取值，旧版小程序包不会产生它，兼容方向安全。

**阶段二终版已冻结**，作为阶段三起点，SHA 记在阶段三证据目录 `docs/evidence/lost-found-controlled-experience-phase3/README.md`
与 `docs/evidence/lost-found-controlled-experience-phase2/README-closeout.md` 第 16.4 节。

## 2026年11月27日 失物招领受控体验阶段2 收口（第八轮·最终：真实入口的半结案恢复、重放落败收敛与取消对账的返回）

在 `codex-lost-found-controlled-experience`（起点 `e81ee624b845560fb082d6ee6e22d2a6fc429b01`）
完成阶段二收口的第八轮（最终）修复，仍交付到阶段二复审。本轮不进入阶段三：
**不部署云函数、不改阶段三配置、不新增页面、不新增云函数 action**。
设计 27 屏态 C③ 与实现的按钮差异按「在卡片上补一个只读核对的『刷新核对结果』按钮」这一支收口，
已在收口记录写清，没有留暗账。一份新用例、**17 项**回归。

起点是独立提交，因此红绿不是推测：在**真正的起点检出**（`git worktree add --detach … e81ee62`，
只把本轮新用例拷进去）上构建后实测 `tests 17 / pass 3 / fail 14`；主工作树（本提交）
同一份文件 `tests 17 / pass 17 / fail 0`。起点就绿的 3 项是**故意保留的对照**。

1. **帖主从真实入口重进时半结案恢复漏绑**（`miniprogram/pages/lost-found/claim/index.ts`）。
   「处理申请」与详情页的 `goClaim` 都只传 `postId` + `role=owner`，而
   `loadClaimsForOwner()` 既不回填 `claimId`、又取列表第一条；`restorePending()` 按
   `claimId` 过滤必然落空——**页面渲染出「补完结案」，点了不发任何请求**。
   现在选主申请按「URL 显式 `claimId` → 双方已确认的半结案 → 其余已通过/已结案」，
   无编号时按 `postId + 本侧` 认回并绑定快照；`replayConfirm` 仍只认快照，换焦点不漂移。
2. **可恢复清单漏判「帖子已由本条结案、申请仍 `accepted`」**（`cloudfunctions/lost-found/claims.ts`）。
   这一态正是 `attemptConfirm` 五段写入中断在第四段留下的形状，「补完结案」恰恰为它而设，
   起点却因为 `postStatus === 'resolved'` 一律跳过；同一处认领人侧还用两态 `readPost`
   把读错误吞成空清单。现在改用 `readPostStrict`（读失败报 `internal`），并只跳过
   `closed` 与「`resolved` 且不是本条结案」。
3. **`finishReplay` 两处落败出口漏带 `settledByServer`，页面永久死锁**。
   两处已写库（收终态 + 释槽位）却不表态，`replayConfirm()` 对所有失败一律保持
   `settlementPending + retryLocked`，帖子被他人结案或已关闭时用户停在「结案未完成」出不去。
   现在按「未知 → 锁定 / 服务端已改库 → `settled` + 解锁 + 重读 / 确定性拒绝 → `rejected`
   + 解锁 + 重读」三分法收敛；卡片 `replayFromCard()` 对确定性拒绝刷新列表，
   去掉过期的「补完结案」。
4. **`cancelClaim` 对账后读失败缺 `reconciled` + `state: 'unknown'`**，与
   `cancelAcceptedClaim` 不一致：对账**已经把帖子改回可流转态**，页面却说不出这件事。
   两处对齐，文案写明「这次取消没有提交，原帖结案状态已按最新事实对齐」。

顺带两处一致性：`attemptConfirm` 的 `status === 'completed'` 幂等分支用
`withPendingCloseout(...)` 带出收尾缺口（与结案当下、重放同口径）；
「我的认领」的 `restoreRecoveries().catch()` 不再覆盖已有非空 `actionError`。

**收敛仍然只有两条路。** `checkWrite` 与 `listPendingRecoveries` 都是只读（有整库指纹比对的
用例守着，本轮新增的卡片「刷新核对结果」也一样）；半结案只能靠带**原编号**重放
`confirmHandover` 收敛。

验证：`npm run verify:lost-found-phase2` **37 项全通过**（步数 36 → 37）；
`npm test` **1431 项全通过**（起点 1414，本轮 +17）；`npm run typecheck` 退出码 0；
`npm run docs:check` 0 错误（245 个 Markdown / 1672 个本地引用）；
`git diff --check e81ee62..HEAD` 退出码 0；`git status --short` 为空。

**仍是内存桩 + 页面桩，真实云与双账号真机待验**：云函数未部署、未回读线上版本；
本轮没有新增 action，但 `settledByServer` / `reconciled` / `state` 仍是线上旧版本不返回的字段，
部署顺序必须先后端后前端；放宽后的可恢复清单会对每条「双方已确认的 accepted」多读一次帖，
真实云未建索引时的读放大未测；双账号并发确认未测（本轮仍用「让某一步条件更新持续落空」
确定性造出两种半结案形态）；27 屏态 C③ 两个按钮并排的 320px 渲染与真机手感未验。
红绿证据、缺陷与修法逐条对照、未覆盖项见
[阶段二收口记录](evidence/lost-found-controlled-experience-phase2/README-closeout.md#15-第八轮起点-e81ee62本轮最终收口真实入口的半结案恢复重放落败收敛与取消对账的返回)。

## 2026年11月27日 失物招领受控体验阶段2 收口（第七轮：半结案跨重进恢复、核对六态与取消对账后的返回）

在 `codex-lost-found-controlled-experience`（起点 `d893b4d66deaeaf0f4f37f81991484781cf2933b`）
完成阶段二收口的第七轮修复，仍交付到阶段二复审。本轮不进入阶段三：
**不部署云函数、不改阶段三配置、不新增页面**。界面文案与入口按 AGENTS.md 先改设计图
（23 屏态 ④′、27 屏态 C③、25 屏失败态 C），渲染 390px 与 320px PNG 后再改实现。
一份新用例、**17 项**回归。

起点是独立提交，因此红绿不是推测：在**真正的起点检出**（`git worktree add --detach … d893b4d`，
只把本轮新用例拷进去）上构建后实测 `tests 17 / pass 7 / fail 10`；主工作树（本提交）
同一份文件 `tests 17 / pass 17 / fail 0`。起点就绿的 7 项是**故意保留的对照**。

1. **半结案态退出重进后仍然能补完**（`tests/lost-found-phase2-recovery-binding.test.cjs`）。
   第六轮加了「补完结案」按钮，但编号只存在页面内存里：退出重进后 `clientToken` 与
   `pendingWrite` 都是空，`replayConfirm` 读到空编号**一次服务端调用都不发**——按钮在、
   点了没反应，申请永远停在 `accepted`、帖子永远停在 `verifying`。现在新增只读接口
   `listPendingRecoveries`，按**本侧**从业务行认回四元组（操作类型 / 编号 / 帖子 / 申请）：
   认领人取 `claimantConfirmToken`，帖主取 `ownerConfirmToken`。交接页 `restorePending`
   与「我的认领」页 `restoreRecoveries` 把它绑进待核对快照；`replayConfirm` 只认快照、
   不读 `myClaim`（焦点漂移会把补完写到另一条申请上）。
2. **落败申请收终态并释放槽位**（同文件）。三处落败出口原先只有一处释放了槽位、且都不带
   标记。现在统一为「收终态 + `releaseSlot` + `data.settledByServer`」，页面走
   「已按最新状态处理」而不是「未提交 · 需修改」。`closeOtherClaims` 改为返回没收掉的
   申请编号，成功响应按需带 `data.pendingCloseout`——收尾缺口可断言、可复验，
   下次带原编号重放会再收一遍（幂等）。
3. **取消对账后的返回说得出「库已经变了」**（同文件）。`cancelClaim` 的结案补完分支读帖
   失败时补 `settledByServer`；`cancelAcceptedClaim` 的对账分支读申请失败时带
   `data.reconciled: true` + `state: 'unknown'`，文案写明「这次取消没有提交，原帖结案状态
   已按最新事实对齐」。页面把 `isReconciled` 排在 `isUnknownFailure` 之前，否则会被
   未知分支吞掉这件确定事实。

**收敛仍然只有两条路。** `checkWrite` 与 `listPendingRecoveries` 都是只读，本轮一次写库都
没加进核对路径（有整库指纹比对的用例守着）；半结案只能靠带**原编号**重放
`confirmHandover` 收敛，服务端按四元组判成重放，不重复记账。

验证：`npm run verify:lost-found-phase2` **36 项全通过**（步数 35 → 36）；
`npm test` **1414 项全通过**（起点 1397，本轮 +17）；`npm run typecheck` 退出码 0；
`npm run docs:check` 0 错误（245 个 Markdown / 1669 个本地引用）；
`git diff --check d893b4d..HEAD` 退出码 0；`git status --short` 为空。

**仍是内存桩 + 页面桩，真实云与双账号真机待验**：云函数未部署、未回读线上版本；
`listPendingRecoveries` 是新增 action，`settledByServer` / `reconciled` / `pendingCloseout`
是新增或扩展字段，线上旧版本都不返回，部署顺序必须先后端后前端；该接口按账号查申请 +
逐帖反查申请，真实云未建索引时的读延迟未测；双账号并发确认未测，本轮用「让帖子那一步
条件更新持续落空」确定性造出半结案态，证明的是判据与恢复路径正确；23 屏态 ④′ 与
27 屏态 C③ 的真机渲染、320px 换行与「补完结案」按钮手感均未验。
红绿证据、缺陷与修法逐条对照、未覆盖项见
[阶段二收口记录](evidence/lost-found-controlled-experience-phase2/README-closeout.md#14-第七轮起点-d893b4d半结案跨重进恢复核对六态与取消对账后的返回)。

## 2026年11月27日 失物招领受控体验阶段2 收口（第六轮：半结案态的两处口径修复）

在 `codex-lost-found-controlled-experience`（起点 `a8739cf9903e2419beabd76fdefacdaae63c3482`）
完成阶段二收口的第六轮修复，仍交付到阶段二复审。本轮不进入阶段三：
**不部署云函数、不改阶段三配置、不新增页面、不动设计稿**。两份新用例、**15 项**回归。

起点是独立提交，因此红绿不是推测：在**真正的起点检出**（`git worktree add --detach … a8739cf`，
只把两份新用例与 harness 的 `renderTexts` 辅助拷进去）上构建后实测
`tests 15 / pass 8 / fail 7`；主工作树（本提交）同一批文件 `tests 15 / pass 15 / fail 0`。
起点就绿的 8 项是**故意保留的对照**（22/23 屏三态判据、真结案不回退、写入前被拒口径不变）。

1. **半结案态下「确认已落库」与「结案已收尾」必须可区分**（`tests/lost-found-phase2-half-close-check.test.cjs`）。
   确认要写五段独立的条件更新，中断会留下「两个时间戳都在、申请仍 `accepted`、帖子仍
   `verifying`」的半结案态。此刻核对从业务行读到本侧确认编号就报 `committed`——它只回答
   前一件事，页面却一律按「已收尾」清掉 `clientToken` 与 `pendingWrite`、放开锁、刷新，
   于是结案永不落地，编号还被删了，再没有入口把它补完。现在确认类 `committed` 带出只读快照
   `data.settlement`（`known` / `claimStatus` / `postStatus` / `resolvedClaimId` /
   `bothConfirmed` / `closedOut`）；页面按 `bothConfirmed && !closedOut` 判半结案，
   保留原编号与锁、按设计 25 屏失败态 A 显示「结案还没完成」并保留核对入口，新增
   「补完结案」按钮用**原编号**重放 `confirmHandover`。
   **收敛不靠核对**：`checkWrite` 一次写库都没加（有整库指纹比对的用例守着），
   补完只走带原编号的重放，服务端按四元组判成重放，不重复记账。原有的 4 次内层重试未动。
2. **「取消被拒但已写库」不得渲染成「未提交 · 需修改」**（同文件，2 项）。
   `cancelClaim` / `cancelAcceptedClaim` 在「双方确认都在」分支里先补完结案（**已写库**）
   再返回 `conflict`，响应不带任何标记，页面只能套用「内容确定没写库、改完重交」那张脸。
   现在两处响应加 `data.settledByServer: true`，页面新增第三副面孔 `failure: 'settled'`
   （「已按最新状态处理」）；写入前被拒的路径不带该标记，口径不变。
3. **半结案态两侧不再同时显示「待对方确认」**（`tests/lost-found-phase2-handover-pill-states.test.cjs`）。
   药丸按三支判据、而 `handoverAction` 只看本侧，于是双方确认时间都已落库时两侧都说
   「等对方确认」，同一张卡片的 timeline 却写着「发布者已确认交付」+「认领人已确认接收」。
   现在补第四支「双方都已确认 · 结案未完成」，并给只读说明；22 屏与 23 屏两个单方分支的
   判据有对照用例守着，未放宽。

**文档同步（不改实现）**：`docs/domain/lost-found.md` §2.3 原写「`abandonedCertain: false`
→ 核对报 `unknown`」，与实现不符——实现把那个标记当**历史事实**（放弃那一刻读失败），
读恢复后会回查业务表，查到报 `committed`、查不到继续走到末尾复读再报 `absent`。
按现状改文档，并补上确认类 `committed` 的结案快照与「收敛靠重放」两段。

验证：`npm run verify:lost-found-phase2` **35 项全通过**（步数 33 → 35）；
`npm test` **1397 项全通过**（起点 1382，本轮 +15）；`npm run typecheck` 退出码 0；
`npm run docs:check` 0 错误（245 个 Markdown / 1668 个本地引用）；
`git diff --check a8739cf..HEAD` 退出码 0；`git status --short` 为空。

**仍是内存桩 + 页面桩，真实云与双账号真机待验**：云函数未部署、未回读线上版本；
`data.settlement` 是新增响应字段，部署顺序必须先后端后前端（旧后端下页面会走
「快照缺失 → 按未收尾处理」的保守分支）；`checkWrite` 每多带快照多两次读，真实读延迟与
网络抖动未测；双账号并发确认未测，本轮用「让帖子那一步条件更新持续落空」确定性造出半结案态，
证明的是判据正确、不覆盖真实时钟下的每一种交错；真机渲染与「补完结案」按钮的手感未验。
红绿证据、缺陷与修法逐条对照、未覆盖项见
[阶段二收口记录](evidence/lost-found-controlled-experience-phase2/README-closeout.md#13-第六轮起点-a8739cf半结案态的两处口径修复)。

## 2026年11月27日 失物招领受控体验阶段2 收口（第五轮·最终：重放回执时序、对账后三态重读与入口错误降级）

在 `codex-lost-found-controlled-experience`（起点 `cfbcd0715a5e075155573619918a275986c11821`）
完成阶段二收口的第五轮修复，仍交付到阶段二复审。本轮不进入阶段三：
**不部署云函数、不改阶段三配置、不新增页面、不动设计稿**。一份新文件 + 一处用例加强，**17 项**回归。

起点是独立提交，因此本轮的**红绿不是推测**：把实现改动 `git stash` 掉、只留新用例，
在起点构建产物上实测 `tests 17 / pass 0 / fail 17`；恢复实现后同一份文件
`tests 17 / pass 17 / fail 0`。第 4 项是断言强度问题，另做反证：把 `checkWrite` 的
`recordMatches` 短路临时改成 `if (true)`，新断言立刻在 `post-spoofed` 上变红。

1. **重放不得在 `finishReplay` 成功之前写下永久回执**（`tests/lost-found-phase2-closeout-round5.test.cjs`）。
   `confirmHandover` 原来先 `backfillReceipt`（`claims.ts:947-950`），而 `beginWrite` 在业务表
   命中时直接 `completeWrite`（`writes.ts:502-519`）。于是 `finishReplay` 随后返回
   `unknownFailure`（双方已确认、帖子写不进去）或 `conflict`（帖子已关）时，
   `lost_found_write_receipts` 里已经躺着一条「这次确认已收尾」的永久凭据——页面据此
   不再给核对入口，双方卡在 readonly。现在新增 `BeginOptions.deferCommit`：
   `confirmHandover` 先跑 `finishReplay`，`ok === true` 才 `settleIntent` + 补回执 +
   `releaseIntent`，否则只 `abandonWrite`（不落回执、不删占位）。
2. **`finishReplay` 不再用对账前的陈旧 post 快照**。原来的 `postStillActive`（`claims.ts:1084`）
   读的是 `claims.ts:1025` 的旧 post：假 resolved 被对账退回 `verifying` 后仍误报 conflict；
   并发间帖子被关闭/删除/被他人结案后仍按旧快照判「活跃」而假成功 `ok`。现在对账后
   用 `readClaimStrict` + `readPostStrict` 重读，活跃度判据取
   `deleted !== true && status !== 'closed' && status !== 'resolved'`，并在重读后发现
   「他人结案」时补 `closeLosingClaim` + `releaseSlot` 再返 `conflict`。
3. **对账后的重读全部走三态，`transient` 与「确定冲突」分开**。
   `finishReplay` 末尾的两态 `readClaim`（`claims.ts:1067`）把瞬时读失败吞成 `null` 并返回
   确定性 `not_found`；并发第二方落下确认时间戳时也不补结算，直接在 `claims.ts:1086`
   报「这次确认没有生效」。`settleClaimConsistency` 补写 `resolvedClaimId` 不校验
   `stats.updated === 1`（命中 0 行仍返 `consistent: true`），写异常与 `ensurePostResolved`
   的读写异常也没标成瞬时错误——调用方于是把一次抖动说成「帖子已由另一条申请结案」。
   `attemptConfirm` 在**写确认时间戳之后**用两态读重读（`claims.ts:1248`），读失败返
   `not_found` 并触发外层 `abortWrite` 删占位；入口读申请（`claims.ts:1165`）与
   `reviewClaim` / `cancelClaim` / `cancelAcceptedClaim` 的入口及对账后重读同样吞读失败，
   分别误报 `not_found` / `forbidden` / `conflict`。现在：一致性校验校验
   `updated === 1` 并把读写失败标 `transient`（调用方报 `unknownFailure('internal', …)`）；
   `attemptConfirm` 两处读失败返 `{ kind: 'retry' }`（绝不走 `done + not_found + abortWrite`）；
   其余入口遇 `error` 返 `fail('internal', …)`，已有占位且确定未写时才 `abortWrite`。
4. **「回执被篡改」用例补上自证断言**（`tests/lost-found-phase2-write-interleave.test.cjs`）。
   两条用例原来只改 `ownerOpenId` / `clientToken`，证明不了 `checkWrite` 忽略了脏回执。
   现在同时篡改 `receipt.postIdResult = 'post-spoofed'` 与 `receipt.status = 'closed'`，
   断言 `state === 'committed'`、`postId === created.data.postId`（且 `!== 'post-spoofed'`）、
   `status === 'open'`。

验证：`npm run verify:lost-found-phase2` **33 项全通过**（本轮新增 1 步 / 17 项）；
`npm test` **1382 项全通过**（起点 1365，本轮 +17）；`npm run typecheck` 退出码 0；
`npm run docs:check` 0 错误（245 个 Markdown / 1668 个本地引用）；
`git diff --check cfbcd07..HEAD` 退出码 0。红绿证据、缺陷与修法逐条对照、
未覆盖项见[阶段二收口记录](evidence/lost-found-controlled-experience-phase2/README-closeout.md#12-第五轮起点-cfbcd07重放回执时序对账后重读与入口错误降级最终收口)。

## 2026年11月27日 失物招领受控体验阶段2 收口（第四轮：重放不假成功、取消记账与三态读帖）

在 `codex-lost-found-controlled-experience` 完成阶段二收口的第四轮修复，仍交付到阶段二复审。
本轮不进入阶段三：**不部署云函数、不改阶段三配置**。四份新文件、**18 项**回归，
四项阻断逐条先红后绿（起点红绿按「把对应实现临时回退成上一轮写法」实测，不是推断）。

1. **`finishReplay` 不再对未结案一律返回 `ok: true`**（`tests/lost-found-phase2-replay-conflict.test.cjs`，4 项）。
   起点忽略 `completeSettlementFromClaim` 与 `reconcileSettlement` 的返回值，只要重读到的申请不是
   `completed` 就回 `ok({ duplicate: true })`。现在：读帖走三态；`deleted` / `closed` 返 `conflict`；
   帖子已由**另一条**申请结案时先 `closeLosingClaim` + `releaseSlot` 再返 `conflict`；
   双方已确认但补完失败时返 `unknownFailure('internal', …)`，**不写**永久成功回执；
   只有「正常单方确认重放且帖子仍活跃」或「已收尾的唯一赢家」才回 `ok`。
2. **审核取消（`accepted → cancelled`）的写入记账闭环**（`tests/lost-found-phase2-review-cancel-ledger.test.cjs`，6 项）。
   起点 `cancelAcceptedClaim` 之后直接 `release()`：取消已落库，占位被删、回执没写、业务行不留编号，
   于是断线后 `checkWrite(kind: 'review')` 误报 `absent`，同编号重试报 `conflict`。现在
   `cancelClaimAfterReconcile` 在有编号时写 `lastWriteToken` / `lastWriteKind` / `lastWriteActorOpenId`
   并 `completeWrite`；条件更新未命中时按「结果未知」走 `abandonWrite` + `unknownFailure`。
   页面侧从 `claim/index.wxml` 的 `bindtap="review"` + `data-to-status="cancelled"` 按钮触发，
   覆盖「取消落库后响应丢失 → `checkAfterPending` 返 `committed` 并收敛解锁」。
3. **取消仲裁路径消除吞异常 `readPost`**（`tests/lost-found-phase2-post-read-strict.test.cjs`，4 项）。
   新增三态 `readPostStrict`（`found` / `missing` / `error`），在 `cancelClaim`、`cancelAcceptedClaim`、
   `reconcileSettlement`、`handoverGate`、`finishReplay` 中使用；遇 `error` 一律 `fail('internal', …)`
   （`reconcileSettlement` 返回 `false`）。起点把读失败当 `null`，`settlementOf(null, …)` 判成 `free`、
   `postAfter !== null` 的二次确认被整段跳过，直接产出「帖子 `resolved` + `resolvedClaimId = 本条` +
   申请 `cancelled`」的空事实。
4. **`checkWrite` 记账不匹配不再短路，`abandoned` 分支走到末尾复读**（`tests/lost-found-phase2-check-ledger-shortcut.test.cjs`，4 项）。
   回执或占位 `!recordMatches` 时只当「这份文档对本调用方无效」，继续回查业务表，不直接 `absent`；
   `abandonedCertain: false` 且业务表为空时不再中途返回，而是走到末尾复读 `RECEIPTS`——
   覆盖「核对途中并发接手提交落回执 + T2 覆盖 `lastWriteToken`」。`takeIntent` 的业务表兜底
   改为按调用方四元组显式构造摘要，不展开未校验的 `intentNow.value`。

同时按前提更新修正两条旧用例（`tests/lost-found-phase2-write-interleave.test.cjs`）：
「回执账号 / 编号对不上」原来断言 `absent`，第 4 条改严后脏回执不再短路，
断言改为「答案必须来自业务表里本账号真实那条帖子，且不采信脏回执的摘要」——比原来更严，不是放宽。

验证：`npm run verify:lost-found-phase2` **32 项全通过**（本轮新增 4 步）、`npm test` **1365 项全通过**
（起点 1347，本轮 +18）、`docs:check` 0 错误（245 个 Markdown / 1667 个本地引用）、
`git diff --check` 退出码 0、`typecheck` 退出码 0。逐条红绿证据、与起点的差异表、
未覆盖项见[阶段二收口记录](evidence/lost-found-controlled-experience-phase2/README-closeout.md#11-第四轮重放不假成功取消记账与三态读帖)。

## 2026年11月27日 失物招领受控体验阶段2 收口（第三轮：四元组绑定与真实未知态）

在 `codex-lost-found-controlled-experience`（起点 `e7cf34a`）完成阶段二收口的第三轮修复，仍交付到阶段二复审。
本轮不进入阶段三部署，不新增页面，只把「写入回查凭什么算证据」「取消与审核取消走同一套仲裁」
「真实未知态响应怎么驱动页面」三件事收紧。

**新增 28 项回归，起点 25 红**（三份新文件；起点红绿在隔离工作树 `e7cf34a` 上实测）：

1. **写入回查的四元组绑定**（`tests/lost-found-phase2-binding-closeout.test.cjs`，16 项）：`confirm` 分支原来把
   `ownerConfirmToken` / `claimantConfirmToken` / `lastWriteToken` 混在一个候选集合里比，于是「A 确认过」这一
   事实会让任何拿到同一编号的账号问出 `committed`，一次**审核**残留的 `lastWriteToken` 也能被当成确认证据。
   现在先校验 `postId`，再按调用方身份**只匹配己方字段**（认领人看 `claimantOpenId` + `claimantConfirmToken`，
   帖主核帖子 `ownerOpenId` + `ownerConfirmToken`），不再认 `lastWriteToken`。`review` 分支原来只按
   `{lastWriteToken, lastWriteKind}` 查、不含归属，现在写入时记 `lastWriteActorOpenId` 并在回查时校验。
   `beginWrite` / `takeIntent` 命中回执或占位时同样走 `recordMatches`，且 `recordMatches` 改为对必填字段
   **严格相等**（缺字段返回 false，不再放行 `undefined`）。`checkWrite` 在确认占位 `missing` 之后、
   返 `absent` 之前**再复读一次回执**——核对期间落库且回执落下、随后另一笔更新覆盖业务行编号时，
   原来会误报 `absent`。`updatePost` / `reviewClaim` 的权限与存在性校验提到 `beginWrite` 之前，越权零记账。
2. **赢家响应丢失带编号重试的收尾**（`tests/lost-found-phase2-replay-closeout.test.cjs`，5 项）：
   `confirmHandover` 的 `replay` 分支原来只读一遍申请就回 `ok`，于是「赢家已 completed、同帖另一条仍
   `accepted`、槽位没清」的重试把所有收尾都留下了。现在新增 `finishReplay`：先按结案事实补完
   （`completeSettlementFromClaim` / `reconcileSettlement`），再做终态一致校验与幂等收尾
   （`settleClaimConsistency` + `releaseSlot` + `closeOtherClaims`）。
   同时修好故障注入桩：`mode: 'lose-response'` 原来只对 `add` 生效，在 `where.update` / `doc.update` 上
   等同「什么都没注入」，用它写的用例是假绿；现在三类写入目标都真的「先落库再抛错」。
3. **取消入口与真实未知态**（`tests/lost-found-phase2-unknown-response.test.cjs`，7 项）：`rollbackSettlement`
   与 `clearResolvedClaimId` 改为检查 `stats.updated === 1` 并返回 `boolean`，失败时 `reconcileSettlement`
   返回 `false`；`cancelClaim` 检查 `completeSettlementFromClaim` 的返回值，并在对账后、调
   `cancelClaimAfterReconcile` 前确认重读到的帖子不再处于 `status === 'resolved' && resolvedClaimId === claimId`。
   `reviewClaim(..., 'cancelled')` 不再绕过仲裁：`accepted → cancelled` 走与 `cancelClaim` 共用的
   `cancelAcceptedClaim`。`posts.createPost` 公开表回读超时改用 `unknownFailure('internal', …)`，
   入口 `failInternal` 与 `submitClaim` 的 `CLAIMS.add` 异常回读同样带 `state: 'unknown'`；
   发布页 `pending` 区块渲染 `{{error}}`。

验证：`npm run verify:lost-found-phase2` **28 项全通过**（本轮新增 3 步）、`npm test` **1347 项全通过**
（起点 1319，本轮 +28）、`docs:check` 0 错误（245 个 Markdown / 1665 个本地引用）、
`git diff --check` 退出码 0、`typecheck` 退出码 0。先红后绿的逐条结果、与起点的差异表、未覆盖项见
[阶段二收口记录](evidence/lost-found-controlled-experience-phase2/README-closeout.md)。

## 2026年11月27日 失物招领受控体验阶段2 收口

在 `codex-lost-found-controlled-experience`（起点 `5f8056f`）完成阶段二收口，交付到阶段二复审。
本轮不新增页面、不改设计，把「同一次操作怎么被记住、怎么被仲裁、怎么被核对」做到底。

**新增 20 项回归，起点 16 红**（三份新文件；起点红绿在隔离工作树 `5f8056f` 上实测）：

1. **操作记录按操作者绑定**（`tests/lost-found-phase2-write-record.test.cjs`，6 项）：编辑的核对原来拿
   `writeKind`（创建类型）去判，永远 `unknown`；双方确认原来共用一个 `lastWriteToken`，后确认覆盖前一笔。
   现在 `create` 认 `writeKind`、`update` 认 `lastWriteKind`，确认改成 `ownerConfirmToken` /
   `claimantConfirmToken` 各自留痕。`absent` 前除复读回执与占位再回查一次业务表（核对期间落库不会被
   报成没写）；「无法确认」的占位在读恢复后重新回查业务表，收敛为 `absent` 放行重试；
   确认入口把只读的 `handoverGate` 提到占位之前，被拒请求零记账写入、不占用编号。
2. **取消与最终确认的仲裁**（`tests/lost-found-phase2-cancel-arbitration.test.cjs`，6 项）：判据从
   「帖子写法是否 resolved」改成**结案事实**（双方确认都在）。事实成立即拒绝取消并把结案补完到帖子上；
   `reconcileSettlement` 读结案申请失败时返回 `false`，取消入口据此报 `internal` 让用户重试，
   不再拿一次读失败推翻结案；`attemptConfirm` 的「申请已 completed」幂等分支每次都重跑
   `closeOtherClaims`，赢家响应丢失后重试仍能把同帖其它申请收成终态。
3. **页面保留原操作并可核对**（`tests/lost-found-phase2-page-unknown.test.cjs`，8 项）：服务端凡是不确定
   的失败都带 `data.state: 'unknown'`（`unknownFailure`），页面用同一份 `isUnknownFailure` 分流，
   不再把「处理中」渲染成「未提交 · 需修改」；交接页加 `reviewSeq`，只让最新审核回包改写页面状态；
   发布页在结果待核实时拒绝存草稿（否则会另起一次写入并冲掉待核对编号）。

验证：`npm run verify:lost-found-phase2` **25 项全通过**（新增 3 项）、`npm test` **1319 项全通过**
（起点 1299）、`docs:check` 0 错误、`git diff --check` 退出码 0、`typecheck` 退出码 0。
先红后绿的逐条结果、与起点的差异表、未覆盖项见
[阶段二收口记录](evidence/lost-found-controlled-experience-phase2/README-closeout.md)。
一处旧用例的前提随之改准（`tests/lost-found-phase2-write-durability.test.cjs` 的「占位后读回执超时」
由只断言 `unknown` 改成「读不通 `unknown` → 读恢复 `absent` → 重试只生效一次」，是更严不是放宽）。

## 2026年11月26日 失物招领受控体验阶段2（发布与认领）

按[受控体验计划](planning/lost-found-controlled-experience-2026-11-26.md)在隔离分支
`codex-lost-found-controlled-experience`（基线 `dd55984`）完成定稿收尾与阶段 2 两段实现。

**定稿收尾**：设计从 13–24 共 12 屏重切为 **13–27 共 15 屏**——22/23/24 各一屏一份（双方均未确认 →
一方已确认 → 已结案与已关闭），新增 25 屏做「五类写操作怎么核对」的权威表与两副失败面孔，
26/27 是「我的发布 / 我的认领」的同页两态加紧凑状态索引。统一了口径：第一方确认成功只进入
「等待对方」（本侧无按钮），第二方成功只进入结案；公开终态去掉分钟级时间；私密字段逐列写明读者；
校验示例一律掩码；`png/` 放 390px 主审稿、`png-320/` 单独存放。

**阶段 2 第一段**（入口 → 发布 → 列表/详情 → 规则候选）：新增 `access.ts` 受控入口（**默认关闭**，
15 个 action 全部先过闸门，拒绝时 `data` 恒空）；`getPost` 拒绝非作者读草稿；发布带 `clientToken`
幂等（重试只留一条）；两步写入改为先私密后公开并做失败补偿（不留孤儿帖）；`closePost` 的关闭原因
过联系方式校验；校园页只在服务端放行时渲染第三张卡片。

**阶段 2 第二段**（认领 → 重进查状态 → 补充/审核 → 双方确认）：新增 `getMyClaims` 与「我的认领」页签；
活跃申请用槽位集合做原子占位（同帖同人恒为 1 条）；确认改成条件更新 + 写后重读（修掉「双方都确认
却停在 accepted」的旧快照缺陷）；关闭与确认并发时只有一方成功；同方重复确认与「写成功但响应丢失」
的重放都幂等；候选在结案/关闭/删除后立刻失效。

**D4 规则评测**改为按案例隔离 + 合成账号走 `createPost` + 帖主身份走 `listMatches`，并加限额复核
（同账号第 11 条必须被拒）。四类指标分开报：正例 Recall@1/3/5 = 3/3、相似干扰 1 条排在正例之后、
无候选 1/1 正确、明确负样本漏入 0/2；`negative-01` 从阶段一的「候选 1 条」变成 0 条，是隔离生效的直接证据。

验证：`typecheck`、`build`、**1090 项 `npm test` 全通过**、`eval:lost-found -- recall` 退出码 0、
`docs:check` 0 错误；新增 `npm run verify:lost-found-phase2` 把九项关键复验收成一条命令，可从干净检出复跑。
先红后绿的证据（access 20 项中 9 红、claim 18 项中 16 红）与双宽截图见
[阶段 2 记录](evidence/lost-found-controlled-experience-phase2/README.md)。

**阶段 2 修订（同日晚，基线 `2c139f8`）**：按负责人点名的五条修完并补了 69 项新回归
（先写红用例：31 项失败 → 修实现 → 全绿）。四条实质缺陷：① 受控闸门原来从 `event.__gate` 读，
客户端塞一个字段就能对自己开闸，现改为模块作用域，客户端送不上来，未知 action 也先过闸门；
② 迁移表允许 `accepted → completed`，发布者一次审核就结案，现把「审核目标状态」与全量迁移表分开，
结案只能由双方确认产生；槽位只在取消时释放导致被驳回的人再也申请不了，现按终态统一释放，
并在无活跃申请时把帖子拨回 `open`；第二方确认改为先标申请再推进帖子，中断后重试可自愈；
源帖失效时不再返回落库候选。③ 发布与编辑改用 `lost_found_write_tokens` 做原子占位，
编辑与补充都带编号，「结果待核实」的解锁改为**认出原操作**而不是列表读成功就放行；
存草稿后回填版本，紧接着发布不再撞乐观锁。④ `data-postId` 被模板编译器小写成 `dataset.postid`，
三个按钮点了没反应，现统一 `data-post-id`；草稿「继续编辑」改走发布页编辑态；认领入口按
拾获类型 + 活跃态 + 是否本人投影并在服务端拒绝丢失帖认领；列表接通区域与日期／时段四组筛选；
列表与详情补 `onShow` 重读。

验证：`npm test` **1161 项全通过**，`verify:lost-found-phase2` **13 项全通过**，
`eval:lost-found recall` 四类指标不变，`docs:check` 0 错误。红绿对照与未覆盖项见
[阶段 2 记录](evidence/lost-found-controlled-experience-phase2/README.md)。

**停在阶段二复审，等 Codex 审查**。未部署云函数、未配云端开关变量、未建
`lost_found_claim_slots` / `lost_found_write_tokens` 集合、未做双账号与真机——这些按计划属阶段 3。

**阶段 2 定点修复（同日晚，基线 `1c50463`）**：按审查复现修四条，新增 49 项回归
（先红 37 项 → 修实现 → 全绿）。① **一帖一条结案申请**：帖子上新增 `resolvedClaimId` 作为
唯一权威事实，确认顺序改为「帖子先行」——只有抢到结案名额的申请才标 `completed`，
同帖其它仍在流转的申请一并收成 `cancelled`；`deletePost` 从无条件写改成条件更新，
补上关闭/删除/取消与最后一方确认的竞争口径。② **写入占位与回执分开**：拆成
`lost_found_write_intents`（写前占位，写完全删）与 `lost_found_write_receipts`
（写成功后落回执，永不删），键为「账号/操作类型/目标/编号」四元组；新增服务端
`checkWrite` 路径，发布、草稿、补充、审核、确认五类写入都按原编号核对，
页面刷新不再靠「列表里有没有相似帖子」去猜。③ **受控拒绝态包住认领页全部业务区**：
业务区整块进 `wx:else`，并用新写的 `renderWxml` 按条件求值断言表单与写入按钮不出现。
④ **旧响应不覆盖新结果**：列表页加 `requestSeq`，只让最后一次请求的结果落地。

验证：`npm test` **1211 项全通过**，`verify:lost-found-phase2` **16 项全通过**，
`eval:lost-found recall` 四类指标不变，`docs:check` 0 错误。红绿对照、未验项
（含「未使用云数据库原生事务」这一条）见
[阶段 2 记录](evidence/lost-found-controlled-experience-phase2/README.md) 第 11 节。

**阶段 2 复审修复（同日夜，基线 `eae28a2`）**：按复审四条修完，新增 **48 项回归**
（先写红用例：在 `eae28a2` 上实测 **29 红** → 修实现 → 全绿）。① **最后一方确认与取消
竞争同一终态**：确认路径是「帖子先写 `resolved` + `resolvedClaimId`，再写申请 `completed`」，
两步之间的窗口里帖子已宣布结案、申请还是 `accepted`，旧实现允许此刻取消，留下「帖子宣布由
一条已取消的申请结案」。现立**结算不变量**（帖子记录的结案申请必须确实已结案），由三处维持：
取消前置仲裁、`reconcileSettlement` 对账、`getPost` 读路径降级；结案事实成立时取消被拒，
结案事实不成立时取消可以赢但帖子必须同时退出结案。② **同编号交错**：旧顺序「查回执 →
抢占位」在「A 查不到回执后暂停 → B 提交并释放占位 → A 恢复」下会落两条帖（实测
`posts=2 receipts=1`），现抢到占位后**再查一次回执**；业务写成功后**先把占位就地标记为
已提交**再落回执，覆盖「响应丢失」与「回执写失败」两条最坏路径，重放时补写缺失回执。
③ **核对区分明确不存在与读失败**：读操作返回 `found`/`missing`/`error` 三态，只有两份记录
都明确不存在才算 `absent`，任一读失败报 `unknown` 并保持锁定；四元组取回后逐字段复核。
④ **三处确认接入同一流程**：审核、交接页确认、「我的认领」卡片确认统一成
「编号 → 传输失败 → `checkWrite` → 放行或锁定」，只有明确未提交才解锁并沿用原编号。

验证：`npm test` **1259 项全通过**，`verify:lost-found-phase2` **19 项全通过**（新增三份用例），
`eval:lost-found recall` 四类指标不变，`docs:check` 0 错误。红绿对照、未覆盖项与待复验点见
[阶段 2 记录](evidence/lost-found-controlled-experience-phase2/README.md) 第 12 节。

**阶段 2 第二次复审修复（2026-11-27，基线 `4d21fdb`）**：按复审三条修完，新增 **40 项回归**
（先写红用例：在 `4d21fdb` 上实测 **20 红** → 修实现 → 全绿）。① **写入与核对的持久化缺口**：
占位后读回执超时、发布已落库但回读超时、核对跨过占位转回执、业务成功后两个持久化结果均失败
这四类窗口原先都会落到「确定没写」或永久 `unknown`。现**业务表成为第三方证据**
（五类写入在业务行留操作编号与类型，`checkWrite` 按编号回查业务表）、残骸占位标记为可接手
（确认没写才报 `absent`）、三态读贯彻到 `posts`/`claims`、下 `absent` 前复读一次避免
「核对中途落地」被误报。② **交接仲裁**：起点把会写库的 `reconcileSettlement` 放在校验之前，
陌生账号与不存在申请都能先改库再被拒；现改为**先只读校验（`handoverGate`）再对账**，
对账读结案申请失败时不再推翻真实结案，最后一方确认的收尾不再把旧 `version` 当条件。
③ **页面恢复**：待核实时核对按钮被禁用（唯一解除手段被锁掉）、核对现读页面状态（同页并行操作
会问错一次）、核对成功后不释放锁（后续合法操作全被挡）；现改为发送时快照 `pendingWrite`、
核对按钮不禁用、`committed` 后释放锁并丢掉已用编号。

验证：`npm test` **1299 项全通过**，`verify:lost-found-phase2` **22 项全通过**（新增三份用例），
`docs:check` 0 错误，`typecheck` 退出码 0。红绿对照、旧用例前提变更、未覆盖项与待复验点见
[阶段 2 记录](evidence/lost-found-controlled-experience-phase2/README.md) 第 13 节。
**停在阶段二等 Codex 复审**；本轮范围为本地代码与验证，未部署、未配云端开关、未做双账号真机。


## 2026年11月26日 失物招领受控体验阶段1第二次修订（基线与设计）

按[受控体验计划](planning/lost-found-controlled-experience-2026-11-26.md)在隔离分支
`codex-lost-found-controlled-experience`（基线 `ef39d5e`）完成阶段 1 第二次修订：设计维持 13–24 共 12 屏，
本轮修四处缺口。① B 重进路径：「我的认领」把已通过后的三个分支分开画——双方尚未确认、仅对方已确认、
仅自己已确认；前两态可进交接并点「我已接收」，后一态只读，「我的发布」做 A 侧镜像，返回路径按角色区分，
认领与补充表单改为默认留空（服务端对认领人视角把 `evidence` 投影为空）。② 公开信息范围：标题、描述、
候选只到楼宇或片区，去掉楼层、座位、值班室与服务台代管表述，线下交接统一写「团队约定的公共见面点」。
③ 写入失败：网络中断统一为「结果待核实」，先给刷新入口、服务端确认仍未提交才允许重试；服务端明确拒绝
单列为「未提交 · 需修改」。④ 校园页底稿：13 屏改为现有校园页完整稿，只加受控第三张卡片，页头、学校卡、
资讯、底栏与既有图标保留；320px 下逐类别实测可见可选，主要操作、输入与授权控件均 ≥44px。

类型检查、构建、31 项失物招领专项测试与文档检查通过；`npm run eval:lost-found -- recall` 仍以退出码 1
失败（评测账号触发生产日发布上限 10 条，按修订要求转入阶段 2，本轮只更新判据）。D3 的复现证据原样保留。
已复现的阻断缺陷：认领人无重进查状态链路、`getPost` 不判状态致非作者可读草稿、并发交接停在中间态
（两个确认时间都落库但状态推进被旧快照跳过）、两步写入失败留孤儿公开帖、关闭原因未过联系方式校验。
本轮只交设计、文档与本地验证，**未改业务代码、未部署、未做双账号与真机**；逐项定位、命令与走读见
[阶段 1 记录](evidence/lost-found-controlled-experience-phase1/README.md)。

## 2026年11月29日 阶段2 定向修复（真实首评仍被凭证阻塞）

同步前置：`git fetch` 成功，`origin/main` = `e8f750c`，与本地 HEAD 差异 0/0，无需对齐。前置五条**全部未满足**，因此真实首评未执行、四项 AI 指标仍待定：本机无 `WECHAT_DEVTOOLS_CLI_TOKEN`、无 `TCB_ENV_ID`/`TCB_SECRET_ID`/`TCB_SECRET_KEY`；`ai` 云函数未做部署回读；用量台账读不到（[`usage-before-20261129.json`](evidence/national-2026-12/usage-before-20261129.json) 如实登记 `accountReadable: false`，不当 strict 预检通过）；仓库内只有一张合成课表图，没有负责人提供的 3 张真实截图。逐项核对见 [`blocked-20261129.md`](evidence/national-2026-12/blocked-20261129.md)，**本轮不宣称任何 AI 指标通过，也不把回归结果当首评**。

在首评被阻塞的前提下，把四类缺陷的代码路径修到可测、并补上此前缺失的接线与仪器（契约见 [`fix-plan-20261129.md`](evidence/national-2026-12/fix-plan-20261129.md)）：

1. **回答不完整**：服务端在 `finish_reason === 'length'` 时置 `truncated` 并附 `output_truncated` 短代码（文本 chat 与 vision 单带/多带三条路径都覆盖），客户端解析出 `truncated` 后三处落点各自给提示与重试（课表助手、部门问答逐条、升学问答降级为官方原文）。
2. **失败不说差别**：新增十一项失败阶段 `stage`（配额/输入长度/输入安全/图片/模型/输出安全/出处/答辩/预算 + 空串），客户端超时单独标 `client_timeout`；页面按设计图 04 区分「没等到（可重试）」与「额度用完（不给重试）」。**注意：文案仍以服务端 `AI_MSG_*` 为准**，阶段文案只在服务端没给 message 时生效——这条优先级已补契约测试锁定。
3. **误澄清**：升学问答在问题未写年份时取语料该类别最新收录年份、未写地区时固定广东省，直接回答并带 `assumedYear`/`assumedRegion`，页面在范围标签旁标明这是默认口径；只有空问题、类别真歧义、多年份并列、类别未收录四类仍反问。
4. **来源越界**：部门检索按 `departmentId` 限定（两级 WeakMap 分键缓存，不传时逐字节等价旧行为），语料没有该部门时 `invalid_request` 且在**模型调用之前**拒绝。接线缺口另修：`qaChatEvent` 原来不接受部门 id，服务端这条分支在产品路径上永远走不到，现由列表页与详情页传入。

评测仪器同步补齐，否则下一轮首评测不到上述修复：`scripts/eval-department-cloud.cjs` 改为按每题的 `expectedDepartmentId` 发起（报告头标 `departmentScoped: true`），两脚本都落盘 `serverTimings`/`truncated`/`stage`，并新增 `summarizeLatency` 只对成功行算 P50/P95（n=0 记 null 不填 0，网络与记账子项不与总耗时相加）。

界面按仓库约定先出设计图：[ai-truncation-20261129](design/ai-truncation-20261129/README.md) 四张 HTML 已渲染 PNG（截断条三处 + 失败文案对照），实现数值与设计图逐条对照后才改代码。课表截断条的四条数值偏差经逐条裁定后三条按图对齐（重试键补 `padding:0 2px`、`foot` 行距 2px、主句去字重），另留两项待负责人拍板：截断条 `margin:8px 0` 未照抄图上 10px（实测外边距折叠后渲染同为 12px，改了也看不见），以及设计图把提示条画在气泡内、实现是气泡外兄弟节点（结构改动）。

验证（主代理独立复跑终态）：`npm test` **1098/1098 通过、0 失败 0 跳过**；`npx tsc --noEmit`（根 + `cloudfunctions` 两个工程）exit 0；`npm run docs:check` 255 篇 / 1686 引用 / 0 错误；`npm run check:national:static` 六项计数通过。本地已分三个提交（`2002a2b` 代码修复、`8554407` 设计图、`1b68400` 文档）；**推送未成功**：`curl https://github.com` 返回 000、`git push` 报连接 443 超时，属本机网络不通，远端仍停在 `e8f750c`。另跑一次端到端探针证明部门限定链路真的变了：同一句能命中多个部门的话，不带 `departmentId` 返回 3 个部门混排、带 `student-union` 收敛到 1 条、带不存在的部门 id 时 HTTP 调用 0 次即 `invalid_request`（[`e2e-department-scope-20261129.md`](evidence/national-2026-12/fixes-20261129/e2e-department-scope-20261129.md)）。

**必须说清的三点边界**：①本轮真实 AI 调用 0 次，所有证据都是桩/离线；②红态由并行子代理在同一窗口实跑，主代理未回滚源码独立复现，证据强度见 [`fixes-20261129/README.md`](evidence/national-2026-12/fixes-20261129/README.md)；③设计 PNG 未经人眼复核（本机模型不接受图像输入），只做了溢出检查与尺寸/字节校验，属已知缺口。另：本轮未触碰 `maxTokens`/`timeoutMs`/`RETRIEVAL_K` 等评分参数，也不改题面，但**旧题集测不到本轮修复**——升学旧题每题都显式传 `{2026, 广东省}`、部门脚本原先不带部门 id，要量化默认范围与跨部门收敛必须另建「未写年份/未写地区」新夹具并与旧 14 题分开报告。

## 2026年11月30日 阶段2第二轮未见新题冻结与用量登记（真实首评仍被阻塞）

同步前置：`git fetch --prune origin` 成功，`origin/main` = `9726c19`，与本地 HEAD 差异 0/0，无需对齐。环境变量 `WECHAT_DEVTOOLS_CLI_TOKEN` / `TCB_ENV_ID` / `TCB_SECRET_ID` / `TCB_SECRET_KEY` / `OPENAI_API_KEY` 在 14:20 与 14:32 两次核对**仍全为空**，`ai`/`timetable` 云函数无法回读，负责人未提供 3 张真实课表截图——五条执行前置与 11-29 相同。**真实首评本轮未执行，四项 AI 指标仍待定。**

在阻塞下完成第二轮「未见新题」冻结，与第一轮严格分开、不混算：

1. **部门 12 题**（f01–f12，datasetId `department-national-20261130-g`）：kind 覆盖 base 3 / detail_missing 3 / activity 3 / organizer_unknown 1 / latest_unknown 1 / event_date_unknown 1，部门面覆盖 `veteran-affairs-service`、`young-volunteers`、`student-union`、`student-youth-league`、`student-club-management`；与第一轮题干归一化后零重叠。
2. **升学 10 事实 + 4 守门**（datasetId `advancement-national-20261130-g`）：优先引用第一轮未用段落（bonus / not-eligible / vet-soldier 文号 / employment 三组），仅 `gd-segmented-2026#fee`、`gd-zsb-2026#admission` 两段与第一轮重复；`mustContain` 已独立复核全部命中源文原文。
3. **课表助手 12 题**（datasetId `timetable-assistant-national-20261130-g`）：4 查询 / 4 变更 / 2 周次限定 / 1 澄清 / 2 拒答，判据绑定第一轮 13 门课冻结快照；快照数据级事实（学分合计 34、博雅楼 8 条、王芳 1 条、星期四第 9-10 节为空、星期五仅数据结构 1-2 与操作系统 3-4）已逐条复核。
4. 三份来源快照与第一轮同名文件**逐字节一致**（sha256：department `2d6e9f2b…dc40`、advancement `4e15a883…892d`、timetable `b3b8c9f9…7d89`）。
5. 三份预算与 [usage-before-20261130.json](evidence/national-2026-12-round2-20261130/usage-before-20261130.json)：上限 12 / 10（只计 fact_）/ 12 次云调用、估算成本各 0.05 元；`accountReadable: false`（无凭证读不到账本，如实记读不到、不记 0），`realModelCallsThisStage: 0`。**读不到账本不等于已登记**，严格预检不会放行。

评测仪器两处加固：

- `scripts/national-preflight.cjs` 改为**两批并行校验**（`BATCHES` + `validateBatch`），顶层 summary 保留第一轮六键、新增 `batches[]`；同时把上一轮为让第二批过闸而「整批关闭题面文字断言」的写法删除，改为 `FIXTURE_WORDING_REQUIRED` 按批次声明必需锚点，未登记批次直接报错、不静默跳过，数据级断言一条未动。
- `scripts/eval-department-cloud.cjs` 的 kind 允许集合追加 `missing`/`unsupported` 两个 deprecated 旧标签（第一轮 f10/f11/f13 使用），并加 `LEGACY_KIND_ALIASES` 只派生展示字段 `normalizedKind`，原始 `kind` 不被改写、非法 kind 仍抛错。

验证：`node scripts/national-preflight.cjs --static` 两批均过（round1 `{department:14, advancementFacts:10, advancementGates:4, timetable:12, fixtureCourses:13}`；round2 `{department:12, advancementFacts:10, advancementGates:4, timetable:12, fixtureCourses:13}`，exit 0）；严格模式在真实仓库**故意失败**（exit 1：六份预算 usageSnapshot 仍为占位 + 凭证缺失），这是预检在履行挡关职责，不是缺陷；`tests/national-preflight.test.cjs` 16/16、全量 `npm test` 1116/1116、`npm run typecheck` 两段 exit 0、`npm run docs:check` 256 篇 / 1708 引用 / 0 错误。

**本轮不宣称任何 AI 指标通过**，不把回归测试结果当首评，不改题面刷分。证据目录：[第二轮冻结与用量登记](evidence/national-2026-12-round2-20261130/README.md)。

本轮改动已提交并推送：`8c1f706`（`main`，`9726c19..8c1f706`），远端 `Iskuyal/lingnan-xiaozhan` 已同步，无需 PR（按计划直推 main）。

## 2026年11月27日 国赛冲刺启动

省赛 72 分晋级国赛，团队硬截止 2026-12-17，随后军训。执行计划见[国赛冲刺执行计划](planning/national-2026-12-17-plan.md)，自动化阶段任务已布置：11-28 起每日 08:00 阶段触发（阶段内每日推进，覆盖到 12-17），每次触发先同步远端最新提交再开工，12-17 收尾。基线统一：工作区已重置到远端 `main@ef39d5e`，本地旧 3 个材料提交备份于 `backup/local-20261127` 与 artifacts 补丁/bundle（不入库）；origin 已修正为 `Iskuyal/lingnan-xiaozhan`。本轮离线复跑 1025 项测试、类型检查、构建与文档检查全部通过，无真实 AI 调用、无部署、无赛事提交。

## 2026年11月26日 失物招领受控体验规划

负责人反馈项目以 71 分进入国赛并获得二等奖，赛后优先完善失物招领。已确认首轮用团队样本和测试账号验证交接，[受控体验计划](planning/lost-found-controlled-experience-2026-11-26.md)已形成。现有非 AI 原型保留，校园页尚无入口。类型检查、构建和 31 项模块测试已复跑通过，规则评测因样本触发日发布上限未完成。新设计、业务改动、测试云部署和双账号真机仍待交付。

## 2026年11月17日 图文版PDF重做完成

当前交付以[图文版八项编号材料](competition/submission-latest/README.md)为准，输出目录为`submission-output/submission-illustrated-20261117`。作品介绍4页、技术报告6页、作品说明书8页，共18页；10个原生截图来源形成21处界面图，含局部放大，另有13幅架构、流程或状态机制图。已逐页渲染检查，配套文字说明核对位置、操作与结果；不再采用旧版稀疏分页。根目录仍仅01至08八项，无重复DOCX或额外文件夹。

源码载荷与负责人确认的视频沿用冻结原文件，本轮不新增真实AI、云写入、部署或赛事提交；历史1025项回归、模型质量与时延未通过及真机覆盖边界不变。PDF版面、文件哈希、源码与视频一致性及最终ZIP检查以当前材料目录的验证记录为准，历史Release不代表已经上传本图文版。

## 2026年11月17日 按图证截图重排提交包

当前交付以[八项编号材料](competition/submission-latest/README.md)为准：01作品介绍PDF、02技术报告PDF、03演示视频、04源码ZIP、05运行与提交说明、06评审意见落实说明、07文件校验JSON、08作品说明书PDF。根目录不附DOCX、额外文件夹或重复附件；先前多文件包和四项包不再作为本次交付入口。源码与确认视频沿用原冻结版本，本次不新增模型调用、部署或赛事提交；详细哈希与检查见当前材料目录。

## 2026年11月17日 较早的材料交付记录

最新提交包已准备完成，正式ZIP为4,866,064字节，源码冻结 `0bc57424f149704131ed316e972df228e6c63900`；三份Word/PDF共15页。1025项仓库测试、类型检查、5项打包用例及文档检查通过；337文件源码子包独立解压安装/类型/构建、13条虚构课表解析和运行资产探针通过。ZIP的CRC、358个载荷哈希、源码Git字节及视频原文件哈希一致；新Release `submission-latest-20261117` 的12个附件服务端摘要已核对，旧 `submission-r4-20261116` 草稿已删除。交付变更见[PR #154](https://github.com/Iskuyal/lingnan-xiaozhan/pull/154)，合并状态以PR为准。

负责人已提供并确认最新视频，要求不再审查内容。本次[最新交付](competition/submission-latest/README.md)只使用该原文件及本版重新生成的Word/PDF、虚构输入、源码和验证记录；旧预提交目录、旧视频、旧截图和旧Release按要求移除。Git及技术证据保留历史，历史链接指向移除前固定提交。本轮不新增真实业务AI请求、不部署；没有赛事提交或回执。

以下日期段落是历史记录，不能覆盖本版唯一交付入口。


**2026-11-16 r4材料与赛事包准备完成**：最新代码已由[PR #152](https://github.com/Iskuyal/lingnan-xiaozhan/pull/152)合入main，仓库为私有 `Iskuyal/lingnan-xiaozhan`。本轮[r4交付](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-2026-11-15/README.md)提供三份可编辑Word/PDF共18页、2分11.6秒新版原生固定响应演示、历史真实AI视频、337文件源码子集与25.08MB正式命名ZIP。源码冻结 `d1de333`，干净解压安装/类型/构建、13条虚构样例解析、4项打包用例、ZIP CRC及逐文件哈希均通过；12个Release草稿附件的服务端SHA256与本地一致。文档版次日期11月15日保留，11月16日完成包校验。材料更新由[PR #153](https://github.com/Iskuyal/lingnan-xiaozhan/pull/153)交付，最终合并状态以PR为准。仍未正式提交赛事，未新增真实业务AI或部署；独立质量/时延、320与真机等边界不改写。

**2026-11-15 最新代码合main与仓库更名**：负责人明确授权后，[PR #152](https://github.com/Iskuyal/lingnan-xiaozhan/pull/152)已将最新审查代码合入main，合并提交 `092f657`。GitHub仓库改为 `Iskuyal/lingnan-xiaozhan`，中文展示名岭南小栈，仍为私有；本地origin已同步新地址。当前正在更新[r4参赛材料](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-2026-11-15/README.md)，本轮复跑类型检查及1025项测试通过，三份Word/PDF共18页已渲染核对，新版原生固定响应演示已录制；包校验与Release草稿按后续记录收口。没有新增真实业务AI、云部署或赛事提交，下方“不自动合main”保留前一轮决定。

**2026-11-15 GitHub任务与分支清理**：按负责人要求，将 #5、#93、#94、#147 以 `not_planned` 归档关闭，保留正文、讨论和未通过记录；这不表示AI效果、时延或320等剩余验证已经通过，后续实际待办继续见[待办总表](tasks/pending.md)。已整合的10条远端分支和7条本地旧分支清理，保留 `main` 与 `codex/review-ai-experience-20261110`；最新实现仍在审查分支，未自动合main。两个既有worktree和3条stash均保留；API交付前的本地证据提交由本地标签 `archive/lingnan-ui-integration-local-20261115` 保留，其文件树与已合入版本相同。本轮仅整理GitHub与分支，不新增模型调用、部署或参赛提交。

**2026-11-14 岭南红三人交付已集成审查**：公共基础及A/B/C按冻结提交合入 `codex/lingnan-ui-integration-20261114`，无文本冲突。规范/规格分轴审查后修复旧通知提案及迟到回复误应用、写入期间原文锁、基础规则换排丢约束、已有课程跳到新增、tab时钟过期、无课日误报、导航意图及练习复制等问题；产品代码 `8dda8d3` 的类型检查和 **1025/1025测试**通过，最终原生夹具跨模块 **10项检查**通过，A/B/C及目标日扩展回归分别见报告。来源、先红后绿及差异见[审查](review/lingnan-ui-integration-2026-11-14.md)和[独立复跑证据](evidence/lingnan-ui-implementation/integration-2026-11-14/README.md)。本轮向原审查主线交付，不自动合main或关闭#147；未部署、上传或更新参赛包。390逻辑宽度与371像素PNG分开记录，320本轮未独立复跑，真机/真实模型效果不因本轮通过。

**2026-11-13 岭南红 A 段页面完成（待 B/C 合入与 Codex 审查）**：`codex/lingnan-ui-a` 的实际被测代码为 `8b1b6ee88bf9ed0d1df950be4bf2f525abf99e7e`，从公共基础 NAV_SHA `2490ebd3ae94b8b58eebe70b1e658caf05fd6688` 继续。首页（下一节课 / 今日时间线 / 继续计划 / 空课表 / 未填作息 / 读取失败）、学习与校园两个聚合页、部门名录与详情及问答、资讯列表与详情均按已确认设计重做；旧的全模块入口墙、常驻输入条与语音假入口按设计移除。**934/934 测试、typecheck、build、docs:check 通过**，9461 端口独立项目目录下 14 项原生检查与 21 张截图通过，夹具接管后真实模型调用 0 次。未做 320px 原生、真机与分享参数验证；跨 tab 意图的消费端属 B，合入后需在集成候选复验。本轮未合 main、未部署、未调用真实业务 AI。

**2026-11-13 岭南红公共基础已发布（A 交付，待 B/C 合入与 Codex 审查）**：`codex/lingnan-ui-foundation` 推送完成，冻结 NAV_SHA 为 `2490ebd3ae94b8b58eebe70b1e658caf05fd6688`。它包含四 tab 的真实注册与本地 81×81 图标（今天/课表/学习/校园）、跨 tab 一次性意图桥 `ui/navigation.ts`、22 个旧路由全部保留、`pages/study/index` 与 `pages/campus/index` 两个最小可用入口，以及灰白画布与新圆角令牌（旧 token 名与值不变）。**936/936 测试、typecheck、build 与 docs:check 通过**，新增导航契约 12 项与 tab 注册契约 6 项。本段只代表入口可用与公共接口可复用：新视觉页面、部门/资讯改版和原生模拟器截图仍在 `codex/lingnan-ui-a`，B/C 尚未合入，未做真机与体验版验收。

**2026-11-13 负责人确认设计并安排三人实施**：79图已获负责人认可，按 [并行交接](tasks/lingnan-ui-parallel/README.md) 分为A公共导航/首页/校园、B课表、C学习及日常工具。业务与设计基线为 `a35f9d9f1c11bba60e32cb65e314f629cceeb2ba`；A先发布冻结导航基础，三人各自分支实现，最终由Codex审查和集成验证。本轮只准备任务书和约定，尚未开始实现，不把静态分数或任务书写成软件交付。

**2026-11-13 岭南红设计达到完成线**：79画面版本 LN-6c774710ba24831b 的两份有效独立静态总体评分为 **8.5/8.6**，最低值8.5达到负责人要求。[完整图册与评审](design/lingnan-red-2026-11-11/README.md)覆盖22个既有路由，158个静态场景、25条静态跳转链通过。本批Git交付同时包括先前确认的限定周次调课、AI约束/规则计划和本机重开；本地918/918、类型检查通过。新UI仅为设计稿，尚未实施或上传体验版；本轮没有新增真实业务AI或云端写入。Git提交和远端状态以仓库记录为准，静态分不等于评委或真机验收。

**2026-11-11 岭南红全量 UI/UX 重设计（仅设计）**：负责人最新要求「先画设计图」，覆盖此前保留首页布局的限制。本轮交付 [79 张 HTML/PNG 提案与图册](design/lingnan-red-2026-11-11/README.md)，覆盖现有22个页面路径；四项主导航与“学习/校园”聚合入口仍是提案，失物招领继续暂缓。390/320px 共158个静态场景、25条静态跳转链、固定节次轴与体测示例核对通过；这些不是微信运行验收。尚待负责人定稿，未修改小程序界面、调用真实AI或部署；此前暂存功能未在本轮提交/推送。独立视觉评审另附当前版本意见。

**2026-11-11 AI学习计划（Issue #146完成）**：负责人已确认三张图，并新授权最多1次真实验证。模型从目标与情况整理带原话的约束草稿，核对后规则校验日期、课程、时长、不可用星期和时段，再预览/保存/离线重开；只发送目标名称与情况，不发送整份课表。**918/918及类型检查通过**，原生固定响应3次模型模拟，包含自动定位、失败与保存重开。随后真实调用**恰好1次**，约11.3秒，正确得到30分钟上限、每周3段、听力、周四与周末上午限制；审核通过，规则在真实课表排出3段且无已知课程冲突。没有保存新计划/写课程，51条记录前后逐条不变。初始化预检失败时请求0，未重复模型调用。复用既有AI函数，不需新部署；[证据](evidence/ai-study-plan-2026-11-11/README.md)区分固定响应和真实样例，不能据此声称独立效果指标通过。首页保留，客户端未上传体验版，Git未提交。本轮单次真实验收授权已使用。

**2026-11-11 Issue #145 实际闭环完成**：负责人已授权部署和最多1次真实AI请求。首次真实撤销暴露凭据顶层 `_id` 写回被平台拒绝，已先复现后修复，并把同约束补进数据库夹具；**905/905测试、类型与文档检查通过**。修复后的 `timetable` 已部署，根文件**8/8回读一致**，实际依赖follow-redirects 1.16.3。真实临时课程验证限定周次、幂等重试、整项撤销和再次撤销均通过；**唯一一次真实AI**正确识别第2周、周五5–6节和新地点，经真实页面应用并撤销，约13.1秒，内容安全检测已执行。临时课程已删除，原**51条课程逐条比对不变**。计划保存后重开、对应周课表显示、冲突与离线行为仍按原生夹具证据计。客户端尚未上传微信体验版；本轮源码仍在本地工作区，未提交/合并。详见[最终证据](evidence/notice-plan-loop-2026-11-10/README.md)。

**2026-11-10 限定周次调课与计划可见闭环（实施阶段记录）**：负责人已确认三张设计图，当时完成本地实现、904项测试与新路径开发者工具夹具闭环；真实部署和撤销修复以11-11记录为准。原生页面经桥调用本机实际云函数入口，数据库和模型为夹具，该阶段真实模型/云写入均0。四份锁文件follow-redirects更新1.16.3，候选依赖审计0漏洞。下文“限定周次先阻塞、计划保存后无法重开”等为较早的复查状态。

**2026-11-10 评分反馈后复查与修复**：负责人选择“先修功能和误导文案，保留现有首页布局”。本轮修复同课批量变更覆盖、部分成功重试重复新增/撤销丢失、重复提交与撤销重试、限定周次修改扩大范围、计划排到过去/目标日之后/已开始时段、否定约束串句、部分作息误判下课、重叠课程假空档、首页读取失败冒充无课。新增11项先红后绿复现，**887/887本地测试**及类型检查通过；开发者工具内存夹具6项行为检查通过，4张修复后截图已核对，真实模型调用/云写入/本机存储写入均为0。代码仍在本地工作区，不等于部署或新参赛包。详见[复查与建议](review/ai-experience-2026-11-10.md)、[证据](evidence/ai-review-2026-11-10/README.md)。

**当前能力口径**：通知调课调用模型；今日简报和目标计划均为规则，语音识别尚未接入。计划入口、图例和保存提示已如实更正，正式周课表叠加、保存后重新查看/完成反馈/自动重排尚未交付；限定周次的改时间/改地点先阻塞，不能扩大写入范围。首页聚焦设计仅保留建议，未改布局。下文早先“四条AI创新点全部通过”等描述保留当时记录，不可据此认定四项均为模型能力或手机真机验收。

**2026-11-10 微信开发者工具实测：四条 AI 创新点全部通过，并修掉三个只在真机上才现形的缺陷**：用负责人提供的 CLI 访问令牌接通开发者工具自动化，分两层跑完验收。第一层 `npm run verify:wechat`（旧功能回归）**25 项全通过**，产出 `artifacts/verify/verification.json`；第二层新增 [scripts/verify-ai-features.cjs](../scripts/verify-ai-features.cjs)（`npm run verify:ai-features`），对本轮 A/B/C/D 逐项验证，**22 项全通过**，报告在 `artifacts/verify/ai-features/verification.json`，截图 7 张。A 段走的是**真实模型**（27972ms 返回 1 条 add 提案，`modelReply.kind=changes`），提案带原文引用、取消勾选不计入、按钮文案随勾选实时变、写入后云端课表 51→52 门、撤销后回到 51 门且课程 id 与基线逐条一致；C 段计划只落本机（`study-plan/v1`），云端课表未污染；B 段因本机作息与开学日全空，实际验证的是降级路径（只给节次、不编钟点、不插空闲段）。

实测抓出并已修复的**三个真实缺陷**（单测当时都测不到，因为单测直接传原文/不经过 `wx.navigateTo` / 用完整作息）：**①`?ask=` 未解码** —— 首页把中文问题 `encodeURIComponent` 后拼进跳转 URL，而 `wx.navigateTo` 的 query 不会自动解码，学生看到的是 `%E8%BF%99%E5%91%A8%E4%B8%89...`；已在 `pages/timetable/index.ts` 加 `decodedText()`（解不开就按原文用，绝不丢问题）。**②A 功能没有直达入口** —— 「贴班群通知」原来只在助手面板内渲染，学生要点两下才找得到；已在课表页加 `#notice-entry` 一次点开助手+粘贴框。**③首页简报两个内容错误** —— 没填作息时因 `currentSectionAt`/`nextSectionAt` 都返回 null 而落进「今天上完了」分支，早上 7:50 打开首页写着「今天的课已经上完」；以及同一门课同一时段被断周拆成两条记录（实测云端确有「低代码平台应用开发」4-16 周与 17 周两条）时首页把同一节课印两遍；已改为没作息时如实说「今天的课从第 N-M 节开始，在 X」、并按「课名+节次+地点+教师」合并同段重复。三处都补了单测（`tests/home-today.test.cjs` 20 项、`tests/timetable-pages.test.cjs`、`tests/home-ask.test.cjs` 5 项）。

验证：`npm run typecheck` 通过、`npm run build` 通过、**876 项 `node --test` 全通过**。真机预览二维码已由 `cli preview` 生成（包体 538.5 KB，`artifacts/preview/preview-qr.jpg`），**扫码上手机仍属人工步骤、未执行**；本次全部实测均在开发者工具模拟器（`realDevice=false`），不写成真机通过。D 的**语音识别仍未接入**（按钮在，如实提示后回落打字/拍照）。未部署云函数、未改变日额度/月度 50 元上限/内容安全配置、未改模型。

**2026-11-10 AI 创新点与界面升级**：按赛事评语（校园类小程序同质化、AI 改课表是亮点、希望更多 AI 与更好界面）落地四条创新点与界面改版，设计图见 [AI 创新点提案](design/ai-innovation-2026-11/README.md)（4 屏 390px，PNG 评审件）：**A 通知一键调课**（`services/timetable/notice.ts`，粘贴班群通知→多条变更提案，带原文依据、冲突分级、逐条勾选、确认后写入、10 秒撤销，单周停课的存法见 [ADR-0003](adr/0003-single-week-cancellation.md)）；**B 首页改「今天」**（`services/timetable/brief.ts` 纯规则简报 + 今日时间线 + 空闲段 + 常驻问 AI 输入条，`pages/home/` 重写）；**C 目标倒排备考计划**（`services/goals/plan.ts` + `pages/goals/plan/`，从目标日「AI 排计划」进入，金色虚线计划块叠进空闲节次，计划只存本机）；**D 语音入口**（按钮在，但**语音识别未接入**，如实提示后回落到打字/拍照，项目无插件与 ASR 通道，不假装录音转写）。界面新增 AI 语义色 `--ai/--ai-soft/--ai-line` 与 `.ai-tag/.ai-src/.ai-card` 全局组件（三色语义：红=你要做的动作、金=AI 产出、青绿=已生效或空闲）。验证：`typecheck` 通过、`npm run build` 通过、**868 项 `node --test` 全通过**（含本轮新增的通知解析 19 项、备考计划 36 项、今日简报 17 项、目标日入口 2 项）。**未在微信开发者工具与真机实测**——CLI 访问令牌只有负责人能提供，本次未取得；也未调用真实模型、未部署云函数、未改变日额度/月度 50 元上限/内容安全配置。

**2026-10-30 本轮收尾成果**：[5分31秒完整实录与AI配音](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/demo-video-2026-10-30/README.md)、[12页作品说明与r3包](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-2026-10-30/r3/README.md)已完成；源码冻结`285811e`，788项测试与typecheck、独立解压安装/构建通过。视频5次真实业务AI成功，原51门课程逐项恢复；两条连续原片一次硬切、原速无包装动画，非手机真机。片后修复部门标签/否定句误拦和缺失说明，按负责人决定提高升学上限到1200，记录版本差别；未改模型、审核、日/月额度或部署云函数。目标日、校历、用户自填起算日及体测0分估算下限均获确认，原生完整/缺项样例通过。[新题与诊断](evidence/fresh-quality-2026-10-30/README.md)：部门S原9/14，修后回放仅回归；升学旧截断3题恢复正文，E首评7/10，8秒内0/8，仍NO-GO。当前个人余量7/60；定时日志、真实多页与独立质量/时延仍保留。学校上报关闭、未执行、无回执。下方旧条目保留原日期与版本，不覆盖本段。

**2026-10-30 评委导入样例已补齐**：[虚构课表](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-2026-10-30/judge-timetable/README.md)包含13条记录、12个课程名，覆盖分段周次、跨大节去重、周末和晚课；冻结源码解析器与课程保存字段离线验证通过，0待核对、0解析问题，未写入现有课表或调用AI。已补入[r2完整参赛包](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-2026-10-30/r2/README.md)，原r1包与旧视频保留；r2的260个源码文件与r1逐字节一致，复用既有安装构建证据。保存前需提示评委整份替换语义，并使用空白/专用测试账号。

**2026-10-30 正式材料与参赛包**：[本轮交付](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-2026-10-30/README.md)包含10页a–g作品说明PDF、技术/运行说明、6张当前实录截图和正式命名ZIP（约12.37MB）。源码冻结`95997fd`，独立解压安装、typecheck、build及关键语料生成通过，ZIP CRC/路径/哈希/密钥模式检查通过；已记录构建生成文件的换行规范化，不把它当业务变更。两个指定网址已实际读取，金山链接是**预指导**（10-31 15:00），需要作品网盘和独立公开视频平台地址；本轮未代填、发布或提交。**学校上报按负责人决定关闭、未执行、无回执**。产品内AI补片仍延期，独立效果与稳定性缺口保留。Issues核对与实际结果见[处理记录](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-2026-10-30/issues-audit.md)。

**2026-10-30 可用功能实际录屏与 AI 配音已生成**：[视频与验证](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/demo-video-2026-10-29/README.md)为 **2 分 19 秒、9.41 MB** 的微信开发者工具原生录屏，画面原速、一镜到底，仅增加中文 AI 女声，无额外包装版式、转场或动画。覆盖首页、周课表、虚构 Excel 的实际上传/云端解析与草稿修正/放弃、手工课程实际保存与查看、部门资料和云端资讯；录制后原有 **51 门课程逐项恢复一致**，视频流与原始连续录屏一致且完整解码通过。**不是手机真机**。负责人决定产品内 AI 片段下一轮补录、允许后续直接拼接；本成片未发起业务模型调用。此前真实查询超时的失败录制保留，不改写为成功。本轮没有修改业务源码或云端配置，正式参赛包与学校上报另计。

**2026-10-30 负责人关闭人工前置（含验收原始材料）**：指导教师与校内交接字段、来源许可与数据处理（含第三方计费/条款与公开试点边界）、真机验收、Figma 同步、真实学生样本经负责人确认**关闭**；**人工验收与人类二审原始材料也关闭**——负责人明确「测试都正常、不补」，不再要求原始文件/设备版本/逐题记录。既有确认与历史记录保留，不补造未提供字段；材料统一写「负责人确认通过（2026-10-29）」。详见[负责人确认](competition/owner-update-2026-10-29.md)。

**2026-10-29 23:05 AI 稳定性与审核超时修复（已部署）**：初始探针 10 次 9 成 1 败，失败在输出审核 6000ms；核对发现控制台 `AI_SAFETY_TIMEOUT_MS=30000` / `AI_TOTAL_DEADLINE_MS=40000` 与运行实例不一致（个人日额度 60、单价 0.25 等其它环境变量生效，该变量实际读到代码默认 6000）。已部署代码兜底：**审核超时默认按提供方区分**（`wechat` 6000 / 第三方 30000，仍受总截止约束），部署回读线上 21 个业务文件与本地一致，管理员 `moderateText` 验证 30000 生效。当晚第三方审核服务尾部抖动（同一时段 2–3s 到 >30s），**建议评委演示期间临时把 `AI_SAFETY_PROVIDER` 切回 `wechat`**（`probe` 显示微信通道 562/482ms、`errcode 0`，未上架约 100 次检测/天）。个人日额度已被探针用尽（**73/60**，次日 00:00 CST 重置），聊天调用暂返回 `quota_exhausted`。当月 613 次 / 0.118147 元。未改模型、审核提供方、额度或密钥。证据见[稳定性探针](evidence/ai-stability-2026-10-29/README.md)。

**2026-10-29 22:30 AI 稳定性探针**：10 次真实调用（部门 6 / 课表助手 4）**9 成 1 败**。唯一失败在**输出内容安全**：业务模型 4632ms 已正常返回，但第三方审核超过生效上限 `AI_SAFETY_TIMEOUT_MS=6000ms` 被 fail-closed 拒绝（`model_unavailable`）；审核子调用中位约 2.9s、尾部 6.1s，业务模型网络 3.4–11.6s、**30000ms 模型等待未复现**。单次总时延 11–18 秒。建议控制台把 `AI_SAFETY_TIMEOUT_MS` 调至 12000（总截止按 10-02 记录为 50000ms，余量充足）后复测，再决定是否继续新批 12 题。本次 +35 子调用、+0.002653 元；当月 563 次/0.1145 元（上限 50 元），个人日 39/60。证据见[稳定性探针](evidence/ai-stability-2026-10-29/README.md)。未改云端配置、未部署。

**2026-10-29 22:10 正式名称调整为「岭南小栈」**：负责人当日较早时候曾定「课表小栈」，晚间改为 **「岭南小栈」**。已同步 `app.json`、首页导航、工程描述与名称设计图；`npm run build` 后执行 `cli cache clean --clean compile` 并重开项目，原生模拟器首页导航实测显示「岭南小栈」，截图与配置回归见[名称原生复核](evidence/app-name-2026-10-29/README.md)。此前「旧名仍显示」的失败记录保留在 fresh-department 证据中作为历史，本条为最新状态。仍为模拟器、非真机；不代表微信后台注册名称已修改。

名称同步早前仅源码JSON和配置回归通过；[早前视觉复核](evidence/fresh-department-2026-10-29-round2/name-visual-review.json)仍看到旧名「校园工具」——该缓存问题已由本段动作解决，新的原生复核见上段。

**新批继续收尾**：[修补后12题首评](evidence/fresh-department-2026-10-29-round2/README.md)已先冻结后执行，2请求/1答案，主模型30秒超时且费用未知即停止，10题未调用，未改题或重试。升学历史时延已分层分析，不称新的升学效果；模型/审核/600token配置未改。默认与首页导航已同步岭南小栈，工程技术名wx-match保留。[第三方公开政策](product/commandcode-terms-2026-10-29.md)已读取，账号ZDR及实际路由未确认；不额外向第三方发送学生个人数据。视频、正式包和学校上报仍暂缓。

**本轮全权收尾审查**：PR140两轴核对发现的月账本缺失保护和当前候选稿陈旧问题已修补，详见[审查记录](review/closeout-pr140-2026-10-29.md)。原生清晰度、Excel V8、预算/第三方审核决定及24/24评委路径沿用最新已完成证据，不重复列未做。历史未知费用及独立首评NO-GO不改写，最终视频/正式包/学校上报仍保留稍后。

**2026-10-29 20:24 负责人决定与评委路径验收**：费用预算按「评委使用」直接放行（沿用月度 50 元硬上限）；内容安全继续第三方 `openai`（关闭「切回微信」的 G-H3 待办）。随后完成[评委路径验收](evidence/judge-path-2026-10-29/README.md)：`npm run verify:wechat` **24/24 通过、0 skipped**（含部门 AI 真实回答 16.6s/12.2s、Excel 导入两步）；课表助手页面级真实调用 **16.2 秒**返回「本周 1 门课」并与 51 门课数据一致，无失败态。本次验收用量 509→528 次、0.1070→0.1118 元（增量约 0.0048 元），个人日 27/60。仍为模拟器、非真机；独立效果评测仍需另冻未调参新题。此前「真实计费调用尚未恢复」的表述自本段起不再适用。

**2026-10-29授权收尾实绩**：[执行证据](evidence/closeout-2026-10-29/README.md)记录CI `1bf906c`全部通过、云端三条依赖随包部署、最终根文件37/37一致和实际下载依赖0通告。旧远端安装导致overrides未落实的失败副本保留。部署后课表只读51门、客户端调用newsSync仍拒绝，无课程写入。部门冻结14题实际11次请求、10个成功答案，第11题输入审核超时/费用未知，后三题未调用；[来源核对](evidence/closeout-2026-10-29/department-first-review.md)保留NO-GO，已知响应费用0.003231元不冒充真实总费。离线补了具体缺失范围文案，778项测试/typecheck通过；未追加真实调用，本批后续只算回归。旧四条及新超时费用继续未知，升学新独立评测、最终视频/正式包/学校回执未完成。

**2026-10-29后续授权执行**：负责人已委托处理能做的收尾，[执行范围与验证](evidence/closeout-2026-10-29/README.md)承接CI依赖修复、云包备份/依赖同步与部门独立题。历史四条费用仍未知，新的有界评测记录实际未核账状态，不修改旧账，不绕实时记账/审核/额度。当前四份锁审计0漏洞，安全回归及初轮773项完整测试通过；部署与真实题结果按随后证据分别判断。最终视频、正式包、学校回执继续保留稍后，不将委托授权扩写成这些已完成。

**2026-10-29负责人确认**：正式作品名「课表小栈」（同日 22:10 负责人改为「岭南小栈」，见顶段），团队Inlux、C组三人、往届成果无；成员姓名已从本轮可见1张报名截图整理到本地受控副本，不入Git，手机号/邮箱未复制。原始人工验收、人类二审确认通过；**2026-10-30 负责人确认测试正常、原始材料不补，该关口关闭**，不新增独立模型效果或学习效果宣称。旧4条空响应费用负责人明确无法确认、认为大致相同，实际金额保留未知，真实计费调用尚未恢复。当前版真实业务/最终视频等负责人确认后再制作；正式包、学校上报与回执稍后。详见[确认及解释](competition/owner-update-2026-10-29.md)、[新候选稿](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-candidate-2026-10-29.md)。旧r6、10-23证据及下方历史状态保持原字节；本轮未改业务代码、未部署、未调用真实模型。

**2026-10-29 AI 全落点故障（已定位并恢复，当前为第三方审核）**：课表助手等全部 AI 请求在页面显示「AI 服务内部错误，请稍后重试。」。从小程序端读原始返回（`node scripts/probe-ai-raw-response.cjs --feature=timetable-assistant`）得到 `failureClass=internal`、`detail=内容安全检测不可用：HTTP 401（鉴权失败…UNAUTHORIZED）`：10-02 为绕开微信当日检测配额切换的第三方审核（`AI_SAFETY_PROVIDER=openai`）密钥已失效，`AI_SAFETY_FAIL_MODE=closed` 按设计拒绝整次调用，模型从未被调用。同轮实测排除额度与记账：当月 460 次/0.0996 元（上限 50 元）、个人日额度 6/60、记账闸门正常释放；`probe` 动作显示微信官方两条检测接口当时均 `errcode 0`。**处理分两步**：① 先把 `AI_SAFETY_PROVIDER` 改回 `wechat` 立即恢复（复测 `safety.provider=wechat`、`errcode=0`、模型正常返回）；② 负责人再换用/复用有效审核密钥并切回 `openai`，**2026-10-29 16:29 复测通过**：良性课表提问 `ok=true`、`safety.provider=openai`、`checked=true`（输入 1.82 秒、输出 1.67 秒），违规样本（代写作业+先付费交易）返回 `content_rejected`、`allowed=false`、`checked=true`——恢复后审核**仍有拦截能力**，不是只会放行的橡皮图章；当月累计 0.0997/50 元。模型密钥全程有效，失效的只是旧的审核密钥。当前适配器为第三方 `openai`（历史配置）；微信通道已验证可用，可随时回滚 `wechat`（代价：未上架小程序约 100 次检测/天、全部 AI 落点共享）。本轮另补了客户端 `detail` 透传、控制台失败日志与切换前验证脚本 `npm run probe:safety-key`（只影响端上排查与本地验证，不改变云端行为、不涉及部署），详见[证据](evidence/ai-safety-401-2026-10-29/README.md)与 [AI 文档排障节](development/cloud/ai.md#排障所有-ai-功能都返回ai-服务内部错误)。

**2026-10-23只读云包回读**：ai/timetable/newsSync业务根文件（除锁文件外）分别21/21、6/6、7/7与e389e6a候选构建一致；三份锁文件仍为follow-redirects 1.16.0，下载包内已装版本为1.16.1。[哈希与差异](evidence/competition-closeout-2026-10-23/cloud-readback.json)已归档；未部署。后文“未取得本轮回读”的描述属于本次读取前状态，当前剩余为锁文件一致性及其他独立线上验收。

**2026-10-23材料续办**：[收尾责任表](tasks/closeout-2026-10-23.md)已细分赛事材料、内部验收与学校交接；新增[技术附录](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/technical-appendix-2026-10-23.md)（系统图、页面图、16条路由及4段固定源码）和[包内运行说明](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/runbook-candidate-2026-10-23.md)。图示已渲染查看；新候选收录全部30张本轮离线截图，包验证见本轮证据。未改变业务代码/云配置，未增加真实模型调用，正式名仍未定；其他关口不因材料补齐而关闭。

**2026-10-23 重启后复跑**：390px原生模拟器离线交互10/10通过，归档30张新截图；含导入草稿、周日晚间课、材料定位、三轮复盘及重答草稿保持。[结果与截图](evidence/competition-closeout-2026-10-23/native-after-restart/report.json)绑定e389e6a候选，先前启动/RPC失败保留历史。云函数、数据库及存储由内存夹具接管，真实业务AI调用0次；不代替真实上传保存、真机或模型效果。

**2026-10-23 初轮收尾推进（历史，UI结果以后续重启复跑为准）**：负责人已要求按检查结果执行；正式作品名仍未定。源码候选固定 `e389e6aa142512d38ed445c8ab379a3ac37b4f4a`，在独立目录干净安装并通过 typecheck、767/767 测试及根/ai/timetable/newsSync 四份锁文件审计（0漏洞）。新增[七项候选稿](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/submission-candidate-2026-10-23.md)、[演示脚本](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/demo-script-2026-10-23.md)和[回归步骤](testing/submission-rehearsal-2026-10-23.md)，[执行卡](tasks/closeout-2026-10-23.md)跟踪剩余工作，[本轮证据](evidence/competition-closeout-2026-10-23/README.md)记录包检查及实际结果。新worktree的模拟器启动两次报skeletonCache/EEXIST；原项目重建后开启9420端口，但自动化RPC持续无响应，停止脚本，业务检查未开始；Android adb 无设备，未取得新 UI、真机或真实业务结果。AI旧失败核账与预算决定未解除，未发起计费业务模型调用、未部署。报名/C组/队伍及校徽具体许可沿用既有确认；其余内容许可、最终字段、原始证据、录屏与学校回执仍缺。下方带日期段落保留历史，尤其10-17的“UI尚未开始”不再描述当前实现。

核对日期：2026-10-22（仓库与分支收尾；其他实测仍按记录日期）。收尾前基线为 `main@fbb1b5b`：PR #136 的 57 屏全流程 UI 设计稿已合入，v8 演示材料在 `40513b2`。收尾范围与完成项见[收尾记录](evidence/agent-closeout-2026-10-17/README.md)与[PR #138](https://github.com/Iskuyal/wx-match/pull/138)；历史收尾见[agent 收尾记录](evidence/agent-closeout-2026-10-03/README.md)、[升学优化记录](evidence/advancement-optimization-2026-10-03/README.md)、[入口维护记录](evidence/agent-maintenance-2026-10-07/README.md)。历史状态完整保存在[收尾前快照](archive/status-before-closeout-2026-10-03.md)。当前待执行项统一见[待办总表](tasks/pending.md)，不从历史记录推断当前状态。

2026-10-18 合入核对：UI实现PR #139已合并，16页原生重写的代码与离线验证记录已进入main；实现票#137按本次范围收尾。767项测试、模拟器和辅助布局仍属于10-17记录，不外推新一轮真机或真实云端验收。

2026-10-22 仓库收尾：远端与本地分支均只剩 `main`（代码基线 `00f95d6`）；已合入的 `codex/lingnan-ui-design`、`codex/lingnan-ui-implementation`、`fix/agent-closeout-20261017` 与 6 个遗留 worktree 已清理，PR #136/#138/#139 的合并记录保留；本地保留 3 条 2026-09-19 的历史 stash，未做丢弃。本轮未重新部署、未重跑真机或真实模型。

2026-10-22 依赖安全修复：`follow-redirects` 1.16.0→1.16.1（新披露 GHSA-q3jh-wrc6-jgq8 / GHSA-8r9p-f939-6h3c）；根与 ai/timetable/newsSync 三份锁文件 `npm audit --audit-level=low` 均 0 漏洞。本机 `typecheck` 通过、767/767 测试通过，[CI run 39806450256](https://github.com/Iskuyal/wx-match/actions/runs/39806450256) 全步骤成功。

## 已实现与实际证据

2026-10-17 UI 设计更新：[全流程 UI 提案](design/lingnan-ui-2026/README.md)已完成本地 57 屏 HTML/PNG 修订及 390/320px 静态检查，负责人已确认作为 UI 重写依据（[Issue #137](https://github.com/Iskuyal/wx-match/issues/137)），设计文档随 PR #136 合入 main；[本轮原生实现与验证](evidence/lingnan-ui-2026-10-17/README.md)已通过[PR #139](https://github.com/Iskuyal/wx-match/pull/139)合入main `a35ec6c`，覆盖16条在用页面，包含固定节次轴、完整冻结材料查阅与草稿返回。整合主线后767项本机测试及390px原生模拟器10项离线交互通过，8个320px浏览器辅助画面无横向溢出；320px原生与真机另计。Figma 已创建 44 屏初稿，但 MCP Starter 额度已耗尽，盾形校徽替换、修订同步和全量远端复核未完成（[Issue #135](https://github.com/Iskuyal/wx-match/issues/135)）。负责人本轮说明已获校长许可使用校徽，并选择官网 EST.2001 盾形横版；[许可与官方来源](design/lingnan-ui-2026/assets/README.md)已记录，此确认不自动扩大到学校其他使用许可或真实学生数据。

| 对象 | 当前成果 | 证明边界 |
| --- | --- | --- |
| 首页、部门、资讯、个人课表 | 原生微信小程序主体、Excel/截图导入、校对与确认、周课表、设置及AI助手已有实现 | 09-27负责人确认A1–C1、09-30归属测试通过；2026-10-30 负责人确认测试正常、原始材料不补，真机要求已关闭；不能外推最新版本全面端上验收 |
| 目标日、校历/考试、体测 | PR #95/#102已合入；有本机逻辑、数据来源与模拟器记录 | 设计待评审项、学校实际体测规则及新版本真机另计；规则工具不是模型能力 |
| 升学/实习模型问答 | 模型接入和服务端引用闸已实现；只允许选择/排列完整原句，不能核对则原文降级 | 原B首评4/8、守门6/6、8秒0/7永久保留。本轮B回归仍4/8，4题推理预算耗尽空正文降级，8秒0/8；最终修复已有747项本地/22文件云回读/6项mock端上，真实首评因旧失败费用核账与模型预算决定停止，仍NO-GO |
| 部门动态RAG | 随包bigram检索、服务端注入和来源条已有实现；10-03固定10题真实云调用均返回 | 原模型的动态回答扩写主办方等事实，独立AI复核不认可防幻觉100%。本轮新增标题级可信条目展示；旧响应重放仅为回归，不是新题泛化结论；[本轮新14题](evidence/department-heldout-2026-10-03/README.md)已核对来源并冻结，真实首评因共享旧失败费用待核账保持停止，三项评分待定 |
| 项目讲解与答辩练习 | G0素材、G1真实首评、G2负责人定稿、G3材料→三轮→复盘→重答、G4部署和部分真机已交付；PR #124–#127已合入 | #113设计与#114实现票已按自身判据关闭；#111/#112/#115保留人类验收。G4维护者8例与AI复核不代表学习效果；第二位人类评审、评价边界、真机返回手势等仍缺 |
| CI、文档交付、客户端超时 | PR #129已合入：axios 0.34.0、75秒兜底、G5素材；本轮再修「未跟踪目标被放过」并更正旧30秒材料，有先红后绿测试。10-17收尾另提交网络类失败可读文案与验收脚本「等终态/网络阻断记skipped」修正 | 本地/CI不证明真机兜底；迟到结果由已结束Promise丢弃，复用既有失败态；10-08开发者工具22项通过+1项因本机网络skipped（realDevice=false），10-17未重跑 |
| 云端 | 前轮收尾时ai回读20/20属于历史快照；当前实读PR #131运行代码a1a156e的22文件，与其部署归档22/22一致，见[当前云版复核](evidence/department-heldout-2026-10-03/cloud-version-review.json)；维护者用量可读 | 回读时与当时本地主线有7项根文件差异（含2新增），现PR #131已合入；部门RAG/语料一致，本轮不部署；timetable/newsSync见前轮证据，函数部署/触发器/定时实际执行分别核对 |
| 云端只读核查 | 资讯10条，第一页10条、第二页0条，无重复id；旧课表list成功51门；sync_state普通客户端拒读 | 不证明真实多页、定时执行或整份替换。此次未写课表、设置或公共资讯数据 |
| 10-08与P6材料 | [校长审核材料](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/principal-2026-10-08/README.md)的16页PPT/PDF定稿为v6.5并冻结；3分54秒v7代码动画覆盖12项功能，配套源码、字幕、试听与讲稿，49项本地演示检查通过，见[验证](https://github.com/Iskuyal/lingnan-xiaozhan/blob/864565f16691f0117b69b268433e1a998665b123/docs/competition/principal-2026-10-08/validation-v7.md)；另有2026-10-10的v8镜头推近动画候选（自审，待负责人评审，未取代v7）；七项作品说明内部稿及源码审查包准备见收尾记录；G5三份参考素材已挂索引 | 正式名称、团队字段、历史成果、最终真机录屏、学校授权与提交回执未完成；材料为合成数据与固定业务AI响应的代码复现，配音生成使用线上语音服务，不能替代小程序、云端或模型验收；e项真实截图与最终视频须按新UI重做（见下行） |
| 全流程UI（57屏设计 + 原生实现） | [57屏设计提案](design/lingnan-ui-2026/README.md)随PR #136合入`main@fbb1b5b`，负责人已确认为实现依据；16条在用页面的原生WXML/WXSS重写随[PR #139](https://github.com/Iskuyal/wx-match/pull/139)合入`main@a35ec6c`，767项本机测试、390px模拟器10项离线交互与320px浏览器辅助8画面见[实现证据](evidence/lingnan-ui-2026-10-17/README.md) | 设计图与离线截图不是真机、读屏、系统字号或模型验收；320px原生与真机未取得；Figma 44屏初稿、盾形校徽同步与远端原型复核未完成（#135）；e项真实截图与最终视频须按新UI重做 |
| 失物招领 | 非 AI 基线和已有修复保留 | 11-26 已确定受控体验方向，新的设计、测试云部署和真机交接待验 |

## 2026-10-17 收尾

负责人要求「项目收尾」，范围为收尾整合、不写新 UI。本轮完成：本地主线同步到 `fbb1b5b`；提交 2026-10-08 遗留未提交的两处修复（网络类失败可读文案、`verify:wechat` 等终态与网络阻断记 skipped）；合入已确认的 57 屏设计稿（PR #136）；归档 9 月未跟踪的 Ticket 12 与云配置向导；更新状态、待办、票据索引、P6 票据与提交清单。本地 `npm run typecheck`、`npm test` 758/758、`npm run docs:check` 全部通过；开发者工具验收沿用 10-08 产物（22 项通过、1 项因本机代理中断 TLS 记 skipped、`realDevice:false`），本轮未重跑、无真机。详见[收尾记录](evidence/agent-closeout-2026-10-17/README.md)。

未随收尾完成：**Issue #137 的 57 屏 UI 重写尚未开始**（`ready-for-agent`，实现后 e 项截图与最终视频需重做）；#135 的 Figma 同步仍受额度限制；正式作品名称、团队字段、校内收口时间、最终真机录屏、学校授权与提交回执仍待负责人；模型效果/时延、旧费用核账、真实学生样本与人类评审等既有缺口不变。

## 配置、数据与人工边界

本轮真实AI返回 `safety.provider=openai`，属于第三方审核，不能称为默认微信配置的效果。个人日上限默认30，本轮只读实际为60、已用35/余25，未调额；它与微信内容安全日配额是不同边界；现场演示配置由负责人确认，不自动调额或关闭审核。服务器金额是配置单价估算，未代替第三方账单核对。

课表/设置/图片归属已获负责人确认，但服务端独立安全边界及当前版本证据按各自判据核对。真实学生样本仍为0；数据接收方、保存期限、完整删除流程和学校许可见[数据使用说明](product/data-usage.md)，公开招募不在本次任务范围。

`xlsx-cdn-probe`仍在10-03云函数列表，属于一次性探针；当前CLI没有删除子命令，需负责人在控制台清理。不得把业务函数Active或源码合入当作赛事提交、正式上线或学校授权。

## 历史证据入口

[人工验收确认](testing/manual-acceptance.md) · [G0素材](evidence/project-defense-g0/README.md) · [G1首评](evidence/project-defense-g1/README.md) · [G3实现](evidence/project-defense-g3/README.md) · [G4部署与真机](evidence/project-defense-g4/README.md) · [G5素材及前轮缺口](evidence/project-defense-g5/README.md) · [升学旧轮次](evidence/advancement-model/README.md) · [9月云端复测](evidence/cloud-recheck/README.md)。历史数字和当时配置保留，不作为自动更新的当前结论。

## 升学优化后的恢复关口（2026-10-03）

跨主题检索、完整原句/引用绑定、服务端题面范围、空响应费用保留、多带并发用量与薪酬守门已修复并部署；当前运行代码a1a156e，最终PR文档另计。B原首评与本轮回归分开保存。C新冻14题首次本地守门5/6，修后只算回归，不宣称新的独立效果。六条历史本轮模型上屏回答逐句有据（含重复/跨版本），最终版本尚无新增真实答案。

旧4条空响应丢usage的真实费用须负责人核账；600→1200token方案等待明确决定，当前仍600，模型/云环境未改。发现漏计后0次新增真实模型调用；本轮最终模拟器6项全部mock，个人日计数仍35。真实独立题、最终真实端上及真机和8秒门槛继续保留未通过。详见[优化证据](evidence/advancement-optimization-2026-10-03/README.md)和[恢复提示词](tasks/advancement-model-prompt.md)。

## 部门新题评测准备（2026-10-03）

新冻结14题覆盖基础、标题、角色未知、细节/最新进度未知与无命中，旧题库不改；采集器与产品返回解析、75秒超时语义一致，独立审查整改复核完成。真实业务请求0次，不能声称新独立效果、真机或人类评审。当时回读的云端为PR #131记账修复版（现已合入主线），与新下载22/22一致，RAG/语料与本地主线一致；本轮不部署回退。前轮4条空响应历史费用核账确认尚缺，日余25不解除停止。详见[新题冻结与恢复关口](evidence/department-heldout-2026-10-03/README.md)。
