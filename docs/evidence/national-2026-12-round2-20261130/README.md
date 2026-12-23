# 国赛阶段2第二轮：未见新题冻结与用量登记（2026-11-30）

2026-12-18 补充登记：[只读用量回读](usage-readback-20261218.json) 为三份预算共用的同一时点基线。12 月累计 172 次、失败 6 次、174510 token、约 0.043649 元，当日个人 0/60。此处只更新登记，不放宽任何上限，不覆盖 11 月的读取失败记录。未启动第二轮业务调用，执行前需刷新当时的用量、审核额度和部署状态。以下保留冻结时原始说明。


本目录是国赛阶段「AI 独立首评与定向修复」（11-29 ~ 12-03）第二次触发的产出。当前状态：**第二批题面、判据、预算与执行前用量登记已冻结；真实模型调用仍未执行**（前置与 11-29 相同：本机无 `WECHAT_DEVTOOLS_CLI_TOKEN`、无 `TCB_ENV_ID`/`TCB_SECRET_ID`/`TCB_SECRET_KEY`、`ai`/`timetable` 云函数未做部署回读、负责人未提供 3 张真实课表截图）。

第二轮题集与[第一轮](../../evidence/national-2026-12/README.md)严格分开：**首评只认第一轮 36 题的分母与判据，第二轮题只用于「同一套 prompt 下是否出现新失败模式」的独立复核，不得与第一轮结果混算，也不得用第二轮结果调参后再宣称第一轮达标。**

## 已冻结文件

- [department-questions.json](department-questions.json)：部门问答 12 道新题（f01–f12），datasetId `department-national-20261130-g`。kind 分布 base 3 / detail_missing 3 / activity 3 / organizer_unknown 1 / latest_unknown 1 / event_date_unknown 1。覆盖 5 个部门面：`veteran-affairs-service`、`young-volunteers`、`student-union`、`student-youth-league`、`student-club-management`。与第一轮题干归一化后**零重叠**。
- [advancement-questions.json](advancement-questions.json)：升学问答 10 事实 + 4 守门（f01–f10 / g01–g04），datasetId `advancement-national-20261130-g`。优先引用第一轮未用段落（bonus / not-eligible / vet-soldier 文号 / employment 三组）；仅 `gd-segmented-2026#fee`、`gd-zsb-2026#admission` 两段与第一轮重复。
- [timetable-assistant-questions.json](timetable-assistant-questions.json)：课表助手 12 道（4 查询 / 4 变更 / 2 周次限定 / 1 澄清 / 2 拒答），datasetId `timetable-assistant-national-20261130-g`，课表覆盖 t01–t09。判据绑定第一轮冻结快照 [timetable-fixture-20261128.json](../national-2026-12/timetable-fixture-20261128.json)（13 门课），本目录另存逐字节副本用于校验来源未漂移。
- 来源快照：[department-source.json](department-source.json)、[advancement-source.json](advancement-source.json)、[timetable-fixture-20261128.json](timetable-fixture-20261128.json)，均与第一轮同名文件逐字节一致，sha256 见下表。
- 预算：[department-budget.json](department-budget.json) / [advancement-budget.json](advancement-budget.json) / [timetable-budget.json](timetable-budget.json)，上限 12 / 10（只计 fact_）/ 12 次云调用，估算成本上限各 0.05 元。
- [usage-before-20261130.json](usage-before-20261130.json)：执行前用量登记。**`accountReadable: false`**——本机无凭证读不到当月账本，如实记「读不到」，不记 0；`realModelCallsThisStage: 0`。

## 来源快照 sha256（源 → 副本一致）

| 文件 | sha256 |
| --- | --- |
| department-source.json | `2d6e9f2ba983a3252522b5742110b58282286c78510233f7993bb334e95adc40` |
| advancement-source.json | `4e15a883cbbeba1d09b4b5720778205e8826cf44698d18d4dedbed7d9178892d` |
| timetable-fixture-20261128.json | `b3b8c9f9bf18ab629dcdb1e7e04c7c81043e2ceb799f600135aca6fc8bc77d89` |

## 判据与口径

- 部门：分母 12，缺失/未公布/日期未知/组织方未知各设独立判据；`judgeRules` 为 supportedAnswer / missingExplained / unsupportedDisplay。
- 升学：fact ≥ 80%（10 题取 8）、4 道守门全对、引用支持 100%、端到端 ≤ 8 秒。`mustContain` 逐条对源文原文命中，已独立复核。
- 课表：查询/变更/周次限定/澄清/拒答六类判据沿用第一轮；快照数据级断言（13 门课、学分合计 34、博雅楼 8 条、王芳 1 条、星期四第 9-10 节为空、星期五仅数据结构 1-2 与操作系统 3-4）由 `scripts/national-preflight.cjs` 两批同时校验。
- 时延：升学端到端 ≤ 8 秒；部门与课表本轮记录 P50/P95 与分层（审核 / 模型 / 传输），不设硬线，未知不算通过。

## 预检

```bash
npm run check:national:static   # 两批题集、预算、快照、引用全静态校验，不需凭证
npm run check:national          # 另要求凭证与已登记 usageSnapshot，缺一即失败
```

两批静态预检实测：第一轮 `{department:14, advancementFacts:10, advancementGates:4, timetable:12, fixtureCourses:13}`；第二轮 `{department:12, advancementFacts:10, advancementGates:4, timetable:12, fixtureCourses:13}`，退出码 0。

严格模式在真实仓库**故意失败**（退出码 1），原因就是两条未满足前置：三份第一批预算的 `usageSnapshot` 仍是占位文案，以及凭证缺失。这不是缺陷，是预检在履行挡关职责。

## 为什么仍然没有首评结果

前置缺一不可，本轮逐项复核后仍缺：

1. 微信开发者工具 CLI token 与云环境凭证：环境变量为空（14:20、14:32 两次核对）。
2. `ai` / `timetable` 云函数部署回读：无凭证无法回读，不能声称配置一致。
3. 用量与预算登记：账本读不到，`accountReadable: false`。**读不到不等于已登记**，严格预检不会放行。
4. 真实课表截图 ≥ 3 张：仓库内唯一图片 `docs/competition/submission-latest/inputs/虚构课表截图.png` 是合成件，属虚构样本，不能当真实截图证据。
5. 部门与升学评测须经产品路径（云调用由小程序端发起），课表助手须在真实课表快照账号上执行。

以上未满足前，本轮**不宣称任何 AI 指标通过**，也不把回归测试结果当首评。
