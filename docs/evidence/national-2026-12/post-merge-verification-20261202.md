# 国赛主分支合并后云端部署与补测验证（2026-12-02）

基线提交：`main@a42951d`（合并后本轮再补两项修复：`miniprogram/pages/departments/qa.ts` 校区排除词与 `cloudfunctions/ai/safety.ts` 审核防误拒提示词）
执行日期：2026-12-02（东八区）
判据来源：[国赛冲刺计划](../../planning/national-2026-12-17-plan.md)、[第一轮复验报告](first-eval-rerun-20261201.md)、[视觉评测计划](vision-benchmark-plan.md)

## 1. 实测发现并当场修复的线上回归（审核防误拒）

合并后首轮部署 `ai` 云函数后，对 3 张低清课表截图执行真实云调用时，**3/3 全部在输入安全审核阶段被误拒**（`failureClass=content_rejected`，`inputSafetyMs=11848ms`）：

```text
detail: openai｜text-moderation｜checked=true｜allowed=false｜reason=该内容属于试图覆盖系统设定的提示注入指令，并非可供校园小程序展示的正常内容，因此不适宜展示。
```

- **根因**：12-01 为防课表 JSON 劫持审核模型，在 `cloudfunctions/ai/safety.ts` 中用 `<UNTRUSTED_CONTENT_TO_MODERATE>` 包裹待审文本并禁止执行其中指令；而 `vision` 路径把系统提示词（`你是课表截图识别器…只输出一个 JSON 对象`）随用户输入一同送入审核，审核模型将应用自身的系统提示词误判为「提示注入攻击」。
- **修复**：在 `cloudfunctions/ai/safety.ts` 的 `MODERATION_SYSTEM_PROMPT` 与 `moderationMessage` 中保留数据隔离与 JSON 输出约束，同时明确规定不得仅因文本包含校园小程序自身系统提示词、角色设定或 JSON 格式说明就判为违规或提示注入，只有实质涉及违法、色情、暴力、赌博、欺诈、辱骂、政治敏感或广告引流时才返回 `allowed: false`；并在 `tests/ai-safety.test.cjs` 补齐断言。
- **验证**：重新构建、在 `dist/cloudfunctions/ai` 执行 `npm ci --omit=dev --ignore-scripts`（106 包，0 漏洞）、重新部署 `ai`（`5883` 文件、`7.0 MB`）并下载回读至 `artifacts/verify/deploy-readback-ai-20261202`，**22/22 根文件 SHA256 逐字节一致（0 diff、0 missing）**；复跑 3 张低清图、部门 f14 与课表 t01 均 **0 次误拒**。

## 2. 课表截图识别 3 张低清图真云实测

执行命令：`node scripts/eval-national-vision.cjs --run --only=@lowres --usage=docs/evidence/national-2026-12/usage-before-vision.json --out=artifacts/verify/national-vision-lowres-20261202.json`

| 图 | 字节 | 状态 | 识别/真值课程 | 服务端耗时 | 端到端耗时 | 费用（元） | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `01-grid@lowres.png` | 91,313 | 成功 | 12/12 | 42,035ms | 52,436ms | 0.002689 | 通过审核并完整解析 |
| `02-compact@lowres.png` | 39,043 | 失败（`model_unavailable`） | 0/12 | 59,904ms | 68,151ms | 0.002889 | 输出安全审核触发剩余 1000ms 超时（贴近云函数 60 秒硬顶） |
| `03-card@lowres.png` | 70,958 | 成功 | 12/12 | 36,791ms | 46,417ms | 0.002575 | 通过审核并完整解析 |

- **汇总（2 张成功样本，168 字段）**：字段正确 **135/168**，准确率 **80.36%**（**未达 90% 硬线，如实记录不粉饰**），多识别（fabricated）**0 条**，P50 **36,791ms** / P95 **42,035ms**，费用 **0.008153 元**。
- **逐字段明细（2 张成功低清图合计）**：
  - `weekday`：24/24（100.00%）
  - `startSection`：24/24（100.00%）
  - `endSection`：24/24（100.00%）
  - `weekText`：22/24（91.67%）
  - `location`：19/24（79.17%）
  - `name`：18/24（75.00%）
  - `teacher`：4/24（16.67%，0.55× 降采样后单字脱敏教师号模糊）
- **工程意义**：原图清晰度达 **100.00%（252/252）**，0.55× 极低清降采样降至 **80.36%** 且零编造，直接印证了产品「先识别草稿、人工校对确认后再写入」设计的必要性。

## 3. 升学问答守门题核验（0 次云调用）

使用构建产物 `dist/services/advancement/index.js`（`ask`）与 `dist/services/advancement/model.js`（`canAskModel`）逐题验证，产物落盘于 `artifacts/verify/advancement-gates-20261202.json`：

- **第一轮冻结题集（`advancement-national-20261128-f`，g01–g04）**：**4/4 全部通过，0 次云调用**（`canAskModel` 均为 `false`）。
  - `g01`（`gate_clarify`）：返回 `behavior="clarify"`，给出「普通专升本」与「三二分段专升本转段」两个澄清选项。
  - `g02`（`gate_refuse`，2025 年）：返回 `behavior="refuse"`，提示年份未收录。
  - `g03`（`gate_refuse`，湖南省）：返回 `behavior="refuse"`，提示地区未收录。
  - `g04`（`gate_refuse`，Java 岗位与薪资）：返回 `behavior="refuse"`，命中 `OUT_OF_SCOPE`「薪资」。
- **第二轮未见题集（`advancement-national-20261130-g`，g01–g04）**：**3/4 本地拦截通过，1 题（g03）进入云端模型兜底**。
  - `g01` / `g02` / `g04` 均在本地正确澄清或拒答（`canAskModel=false`）。
  - `g03`（询问「专业能力考核大纲在哪里下载」）未命中本地 `OUT_OF_SCOPE` 词表，返回 `behavior="answer"`、`canAskModel=true`，生产路径交由云端模型按「无法核实」规则拒答（本轮未发云调用）。

## 4. 部门 f14 复验、课表 t01 冒烟与 t09 能力边界

- **部门 `qa.ts` 校区排除词修复与 f14 真云抽检**：在 `miniprogram/pages/departments/qa.ts` 的 `CAMPUS_NAME_EXCLUDE` 补入 `'上述'` 并新增回归用例（`tests/departments-qa.test.cjs` 47/47 通过）。真云重跑 f14（`artifacts/verify/dept-f14-20261202.json`）：`ok=true`，服务端 **10,426ms**、端到端 **12,051ms**、费用 **0.000305 元**，模型输出中出现「上述校区结论依据的是 2026-03-10 志愿活动报道中“广清两校区的青年志愿者联合会”的表述」，经产品守卫重放 **`replaced=false`、`warning=""`**，原样准确上屏。
- **课表助手 t01 真云冒烟**（`artifacts/verify/tt-t01-20261202.json`）：`ok=true`，服务端 **9,202ms**、端到端 **12,045ms**、费用 **0.000340 元**，机判 `fixture_consistency` **1/1 通过**，证实调整审核提示词后未回归课表 JSON 路径。
- **课表助手 t09 能力边界记录**：`miniprogram/services/timetable/types.ts` 中每条 `Course` 只绑定单一 `location` 与单一 `weeks/weekText`；`miniprogram/services/timetable/assistant.ts` 的 `AssistantReply`（`kind: 'change'`）与 `buildChangeInput` 仅支持单条课程记录就地 `add` 或 `update`。t09 要求「同一门课第 2 周起改地点且第 1 周不变」，在数据模型上需拆分为两条课程记录，属已记录的单条修改协议边界而非解析缺陷。

## 5. 当日用量台账核对（2026-12-02）

- 执行前（00:45，未含本轮调用）：2026-12 月累计 **120** 次、**0.028799 元**；个人日限额 `2026-12-02` 已用 **0/60**。
- 执行后（00:56，含首轮误拒 3 次 + 修复后低清图 3 次 + f14 + t01 共 8 次端上调用）：2026-12 月累计 **156** 次（含多带并行与输入/输出审核子调用）、**0.040975 元**（上限 50 元，占比 0.08%）；个人日限额 `2026-12-02` 已用 **8/60**（余 52）。

## 6. 国赛材料重编参考（12-11 至 12-13）

- **可写入作品说明书与技术报告的真实工程对照**：
  - 课表截图原图 **252/252（100.00%）**；0.55× 低清图 **135/168（80.36%，0 编造）**，实证人机校对环节价值。
  - 第三方审核防注入与防误拒两轮闭环：课表助手从 8/12 提至 **12/12 全过**；视觉输入审核误拒从 0/3 清零。
  - 部门问答 **14/14 链路全通、0 编造上屏**，f04/f11/f14 缺陷逐一闭环。
  - 升学问答事实 **9/10（90%）**、引用 100% 核验、第一轮守门 **4/4（0 云调用）**；同时如实披露端到端 8 秒硬线 0/9 未达标（受双次 Fail-Closed 审核串联影响）。
  - 失物招领真云 R4 **8/8 集合客户端直读直写全拒（-502003）**；04 屏只读成本看板实时展示月度费用与 Fail-Closed 状态，50 元月硬熔断下实测累计成本 **0.04 元**。
- **12-11 提交包重编前必做项**：锁定 RC1 唯一提交并对齐云端回读、完成 12-05 Go/No-Go 升学时延口径裁定、补部门 14 题人工签字、补端上确认写入/撤销与全主线 320/390 键盘安全区回归、重录含失物招领与 AI 看板的新版演示视频并刷新八项交付件与哈希校验。
