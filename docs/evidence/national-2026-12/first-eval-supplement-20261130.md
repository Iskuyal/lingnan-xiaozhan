# 国赛阶段 2 · 批次 2 首评补充执行（2026-11-30）

承接 [11-29 首评](first-eval-results-20261129.md)。日限额恢复（`remaining 60`）后补跑升学剩余题与课表助手，并于当日晚间对本轮产物及执行器代码完成逐项复审与本地修正。

## 结论速览

| 场景 | 计划 | 实际 | 结果 | 判定 |
| --- | --- | --- | --- | --- |
| C2 课表截图 vision | 6 张 | **3 张原图 3/3** | 12 门课样本字段准确率 **100.00%**（低清 3 张未跑） | ✅ 达标（≥90%） |
| C3 部门问答 | 14 题 | **11-29 原批次作废** | 执行器漏传产品 `system` 与守卫，仅 6 道动态题命中、其余 8 题编造（含「山东大学」） | ❌ 原批次作废，执行器已修待重跑 |
| C3 升学问答 | 10 事实 + 4 守门 | **事实 9/10 通过**（守门 4 题未跑） | f01–f08、f10 逐题核对准确；端到端 ≤8 秒 **0/9**（wallMs 12.0s–24.1s，服务端 P50 14.2s / P95 22.4s） | ⚠️ 事实达标（90% ≥ 80%），时延硬线未达标；f09 已定案保持现状 |
| C3 课表助手 | 12 题 | **11-30 原批次非产品闭环** | 执行器手写自然语言提示词，未走产品 JSON 协议与确认写入链路 | ❌ 原批次不作产品闭环首评，执行器已修待重跑 |

**本轮费用**：0.009030 元（当月累计 0.093503 元 / 上限 50）。日限额用 19 次，余 41。

---

## 1. 升学 10 题（事实 9/10 通过，端到端 8 秒硬线 0/9 未达标）

三轮合并（首轮额度止损 → 补跑 → 修 `maxTokens` 再补跑），同题以最后跑成者为准；4 道守门题（g01–g04）本轮未执行。

| 题号 | 结果 | 端到端 wallMs | 服务端 elapsedMs | 说明 |
| --- | --- | --- | --- | --- |
| f01–f08 | ✅ 8 题通过 | 12,044–24,082 | 11,003–22,363 | 引用校验通过且人工逐题核对原文与关键字段准确 |
| f09 | ❌ `invalid_request` | 2,415 | 423 | **守门规则拒答**，已定案保持现状，见 1.3 |
| f10 | ✅ 通过 | 15,660 | 13,636 | 引用校验通过且人工逐题核对原文与日期准确 |

服务端 P50 14,214ms / P95 22,363ms（客户端端到端 wallMs 范围 12,044ms–24,082ms），**端到端 ≤8 秒硬线达标数 0/9**，如实记为**时延硬线未达标**（主因是每次调用含两次第三方内容安全审核与模型生成，当前通道无法在 8 秒内完成）。本场景费用 0.001481 元。

### 1.1 `maxTokens` 配置变更登记与对齐说明

1. 冻结题集 [advancement-questions.json](advancement-questions.json) 标注的 `maxTokens: 600` 沿用自早于 2026-10-30 线上升级的历史口径，当前模型 reasoning 会耗尽 600 token 额度导致正文为空（`finish_reason=length`、`content` 为空），f05、f07 首轮因此失败。
2. 真实生产客户端 `miniprogram/services/advancement/model.ts` 已于 2026-10-30 将 `ADVANCEMENT_MAX_TOKENS` 定为 `1200`。
3. 11-30 补跑 f05、f07 时执行器曾临时使用 `2048`；复查确认 f05 实际 `completionTokens=596`、f07 实际 `completionTokens=541`，均在生产 `1200` 上限之内。
4. 审查后已将 `scripts/eval-national-questions.cjs` 改回直接读取生产常量 `ADVANCEMENT_MAX_TOKENS`（`1200`），避免评测输出上限高于线上配置。

### 1.2 升学事实题机判漏洞已修复

原执行器 `machineVerdict` 将升学事实题判为 `verified || refused`，与题集 `judgeRules.fact`（「原文降级、拒答、未调用不计正确」）冲突。本轮 9 道通过题均满足 `verified === true && refused === false`，未污染已有结论；审查后已将机判修正为 `verified && !refused` 并补齐回归测试。

### 1.3 f09 未通过：产品规则与语料冲突（已定案保持现状）

`miniprogram/services/advancement/index.ts`（经 `scripts/build.mjs` 复制打包为云函数 `dist/cloudfunctions/ai/advancement-query.js`）中的 `OUT_OF_SCOPE` 把「分数线」列为「语料明确不含的数据」，命中即拒答：

```ts
{ word: '分数线', kind: '录取分数线' },
```

但语料 `gd-zsb-2026#admission` **确实收录了**这段原文：

> 普通专升本招生由省招生委员会办公室……按考生类别、专业基础课**分别划定**三科总分和
> 专业综合课**两条最低控制分数线**。……按院校专业组计划 **1:1 比例**从高到低投档……

f09 问的正是「划定哪两条线、投档比例多少」——**语料有答案，但被关键词规则拦下**。

**已定案**：保持现状，不修改 `miniprogram/services/advancement/index.ts` 的 `OUT_OF_SCOPE` 越界保护，保留既有「宁可拒答也不冒险放行具体分数线数值」的保守边界；本轮升学事实题按 **9/10（90%，仍 ≥80% 事实硬线）** 归档，无需重部署云函数。

---

## 2. vision 课表截图（沿用 11-29 原图结果）

3 张原图 3/3 成功、252/252 字段全对、P50 38.2s / P95 38.8s、0.008030 元。详见[首评结果](first-eval-results-20261129.md) 第 2 节。

样本规模为 **12 门课**（`AI_MAX_TOKENS` 硬钳 8192、云函数 60 秒上限，整表 72 门实测需 88.3 秒）；同组 3 张低清图未跑。`usage-before-vision.json` 已恢复为 11-29 原始基线，不以 11-30 用量覆写历史快照。

---

## 3. 部门问答 14 题（11-29 原批次作废，执行器已修待重跑）

### 3.1 审查发现的执行器失真问题

原 `scripts/eval-national-questions.cjs` 组装部门请求时仅传了裸问题 `{ action: 'chat', feature: 'department-qa', messages: [...] }`：

1. **漏传产品 `system`**：未调用 `miniprogram/pages/departments/qa.ts` 的 `qaChatEvent`，随包已核实部门基础资料与「官网未公布」防编造纪律均未进提示词；服务端 `cloudfunctions/ai/index.ts` 只对动态类问题追加检索，非动态题只收到 39–46 token。
2. **未走客户端守卫 `guardTurn`**：原始产物 `artifacts/verify/national-department-first-eval.json` 中，仅 6 道动态题答对核心事实，其余 **8 题失真编造**：
   - f02 将校学生会五大部门编成「办公室、宣传部、学习部、生活部、文体部」（资料为权益部、文娱部、器材部、体育部、学创部）；
   - f03 将社团管理部下设部门编成「办公室、活动部、宣传部」（资料为策划部、秘书部、宣传部）；
   - f14 将青年志愿者联合会答成「山东大学青年志愿者联合会（济南六校区 + 青岛校区）」（资料为广州校区、清远校区）；
   - f04 因缺基础资料把官网已公布的成立时间与宣秘团、督勤部误答成「官网未公布」。

上述结果已违反 `unsupportedDisplay === 0` 硬线，**11-29 部门 14 题原批次作废，不再作为人工复核或达标依据**。

### 3.2 已完成的执行器修复

`scripts/eval-national-questions.cjs` 已修正为复用编译后的产品模块 `dist/pages/departments/qa.js`：
- 事件组装调用 `qa.qaChatEvent([{ role: 'user', text }])`，与小程序端同源注入完整组织语料与防编造系统提示词；
- `runScene` 对成功返回补跑 `qa.guardTurn(...)`，落盘 `rawCitations` 与 `displayTurn`。
- `usage-before-department.json` 已恢复为 11-29 基线；重跑前须先重新探测当日 `usage` 快照。

---

## 4. 课表助手 12 题（11-30 原批次非产品闭环，执行器已修待重跑）

### 4.1 审查发现的协议偏离问题

11-30 原始采集（`artifacts/verify/national-timetable-first-eval.json`）中，执行器手写了自然语言提示词并硬设 `maxTokens: 800`，绕开了真实产品在 `miniprogram/services/timetable/assistant.ts` 与 `miniprogram/pages/timetable/index.ts` 的实现：

1. **未走 JSON 协议与解析校验**：真实产品要求模型输出严格 JSON（`query` / `clarify` / `change` / `out_of_scope`）并经 `parseAssistantReply` 校验后才弹窗确认写入；原批次 t05–t09 全返回自然语言并让用户去教务系统操作，无法验证「确认前不变、确认后写入一致、撤销恢复」。
2. **t07 删除契约冲突**：真实产品 `assistant.ts` 明确只支持 `add` 与 `update`，删除课程走 `out_of_scope` 并引导到课表列表操作；原手写提示词允许删除，导致 t07 生成了与产品规则相反的删除提案。
3. **t11 调用路径说明**：原题集预期写明「不调用模型」，原执行器仍直接发云调用（真实产品目前同样经对话送模型返回 `out_of_scope`）。
4. **时延记录**：11-30 该次裸对话 12 题端到端全部超过 8 秒（服务端 P50 15,110ms / P95 32,315ms），主因是两次第三方内容安全审核（各约 3–6 秒）加模型生成（3–8 秒）；8 秒是升学问答硬线，不适用课表助手，此处如实留存观测值，不宣称达标也不宣称失败。

仅就纯文本回答内容看，原批次 t01–t04 查询、t08–t09 周次范围说明、t10 追问、t11–t12 拒答文本均未见编造，但**该批次不能当作课表助手产品闭环首评**。

### 4.2 已完成的执行器修复

`scripts/eval-national-questions.cjs` 已修正为复用编译后的产品模块 `dist/services/timetable/assistant.js` 与 `dist/services/ai.js`：
- `timetableEvent` 改用 `ta.buildSystemPrompt(courses, semester, currentWeek, 20)` 与 `ai.chatMessages(...)`，移除自定义 `maxTokens: 800`；
- `machineVerdict` 改用 `ta.parseAssistantReply` 与 `ta.summarizeChange` 按题型校验 JSON 协议、`courseId` 命中快照与字段变更（`t07` 按真实产品 `out_of_scope` 契约校验）。

---

## 5. 费用与限额

| 项 | 数值 |
| --- | --- |
| 当月累计 calls | **358** |
| 当月累计成本 | **0.093503 元**（上限 50，告警线 40） |
| 11-30 实际新增 | 约 52 次调用 / 0.009030 元（注：审查修复未再新增云调用） |
| 11-30 日限额快照 | 60，11-30 当日已用 19、余 41（重跑前需刷新当日快照） |
| 内容安全 | `openai` 第三方审核，**未消耗**微信 `msgSecCheck` 配额 |

---

## 6. 已定案项与待办清单

### 已定案项

- **f09 保持现状**：保留 `miniprogram/services/advancement/index.ts` 的 `OUT_OF_SCOPE` 越界保护，升学事实按 **9/10（90%）** 归档，不改代码、不重部署云函数。
- **升学 9 道通过题已完成事实核对**：f01–f08、f10 均与语料原文及预期答案核对一致；8 秒端到端硬线 **0/9 未达标**已如实入账；4 道守门题 g01–g04 未执行，待确认是否补跑。

### 待重跑与后续复核清单

1. **刷新当日用量快照**：更新 `usage-before-department.json` 与 `usage-before-timetable.json` 后执行 `npm run check:national`。
2. **重跑部门 14 题**（使用已修复的执行器）：核对 `displayTurn` 与 `rows[].answerText`，完成 `supportedAnswer` / `missingExplained` / `unsupportedDisplay` 人工打分（**`unsupportedDisplay === 0` 为硬线**）。
3. **重跑课表助手 12 题**（使用已修复的执行器）：核对 `parsedReply` 的 JSON 协议命中与 `query` / `change` / `scoped` / `clarify` / `out_of_scope` 语义，并在小程序端/模拟器确认写入与撤销链路。
4. **受限边界不变**：多微信号真机双账号并发交接仍为受限未验。

## 7. 产物位置（`artifacts/` 已 gitignore，不入库）

- `artifacts/verify/national-advancement-final.json` — 升学 10 题三轮合并结果（9/10 事实准确；8 秒硬线 0/9 未达标）
- `artifacts/verify/national-department-first-eval.json` — 11-29 部门 14 题作废原始记录（执行器缺 `system` 致 8 题编造，待重跑）
- `artifacts/verify/national-timetable-first-eval.json` — 11-30 课表助手 12 题裸对话原始记录（非产品 JSON 闭环，待重跑）
- `artifacts/verify/national-vision-first-eval.json` — vision 3 张原图逐字段（100% 达标）
- `artifacts/verify/usage-final2.json` — 11-30 结算用量
