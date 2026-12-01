# 国赛阶段2：AI 首评准备（2026-11-28）

本目录是阶段2的冻结题集与执行计划。当前状态：**题面、判据、预算已冻结；真实模型调用尚未执行**（本机无 WECHAT_DEVTOOLS_CLI_TOKEN 与云环境凭证，见下方前置）。

## 已冻结文件

- [department-questions.json](department-questions.json)：部门问答 14 道新题（f01–f14），分母 14，缺失/未公布/日期未知与不支持事实均设独立判据。
- [advancement-questions.json](advancement-questions.json)：升学问答 10 事实 + 4 守门（f01–f10/g01–g04），fact≥80%、守门全对、引用支持 100%、端到端≤8 秒。
- [timetable-assistant-questions.json](timetable-assistant-questions.json)：课表助手 12 道（查询/变更/限定周次/澄清/拒答），判据绑定 [timetable-fixture-20261128.json](timetable-fixture-20261128.json) 的 13 条冻结课表。
- [vision-benchmark-plan.md](vision-benchmark-plan.md)：截图识别字段准确率 ≥90% 的样本、流程与判据。
- 预算：department-budget.json / advancement-budget.json / timetable-budget.json，每批限额与停止条件见文件。

## 时延口径（11-28 前冻结）

- 升学问答：端到端 ≤8 秒（小程序发起至收到响应）。
- 部门问答与课表助手：本轮记录每次成功调用的端到端耗时与 P50/P95；不新设拍脑袋硬线。历史 ≤2 秒是设计目标、16.2 秒是旧版样本，均不冒充达标。
- 所有耗时：未知不算通过；服务端耗时与端到端分开列。

## 执行前置（缺一不可）

1. 微信开发者工具 CLI token（WECHAT_DEVTOOLS_CLI_TOKEN）或等效端上票据；
2. ai / timetable 云函数已部署且配置回读一致；
3. 执行前登记当日/当月用量与预算（本目录预算文件），并在 docs/evidence/national-2026-12/ 新建 usage-before-<场景>.json；
4. 部门与升学评测经产品路径（云调用由小程序端发起），课表助手在真实课表快照账号上执行；
5. 真实课表截图由负责人提供并确认使用依据。

### 预检命令

```bash
npm run check:national:static   # 只校验题集、预算、课表快照与引用；不需要凭证
npm run check:national          # 另要求 CLI/云凭证与已登记 usageSnapshot，缺一即失败
```

预检不发起任何云调用；它只负责在真实首评前挡住题号重复、预算与题数不符、课表快照缺格、引用段落不存在、凭证缺失和用量未登记。

## 2026-11-29 本阶段补充文件

- [fix-plan-20261129.md](fix-plan-20261129.md)：四类缺陷（回答不完整 / 误澄清 / 超时 / 来源越界）的根因与四条契约决定，含禁止调参的边界。
- [usage-before-20261129.json](usage-before-20261129.json)：执行前用量登记。**accountReadable=false**——本机无 CLI token 与云环境凭证，读不到当月账本，如实记「无法读取」而不是记 0。
- [blocked-20261129.md](blocked-20261129.md)：五条执行前置的逐项核对结论。真实首评未执行，四项指标待定。
- [fixes-20261129/README.md](fixes-20261129/README.md)：四类修复的红态留档（`red-*.txt`）。README 写明证据强度：红态由并行子代理实跑，主代理独立复跑的是终态。

## 执行后

- 首评原始结果按场景落盘（json/jsonl + 逐题核对），不修改题面刷分；
- 结论更新 [status.md](../../status.md) 与 [pending.md](../../tasks/pending.md)，成本与耗时登记；
- 未达标的落点按计划第4节缩小主张，修复后另冻回归批。
