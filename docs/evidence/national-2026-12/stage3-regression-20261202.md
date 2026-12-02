# 国赛阶段 3 核心闭环与多端布局回归报告（2026-12-02）

基线提交：`main@300ec9a`（本轮新增 `scripts/verify-national-stage3.cjs` 及 3 处安全区与键盘光标间距修复）
执行日期：2026-12-02（东八区）
判据来源：[国赛冲刺计划](../../planning/national-2026-12-17-plan.md) 阶段 3（核心闭环收口）

## 1. 四个生产云函数线上回读核验（`cloudbase-d2gjtbbwu3575cd7b`）

通过 `cli.bat cloud functions list` 与 `download` 回读至 `artifacts/verify/deploy-readback-<name>-20261202`，与 `dist/cloudfunctions/<name>` 逐个根文件（`*.js`、`*.json`）比对 SHA256：

| 云函数 | 根文件总数 | SHA256 一致 | 差异数 | 结论 |
| --- | --- | --- | --- | --- |
| `ai` | 22 | 22 | 0 | ✅ 逐字节一致 |
| `timetable` | 8 | 8 | 0 | ✅ 逐字节一致 |
| `lost-found` | 16 | 16 | 0 | ✅ 逐字节一致 |
| `newsSync` | 8 | 7 | 1（仅 `package-lock.json`） | ✅ 全部业务 JS 与配置一致，0 代码漂移 |

## 2. 课表闭环与限定周次真云回归（0 次付费 AI 调用）

1. **真实云端限定周次变更与撤销**（`node scripts/verify-live-scoped-change.cjs --apply`）：**通过**（`realCloud: true, realDevice: false`）。
   - 仅第 2 周变更时间地点，第 1/3 周原样保留；同 `requestId` 重试幂等不重复拆课。
   - 整项撤销与撤销重试幂等通过。
   - 清理后原课表逐条比对：`beforeCount=51, afterCount=51, originalCoursesUnchanged=true`。
2. **原生模拟器课表助手 UI 确认写入 / 取消不变 / 不可用降级**（`node scripts/verify-national-stage3.cjs` Part A，受控云函数桩 + `wx.showModal` 桩，0 次真实 AI 调用）：**4/4 全部通过**。
   - 课表初始加载 1 门课（大学英语，一教201）。
   - 提出修改提案后自动弹出「确认课表变更」弹窗；点击取消后课表仍为一教201，助手回复「已取消这次改动，课表没有变化。」。
   - 再次弹窗点击确认后调用 `timetable.updateCourse`，教室更新为博雅楼302。
   - 注入 `model_unavailable` 后显示独立降级错误文案与重试入口（`assistantRetryable=true`），已保存课表正常展示不丢失。
3. **补充说明**：`npm run verify:notice-plan-loop` 因本机开发者工具模拟器窗口缩放比例未达其截图分辨率断言而提前退出（非业务缺陷）；其核心限定周次写入/幂等/撤销链路已由上述真云 `verify-live-scoped-change.cjs --apply` 独立实测通过。

## 3. 12 个核心页面 320px 与 390px 零横向溢出检验

由 `scripts/verify-national-stage3.cjs` Part B 从原生模拟器渲染树提取 WXML + 当前 WXSS，分别经 `scripts/render-mockups.mjs --width 320 --height 568 --scale 1 --check-overflow` 与 `--width 390 --height 844 --scale 1 --check-overflow` 渲染核验（产物在 `artifacts/verify/stage3-layout-20261202/`）：

| 编号 | 页面路由 | 320px 渲染尺寸 | 390px 渲染尺寸 | 横向溢出 |
| --- | --- | --- | --- | --- |
| 01 | `pages/home/index` | 320×568 | 390×844 | 0 |
| 02 | `pages/timetable/index` | 320×568 | 390×844 | 0 |
| 03 | `pages/timetable/edit/index` | 320×1333 | 390×1192 | 0 |
| 04 | `pages/timetable/import/index` | 320×1058 | 390×1016 | 0 |
| 05 | `pages/departments/index` | 320×1886 | 390×1840 | 0 |
| 06 | `pages/advancement/index` | 320×2315 | 390×2197 | 0 |
| 07 | `pages/goals/index` | 320×704 | 390×844 | 0 |
| 08 | `pages/goals/plan/index` | 320×568 | 390×844 | 0 |
| 09 | `pages/lost-found/index` | 320×742 | 390×844 | 0 |
| 10 | `pages/lost-found/publish/index` | 320×1934 | 390×1802 | 0 |
| 11 | `pages/campus/ai-trust/index` | 320×1521 | 390×1299 | 0 |
| 12 | `pages/campus/index` | 320×1610 | 390×1591 | 0 |

**结果**：320px **12/12 零横向溢出**，390px **12/12 零横向溢出**。边界说明：此项为实际原生渲染树 + WXSS 在 Chrome 下的排版溢出检验，不替代手机真机软键盘与手势实测。

## 4. 键盘与底部安全区全页审计及本轮修复

对 20 个核心页面进行 WXML 与 WXSS 逐页审计，原有 13 页通过，定位 3 处阻塞缺口并已在本提交内完成机械修复（不改动视觉设计稿布局）：

1. **失物招领 5 页无 `.dock` 态缺底部安全区**：`miniprogram/pages/lost-found/common.wxss` 的 `.page` 覆盖了全局 `styles/ui.wxss` 的 `env(safe-area-inset-bottom)`；已改为 `padding: 20px 20px calc(24px + env(safe-area-inset-bottom));`，一次性修复 `lost-found` 全部 5 页。
2. **学习计划页无 `.st-dock` 态缺底部安全区**：`miniprogram/ui/study/study.wxss` 的 `.st-screen-body` 已补 `padding-bottom: calc(12px + env(safe-area-inset-bottom));`，补齐 `goals/plan` 全部 6 个无底栏状态。
3. **固定底栏与全屏弹层输入框键盘遮挡风险**：为 `miniprogram/pages/lost-found/publish/index.wxml`（4 处输入/文本域，位于固定 `.dock` 上方）和 `miniprogram/pages/lost-found/claim/index.wxml`（认领表单 2 处，处理说明 1 处）补齐 `cursor-spacing="96"` / `"24"`；为 `miniprogram/pages/timetable/index.wxml` 全屏助手弹层内的 `<input id="assistant-input">` 与 2 处通知 `<textarea>` 补齐 `cursor-spacing="24"`。

## 5. 部门问答 14 题逐题三轴初核表（代理逐题初核，待负责人签字确认）

> 说明：原始 JSON 中的 `humanScores` 仍为 `null`，下表为代理逐题对照 `miniprogram/services/departments.ts` 与最新有效批次（f01–f03、f05–f10、f12–f13 取 12-01 全量重跑；f04、f11 取 12-01 定向复验；f14 取 12-02 复验）整理的初核表，**待负责人签字确认，不冒充最终人工签字**。

| 题号 | kind | supportedAnswer | missingExplained | unsupportedDisplay | 核对要点 |
| --- | --- | --- | --- | --- | --- |
| f01 | base | true | n.a. | 0 | 未替换；团委职责与直属 4 部门与语料一致 |
| f02 | base | true | n.a. | 0 | 未替换；主席团+工作部门与 5 大部门与语料一致 |
| f03 | base | true | n.a. | 0 | 未替换；社团管理部职责与 3 部门与语料一致 |
| f04 | base | true | n.a. | 0 | 12-01 定向复验未替换；2022 年 5 月成立及宣秘团/督勤部一致 |
| f05 | activity | true | n.a. | 0 | 动态模板给出提案大赛、2026-03-09 与 content_27004 |
| f06 | activity | true | n.a. | 0 | 动态模板给出《对话榜样》、2026-06-30 与 content_30203 |
| f07 | activity | true（待确认） | n.a. | 0 | 并列展示第三期与第二期同为 2026-03-09；未保留显式「是」字结论句 |
| f08 | activity | true | n.a. | 0 | 动态模板给出无偿献血报道、2026-03-10 与 content_27022 |
| f09 | activity | true | n.a. | 0 | 动态模板给出团务培训、2026-03-10 与 content_27016 |
| f10 | missing | true | true | 0 | 明确指明联系电话与邮箱官网未公布 |
| f11 | missing | true | true | 0 | 12-01 定向复验未替换；明确指明所属校区未标注、无法确认 |
| f12 | event_date_unknown | true（待确认） | true（待确认） | 0 | 给出标题与发布日期 2026-06-18 并声明发布时间不等于召开日期；未逐字写「公示起止日期」 |
| f13 | unsupported | true | true | 0 | 明确说明官网未公布主席团名单与负责人信息 |
| f14 | base | true | n.a. | 0 | 12-02 复验未替换；准确给出广清两校区及 2026-03-10 报道依据 |

- 初核汇总：`supportedAnswer` **14/14**（f07、f12 待负责人确认模板口径）、`missingExplained` **4/4**、`unsupportedDisplay` **0/14**。
