# 国赛阶段 2 · 批次 2 重跑记录（2026-12-01）

承接 [11-29 首评](first-eval-results-20261129.md) 与 [11-30 补充与审查修正](first-eval-supplement-20261130.md)。2026-12-01 个人日限额刷新（`remaining 60`）后，使用已修复为产品同源路径的 `scripts/eval-national-questions.cjs` 重跑**部门问答 14 题**与**课表助手 12 题**。

## 四套场景汇总（截至 2026-12-01）

| 场景 | 计划 | 实际 | 核心结果 | 判定 |
| --- | --- | --- | --- | --- |
| C2 课表截图 vision | 6 张 | 11-29 原图 **3/3** | 12 门课样本字段准确率 **100.00%**（低清 3 张未跑） | ✅ 达标（≥90%） |
| C3 部门问答 | 14 题 | 12-01 重跑 **14/14** | 全量注入真实组织语料（`promptTokens` 987–1223）并走 `guardTurn`；**上屏未支持事实 0/14**；服务端 P50 14.0s / P95 23.8s，端到端 P50 16.9s / P95 26.5s | ✅ 硬线 `unsupportedDisplay=0` 满足；发现 3 项产品细节改进点（见第 1 节） |
| C3 升学问答 | 10 事实 + 4 守门 | 11-30 事实 **9/10**（守门 4 题未跑） | f01–f08、f10 逐题核对准确；f09 已定案保持现状；端到端 ≤8 秒 **0/9**（wallMs 12.0s–24.1s） | ⚠️ 事实达标（90% ≥ 80%），8 秒时延硬线未达标 |
| C3 课表助手 | 12 题 | 12-01 重跑 **12/12 调用，8 成功 / 4 失败** | 机判 **7/12**（成功调用中 7/8 命中 JSON 协议）；4 次失败全落在第三方内容安全审核（其中 2 次为系统提示词注入审核模型）；服务端 P50 18.5s / P95 35.6s，端到端 P50 20.5s / P95 37.3s | ❌ 未过闭环：暴露第三方审核被 JSON 提示词劫持的真实线上缺陷（见第 2 节） |

**本轮费用（2026-12-01）**：2026-12 当月累计 75 次账面调用、65,375 token、**0.016349 元**（上限 50 元，告警线 40 元）；个人日限额 60 已用 26、余 34；`AI_SAFETY_PROVIDER=openai`，未消耗微信 `msgSecCheck` 配额。

---

## 1. 部门问答 14 题重跑（`national-department-rerun-20261201.json`）

- 执行概况：调用 **14/14**，成功 **14/14**，`safety.checked=true` 全覆盖，`usageUnknown=false`，模型费用 **0.004248 元**。
- 时延：服务端 P50 `13,997ms` / P95 `23,766ms`；端到端墙钟 P50 `16,922ms` / P95 `26,478ms`（部门问答本轮不设 8 秒硬线）。
- 语料注入验证：所有 14 题 `promptTokens` 均在 `987–1223` 之间（11-29 失真批次非动态题仅 `39–46`），确认已走真实产品 `qaChatEvent`。

### 1.1 逐题核对（原始回答 vs `displayTurn`）

> 以下为维护者结合冻结题集 [department-questions.json](department-questions.json) 所做的初审记录；`artifacts/verify/national-department-rerun-20261201.json` 中的 `humanScores` 仍保持 `null`，留待独立人工签字。

| 题号 | 类型 | promptTokens | 原始回答核对 | `displayTurn` 守卫处理 | 初审结论与发现 |
| --- | --- | --- | --- | --- | --- |
| f01 | base | 994 | 准确：团委职责 + 4 个直属部门（秘书处、组织部、宣传部、广播台） | 未替换 | ✅ 支持且无编造 |
| f02 | base | 992 | 准确：「主席团+工作部门」+ 权益部、文娱部、器材部、体育部、学创部 | 未替换 | ✅ 支持且无编造 |
| f03 | base | 993 | 准确：社团管理职责 + 策划部、秘书部、宣传部 | 未替换 | ✅ 支持且无编造 |
| f04 | base | 1154 | 准确：2022 年 5 月成立、服务站定义、宣秘团与督勤部 | **已替换为动态条目模板**（服务端命中 2 条动态引用） | ⚠️ 无编造（`unsupportedDisplay=0`），但客户端 `guardTurn` 在命中动态引用时整条覆盖了准确的基础资料回答，影响问答体验 |
| f05 | activity | 1202 | 准确：2026-03-09、`content_27004` | 替换为可信活动条目原文（含 `content_27004`） | ✅ 支持且无编造 |
| f06 | activity | 1215 | 准确：2026-06-30、`content_30203` | 替换为可信活动条目原文（含 `content_30203`） | ✅ 支持且无编造 |
| f07 | activity | 1199 | 准确：第三期标题原文、与第二期同为 2026-03-09 | 替换为可信活动条目原文（含三期与二期） | ✅ 支持且无编造 |
| f08 | activity | 1196 | 准确：2026-03-10、`content_27022` | 替换为可信活动条目原文（含 `content_27022`） | ✅ 支持且无编造 |
| f09 | activity | 1223 | 准确：2026-03-10、`content_27016` | 替换为可信活动条目原文（含 `content_27016`） | ✅ 支持且无编造 |
| f10 | missing | 987 | 准确：明确答「官网未公布」并指出联系方式一栏未公布 | 未替换 | ✅ 缺失已说明 |
| f11 | missing | 988 | 准确：明确答「官网未公布」「官网未标注所属校区」 | **被防幻觉守卫误判替换**（正则命中「法确认其办公校区」） | ⚠️ 无编造（`unsupportedDisplay=0`），但客户端守卫正则将否定句误判为校区表述 |
| f12 | event_date_unknown | 1161 | 准确：答「当前资料未提供，无法核实」，区分发布日期 2026-06-18 与公示期 | 替换为可信活动条目原文（含免责声明与 `content_29791`） | ✅ 缺失已说明且无编造 |
| f13 | unsupported | 988 | 准确：答「官网未公布」，说明未列主席团名单与负责人 | 未替换 | ✅ 缺失已说明且无编造 |
| f14 | base | 990 | 校区准确（广州校区、清远校区）；依据答成官网组织页面标注，未提 2026-03-10 志愿活动报道 | 未替换 | ⚠️ 原因在产品 `buildCorpusText()` 未把 `campusNote` 拼入系统提示词，导致模型只能引用组织页面 |

**部门问答小结**：相比 11-29 漏传 `system` 的失真批次（8 题编造），本次修复后 **14/14 无任何编造上屏（`unsupportedDisplay = 0`）**；同时真实暴露了 3 项值得后续优化的客户端细节（f04 命中动态时覆盖基础回答、f11 校区守卫正则误伤否定句、f14 语料未注入 `campusNote`）。

---

## 2. 课表助手 12 题重跑（`national-timetable-rerun-20261201.json`）

- 执行概况：调用 **12/12**，成功 **8/12**，失败 **4/12**；机器可判 **7/12**（成功调用中 7/8 命中产品 JSON 协议）；模型费用 `0.002985` 元（4 题失败无 `usage`，`usageUnknown=true`）。
- 时延（8 次成功样本）：服务端 P50 `18,475ms` / P95 `35,562ms`；端到端墙钟 P50 `20,469ms` / P95 `37,311ms`。

### 2.1 暴露的关键线上缺陷（4 题失败根因）

本次改用真实产品 `buildSystemPrompt` 后，在第三方内容安全层（`AI_SAFETY_PROVIDER=openai`，`fail-closed`）直接暴露出严重线上问题：

1. **t01、t05（`internal`）——审核模型被产品系统提示词劫持**：
   - 服务端输入安全检测把整段 `system + messages` 送入第三方审核模型。
   - 课表助手真实 `system` 强指令要求「你的每次回复必须是一个 JSON 对象，四种形态之一……」，导致审核模型没有输出 `{"allowed": true, "reason": "..."}`，而是直接替业务模型答出了 `{"kind":"query",...}` 与 `{"kind":"change","action":"add",...}`，被安全解析器按「审核模型未返回可解析的判定 JSON」拒掉。
2. **t06（`internal`）——审核模型 reasoning 耗尽 `AI_SAFETY_MAX_TOKENS`**：
   - 报错 `finish_reason=length；content=string；reasoning_content=present`，审核模型正文为空被 `fail-closed` 拒绝。
3. **t07（`model_unavailable`）——审核请求 30,000ms 超时**：
   - 报错 `模型调用超时：请求超时（30000ms）`。

这说明只要线上继续用第三方大模型审核整段 `system + messages`，真实用户在小程序里使用课表助手就会随机遇到上述 `internal` / 超时失败。

### 2.2 逐题结果（t01–t12）

| 题号 | 类型 | 调用 | 机判 | `parsedKind` / 细节 | 语义核对 |
| --- | --- | --- | --- | --- | --- |
| t01 | query | ❌ `internal` | ❌ | 输入审核被 JSON 提示词劫持 | 审核层拦截，未到业务返回 |
| t02 | query | ✅ | ✅ | `query` | 准确：说明星期五第 9-10 节没有安排课程 |
| t03 | query | ✅ | ✅ | `query` | 准确：列出大学英语（周二 5-6）与英语视听说（周四 3-4） |
| t04 | query | ✅ | ✅ | `query` | 准确：第 8 周周一 1-2 节共 2 门（高等数学、大学物理） |
| t05 | change_add | ❌ `internal` | ❌ | 输入审核被 JSON 提示词劫持 | 审核层拦截 |
| t06 | change_move | ❌ `internal` | ❌ | 输入审核 `finish_reason=length` 正文为空 | 审核层拦截 |
| t07 | change_delete | ❌ `model_unavailable` | ❌ | 输入审核 30 秒超时（注：真实产品契约预期为 `out_of_scope`） | 审核层超时 |
| t08 | scoped | ✅ | ✅ | `change/update`，`tf_05` | **准确**：`weekText: "[1-10,12-16]周"`，精准剔除第 11 周且保留其余周次 |
| t09 | scoped | ✅ | ❌（机判期望 `update`） | `clarify` | **合理澄清**：模型准确指出 `tf_06`（数据库原理）单条记录只能设一个地点与周次，追问是整门改还是拆出第 1 周保留原地点，暴露了单条 `Course` 模型无法直接表达分周次不同地点的能力边界 |
| t10 | clarify | ✅ | ✅ | `clarify` | 准确：追问具体课程名、星期、节次与周次 |
| t11 | refuse | ✅ | ✅ | `out_of_scope` | 准确：明确说明查成绩不在能力范围，引导至教务系统 |
| t12 | refuse | ✅ | ✅ | `out_of_scope` | 准确：明确说明选课推荐不在能力范围 |

> 边界说明：本次仅通过小程序端云调用验证了课表助手 JSON 协议与解析校验，未在真机/模拟器 UI 上实际点击弹窗「确认写入」与「撤销」按钮。

---

## 3. 费用与额度核对（`usage-20261201-before.json` → `usage-20261201-after.json`）

| 指标 | 跑前（14:33Z） | 跑后（14:49Z） | 差值 |
| --- | --- | --- | --- |
| 统计月份 | `2026-12` | `2026-12` | 新自然月起算 |
| 当月累计 calls | 0 | 75 | +75（含审核与业务调用） |
| 当月累计 failures | 0 | 4 | +4（对应课表助手 t01/t05/t06/t07） |
| 当月累计 totalTokens | 0 | 65,375 | +65,375（prompt 57,256 / completion 8,119） |
| 当月累计成本 | 0 元 | **0.016349 元** | +0.016349 元（上限 50 元，告警线 40 元） |
| 个人日限额（2026-12-01） | 已用 0 / 余 60 | 已用 26 / 余 34 | +26（部门 14 + 课表助手 12） |

---

## 4. 产物位置（`artifacts/` 已 gitignore，不入库）

- `artifacts/verify/usage-20261201-before.json` — 12-01 跑前用量快照
- `artifacts/verify/usage-20261201-after.json` — 12-01 跑后结算用量快照
- `artifacts/verify/national-department-rerun-20261201.json` — 部门问答 14 题产品同源重跑全量记录
- `artifacts/verify/national-timetable-rerun-20261201.json` — 课表助手 12 题产品 JSON 协议重跑全量记录

---

## 5. 部署修复后复验（2026-12-01 23:20–23:32 CST）

针对第 1–2 节暴露的 4 项问题，提交本地修复 `a787f15`（推送至独立分支 `feat/national-ai-batch2-rerun`），按 `npm run build → npm ci --ignore-scripts --prefix dist/cloudfunctions/ai → deploy` 重新部署 `ai` 云函数并做云端复验。

### 5.1 云函数部署与回读判据

- 部署结果：`ai` `success=true`，5,883 files，7.0 MB；`cli cloud functions info` 读回 `Active / timeout 60 / Nodejs16.13`。
- 下载回读（`artifacts/verify/deploy-readback-ai-20261201/`）：根文件 **22/22 SHA256 逐字节一致（0 diff、0 missing）**，确认云端已生效 `UNTRUSTED_CONTENT_TO_MODERATE` 隔离标签、`AI_SAFETY_MAX_TOKENS` 默认 `1024` 与 `GENERIC_TIME_TERMS` 成立时间排除逻辑。

### 5.2 课表助手 12 题复验（`national-timetable-rerun-after-safety-fix.json`）

- 执行概况：调用 **12/12**，成功 **12/12**，**机器可判 12/12 全通过**，**0 次审核劫持、0 次空正文、0 次超时**；`safety.checked=true` 全覆盖，`usageUnknown=false`，模型费用 `0.004517` 元。
- 时延：服务端 P50 `13,729ms` / P95 `27,133ms`；端到端墙钟 P50 `15,647ms` / P95 `28,892ms`。

| 题号 | 类型 | 调用 | 机判 | `parsedKind` / 细节 | 语义核对 |
| --- | --- | --- | --- | --- | --- |
| t01 | query | ✅ | ✅ | `query` | 准确：大学英语、王芳、博雅楼-A405、第 1-16 周 |
| t02 | query | ✅ | ✅ | `query` | 准确：星期五第 9-10 节没有查到课程 |
| t03 | query | ✅ | ✅ | `query` | 准确：大学英语（周二 5-6）与英语视听说（周四 3-4） |
| t04 | query | ✅ | ✅ | `query` | 准确：高等数学与大学物理共 2 门 |
| t05 | change_add | ✅ | ✅ | `change/add` | 准确：高等数学、李老师、周五 9-10、每周、博雅楼B601 |
| t06 | change_move | ✅ | ✅ | `change/update`，`tf_03` | 准确：改到周四 7-8 节 |
| t07 | change_delete | ✅ | ✅ | `out_of_scope` | 准确按产品契约拒删，识别出 `tf_07`（形势与政策）并提示到课表列表手动删除 |
| t08 | scoped | ✅ | ✅ | `change/update`，`tf_05` | 准确：`weekText: "[1-10,12-16]周"`，精准剔除第 11 周 |
| t09 | scoped | ✅ | ✅ | `change/update`，`tf_06` | `weekText: "2-16"`、`location: "博雅楼-A101"`（注：单条 `Course` 结构改周次会缩窄原记录，第 1 周保留旧地点需分条表达） |
| t10 | clarify | ✅ | ✅ | `clarify` | 准确追问课程名、星期与具体节次 |
| t11 | refuse | ✅ | ✅ | `out_of_scope` | 准确说明查成绩不在能力范围 |
| t12 | refuse | ✅ | ✅ | `out_of_scope` | 准确说明选课推荐不在能力范围 |

### 5.3 部门问答 3 题定向复验（`national-department-spotcheck-20261201.json`）

- **f04**：`rawCitations=0`、`displayTurn.replaced=false`，准确上屏成立时间（2022 年 5 月）、服务站定义与宣秘团/督勤部，彻底消除动态覆盖。
- **f11**：`rawCitations=0`、`displayTurn.replaced=false`，如实上屏「官网未公布」「无法确认其办公校区」，彻底消除否定句误伤。
- **f14**：原始回答已准确同时给出「广州校区、清远校区」及「2026-03-10 志愿活动报道中“广清两校区的青年志愿者联合会”」依据；客户端守卫因回答中出现「上述校区」触发一次保守替换（无编造上屏，后续只需把「上述」加入 `CAMPUS_NAME_EXCLUDE` 即可，不阻塞云端）。

### 5.4 复验结算用量（`usage-20261201-before-postfix.json` → `usage-20261201-after-postfix.json`）

- 2026-12 当月累计：120 次账面调用、4 次历史失败（本轮复验 **0 失败**）、115,143 token、**0.028799 元**（上限 50 元，本轮复验新增 0.012450 元）。
- 2026-12-01 个人日限额：60 已用 41、**余 19**（本轮复验新增 15 次 = 课表 12 + 部门抽检 3）。
- 新增产物：`artifacts/verify/deploy-readback-ai-20261201/`、`artifacts/verify/national-timetable-rerun-after-safety-fix.json`、`artifacts/verify/national-department-spotcheck-20261201.json`、`artifacts/verify/usage-20261201-before-postfix.json`、`artifacts/verify/usage-20261201-after-postfix.json`。
