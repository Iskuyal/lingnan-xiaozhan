# 验证证据索引

以下都是对应日期和版本的记录，不是当前分支的自动验收结论。先读 [项目状态](../status.md)，新验证按 [验证指南](../testing/README.md) 留档。原有截图、JSON 和样本相对位置保持不变。

| 记录 | 入口 |
| --- | --- |
| 2026-11-27 失物招领受控体验阶段 3：函数级依赖锁定与审计、离线门禁 23 项、受控体验运行手册；真实云/双账号/真机未执行 | [运行与验收手册](lost-found-controlled-experience-phase3/README.md) · [实跑结果与证据分层](lost-found-controlled-experience-phase3/README-phase3-delivery.md) |
| 2026-11-26 失物招领受控体验阶段 2：五类写操作核对、受控入口、幂等发布、并发确认与候选失效、D4 按案例隔离评测 | [红转绿证据、双宽截图与复验脚本](lost-found-controlled-experience-phase2/README.md) |
| 2026-11-26 失物招领受控体验阶段 1（修订）：13 项缺陷复现、并发旧快照机制、12 屏设计图（390/320px） | [定位、命令与走读](lost-found-controlled-experience-phase1/README.md) |
| 2026-11-14 岭南红三人交付集成复跑 | [审查版本、10项跨模块检查及A/B/C扩展原生回归](lingnan-ui-implementation/integration-2026-11-14/README.md) |
| 2026-10-30 额度恢复、5次稳定性复测、真实AI补录与783项回归、扩展页复查 | [结果与版本边界](ai-resume-2026-10-30/README.md) |
| 2026-10-30 部门/升学新题：14+14题事前冻结，有界首次采集 | [题库、来源与实际执行状态](fresh-quality-2026-10-30/README.md) |
| 2026-10-29 AI 稳定性探针：10 次真实调用 9 成 1 败；失败为输出审核 6s 超时（模型已返回），建议提高 `AI_SAFETY_TIMEOUT_MS` | [分段时延、失败明细与配置建议](ai-stability-2026-10-29/README.md) |
| 2026-10-29 正式名称「岭南小栈」原生复核（清编译缓存后导航实测显示新名；此前旧名失败记录保留） | [配置回归、截图与边界](app-name-2026-10-29/README.md) |
| 2026-10-29 修补后新批12题：2请求后模型超时费用未知停止，未重试 | [输入、首评及分析](fresh-department-2026-10-29-round2/README.md) |
| 2026-10-29 评委路径验收：`verify:wechat` 24/24、课表助手页面级真实回答 16.2s（负责人已放行评委使用预算，继续第三方 openai） | [结果、截图与费用增量](judge-path-2026-10-29/README.md) |
| 2026-10-29 授权收尾：依赖审计修复、有界评测恢复、云包备份与后续验证 | [执行与边界](closeout-2026-10-29/README.md) |
| 2026-10-29 AI 全落点 `internal` 故障（第三方内容安全 401；已定位，先回退 `wechat` 恢复、再恢复第三方审核并验证拦截） | [复现、排除项、恢复与两次复测](ai-safety-401-2026-10-29/README.md) |
| 2026-10-23参赛候选收尾（固定源码、离线回归、包复现；重启后原生离线10项/30截图，无新真机/真实模型） | [记录与验证](competition-closeout-2026-10-23/README.md) |
| 2026-10-17 岭南 16 页原生 UI 重写（离线夹具、767 项本机测试、原生截图；真机另计） | [实现与验证](lingnan-ui-2026-10-17/README.md) |
| 2026-10-02 项目答辩练习 A 类收尾（CI 审计修复 + docs:check 盲点 + 客户端超时；真机未连接故真机项未做；G5/10-08 素材） | [A1–A5 判据、缺口与原始返回](project-defense-g5/README.md) |
| 2026-09-30 项目答辩练习 G1 受控文字 PoC（离线部分已交付；两轮共 7 次真实调用已发起，**真实评测未完成/blocked**） | [装配自检、额度口径与逐例记录](project-defense-g1/README.md) |
| 2026-09-30 项目答辩练习 G0 素材与评价准备 | [事实卡、冻结样例与评价表](project-defense-g0/README.md) |
| 2026-09-30 升学问答模型版与真实题集评测 | [逐题记录与报告](advancement-model/README.md) |
| 2026-09-30 新功能审查修复 | [7 组回归与模拟器验收](review-fixes-2026-09-30/README.md) |
| P1：首页与入口 | [记录与原始附件](p1/README.md) |
| P2 / P3：部门与官网资讯 | [记录与原始附件](p2-p3/README.md) |
| Ticket 02：首页资讯入口与分页 | [记录与原始附件](p3-2/README.md) |
| Ticket 03：Excel 导入与周课表 | [记录与原始附件](p4-b/README.md) |
| Ticket 01：AI 基础链路 | [记录与原始附件](p5-foundation/README.md) |
| P5-B：三个 AI 落点 | [记录与原始附件](p5-b/README.md) |
| RAG 语料可行性 PoC | [记录与原始附件](p6-rag/README.md) |
| 课表界面改版 | [记录与原始附件](timetable-ui-rework/README.md) |
| 安全整改云端核对 | [记录与原始附件](security-remediation/README.md) |
| 云端与模拟器复测 | [记录与原始附件](cloud-recheck/README.md) |

早期云开发故障与操作过程另见 [历史归档](../archive/cloud-setup-2026-09.md)；设计图属于 [设计目录](../design/README.md)，不能作为真实运行截图。

- [2026-10-03 agent收尾](agent-closeout-2026-10-03/README.md)：真实冻结升学评测、部门云链路及失败复核、当前函数回读、文档与材料交付；未达标项如实保留。

- [2026-10-03升学优化](advancement-optimization-2026-10-03/README.md)：检索/原句/引用/范围及记账修复、真实B回归与分步时延、新C首次本地失败、核账停止与最终mock/云回读；效果与时延仍NO-GO。

- [2026-10-03部门新题冻结与评测准备](department-heldout-2026-10-03/README.md)：14题来源预期、串行采集与三项评分契约、实际云版、记账核账停止；真实首评尚未执行。

- [2026-10-07 agent任务入口维护](agent-maintenance-2026-10-07/README.md)：失效Issue链接、材料版本与已合入状态同步；核账、人类与设备前置仍保留。

- [2026-10-17 项目收尾](agent-closeout-2026-10-17/README.md)：网络类失败可读文案与验收脚本修正提交、57屏设计合入确认、9月未跟踪文件归档、10-08开发者工具验收产物归档；UI 重写 #137 未开始，人工与效果缺口保持不变。
