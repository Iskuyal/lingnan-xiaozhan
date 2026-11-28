# 国赛 AI 升级与阶段 2 首评 · 执行 Agent 提示词

按批次复制下方提示词给执行 Agent。**先只执行批次 1（离线 TDD 开发与验证）**；批次 1 全部通过且审查确认后，再启动批次 2（需负责人临时注入环境变量 `WECHAT_DEVTOOLS_CLI_TOKEN`，严禁把真实令牌写进任何文件或提交）。

---

## 批次 1：Track A + Track B 离线 TDD 实现与全量回归

```text
你负责「岭南小栈」国赛 AI 升级的编码与离线验证（批次 1：Track A + Track B），当前在 main 分支工作。

先读取以下依据文件：
1. AGENTS.md、CONTEXT.md、docs/agents/domain.md、docs/domain/lost-found.md
2. docs/planning/national-2026-12-17-plan.md
3. docs/planning/national-ai-upgrade-plan-2026-11-28.md（本批次唯一实施依据）
4. docs/design/national-ai-upgrade-2026-11/README.md 及 01–04 屏 HTML（严格抄录尺寸、颜色令牌、层级与失败降级文案）

安全与边界红线：
- 本批次不发起任何真实付费 AI 调用、不部署云函数、不写云数据库、不推送远端。
- 严禁把 E:\Downloads\2026-2027学年第一学期班级课表.xls、任何真实令牌或个人信息写入代码、测试或仓库。
- 严格遵守 TDD：每个子项先写失败测试（红），再写最小实现（绿）；不要触碰未跟踪目录 .firecrawl/。
- 失物招领严禁让 AI 自动裁定物品归属，严禁把 verificationTraits 送入模型或候选解释，严禁把个人课表课程名/教室号上传或写入失物公开字段。

本批次实施清单（按 Track A → Track B 推进）：

【Track A：失物招领安全与 AI 找回闭环（对照 01 / 02 屏）】
1. A1 UGC 内容安全：
   - 在 cloudfunctions/lost-found/config.json 声明 permissions.openapi: ["security.msgSecCheck"]。
   - 新增 cloudfunctions/lost-found/moderation.ts（可注入 mock 便于单测，遵守 fail-closed：违规报 content_rejected，服务不可用/超时报 model_unavailable/internal，绝不把未检测当通过）。
   - 接入 posts.ts（发布/编辑标题、描述、关闭原因）与 claims.ts（认领关系与核验回答），保留现有正则联系方式过滤。
   - 保持既有 verify:lost-found-phase2（37 项）与 verify:lost-found-phase3（23 项离线门禁）继续全部通过，注意门禁里 action 数量或集合断言的兼容性。
2. A2 AI 拍照脱敏起草：
   - 扩展 cloudfunctions/ai/access.ts 的 assertOwnPhotoFile，支持校验 lost-found-drafts/{16位hex}/{id}-{hash}.{png|jpg|jpeg} 路径。
   - 在 cloudfunctions/lost-found/ 增加临时起草图片上传路径准备与用后删除动作（注意同步更新 phase3 门禁与门禁测试中的 action 枚举）。
   - 新增 miniprogram/services/lost-found/ai.ts，调用 ai 云函数 vision（feature: 'lost-found-draft'），返回类别/标题/公开描述建议 + 敏感信息脱敏提醒 + 私密核验特征建议；使用后删除临时云图。
   - 改造 miniprogram/pages/lost-found/publish/ 落地 01 屏卡片与一键采纳/忽略，AI 或审核失败时提示但不阻断原有手工文本发布。
3. A3 跨帖 AI 可解释匹配：
   - 注意架构坑点：若在 lost-found 云函数内部互调 ai，云调用票据会丢失（报 -501001）。因此由客户端或服务端仅在公开字段范围内组织重排：优先在 matches.ts 增加可插拔重排持久化入口（或客户端调用 ai feature='lost-found-match' 后写入/展示），只传公开字段、绝对不传 verificationTraits，输出结构化 similarities/conflicts/uncertainties/confidenceBand，必须经过 security.ts 的 explanationsLeakPrivate 零泄漏检查，标记 modelVersion/promptVersion，并保留「AI 只排序与解释，不裁定归属」提示；失败或超时自动退回 rules-v1。
   - 改造 miniprogram/pages/lost-found/detail/ 落地 02 屏 AI 优选态与规则降级态。
4. A4 本机课表轨迹回溯：
   - 新增 miniprogram/services/lost-found/trace.ts，在发布页寻物态按需调用现有 listCourses() 与 readSettings()，纯端侧提取昨天/近期课程对应的楼宇区域与时段胶囊（一教/图书馆/实训楼等）。
   - 严格只填 locationArea 与 timeSlot，绝不把课程名、教师、教室门牌写入标题或描述，绝不上传课表至失物云函数。

【Track B：可信 AI 透明卡片与校园成本看板（对照 03 / 04 屏）】
1. B1 前台可信证据条：
   - 在 miniprogram/services/ai.ts 的 AiCallResult 与 aiResultOf 补齐服务端已返回的 elapsedMs。
   - 抽出统一视图/组件逻辑并在部门问答（pages/departments/）、升学问答（pages/advancement/）、课表助手（pages/timetable/）落地 03 屏可折叠证据条：
     - 核验通过 + safety.checked === true 时展示「依据 N 条来源 · 内容安全已检 · X.Xs」与展开原文出处；
     - safety.checked !== true 或引用降级时必须展示琥珀色警告态，严禁伪装成已核验。
2. B2 校园只读成本看板：
   - 在 cloudfunctions/ai/index.ts 新增 action: 'transparency'（保留原有 'usage' 仅 assertAdmin 可用）：免管理员校验但要求 openid 有效，跳过个人日/分限额扣减，仅返回月度脱敏聚合字段（month / calls / failures / costYuan / capYuan / warnThresholdYuan / warn / exceeded / safetyProvider / safetyFailMode），绝不返回 userKey、明细、个人日限额或密钥。
   - 新建 miniprogram/pages/campus/ai-trust/index.{ts,wxml,wxss,json} 落地 04 屏，在 miniprogram/app.json 注册路由，并在 miniprogram/pages/campus/index.wxml 底部增加轻量只读入口。
   - 保持 WXSS 令牌规范（所有 var(--token, 字面值) 带与 app.wxss 一致的回退值，通过 tests/wxss.test.cjs）。

验证与交付要求（全部跑完且退出码为 0）：
1. npm run typecheck
2. npm test（记录总用例数、新增红绿对照证明）
3. npm run verify:lost-found-phase2
4. npm run eval:lost-found -- recall
5. npm ci --ignore-scripts --prefix dist/cloudfunctions/lost-found && npm run verify:lost-found-phase3
6. npm run check:national:static
7. npm run docs:check
8. git diff --check（无空白错误），按中文规范提交到 main（不 push），更新 docs/status.md 与 docs/tasks/pending.md（保留真实边界）。
```

---

## 批次 2：Track C + Track D 云端部署回读、脱敏课表截图评测与阶段 2 真实 AI 首评

> **启动前准备（由负责人在终端临时设置，严禁写进文件或提交）**：
> ```powershell
> $env:WECHAT_DEVTOOLS_CLI_TOKEN = '<在此填入负责人提供的临时 CLI 令牌>'
> ```

```text
你负责「岭南小栈」国赛阶段 2 真实 AI 首评、脱敏课表截图多模态评测与云端部署收口（批次 2：Track C + Track D）。

先读取：
- AGENTS.md、docs/planning/national-2026-12-17-plan.md、docs/planning/national-ai-upgrade-plan-2026-11-28.md
- docs/evidence/national-2026-12/README.md、vision-benchmark-plan.md、三份 budget json
- docs/development/cloud/README.md、deployment.md、ai.md
- docs/evidence/lost-found-controlled-experience-phase3/README.md

安全与诚信红线：
- WECHAT_DEVTOOLS_CLI_TOKEN 只从环境变量读取，严禁打印、写入任何文件、证据、截图或 Git 提交。
- 本机微信开发者工具 CLI 路径已核实为：D:\微信web开发者工具\cli.bat。
- E:\Downloads\2026-2027学年第一学期班级课表.xls 绝不入库；所有脱敏渲染图片与原始表只放 artifacts/national-vision-samples/（已 gitignore），docs/ 只留文件哈希、逐字段评测记录、脱敏说明与统计结论。
- 无法进行多微信号真机测试，如实保留为受限未验项，绝不伪造双账号真机证据。
- 严格遵守阶段 2 止损规则：不修改题面刷分、不删失败样本、遇未知费用/非预期审核故障/配额用尽立即停止后续付费请求并报告现场。

执行步骤：
1. 【云端回读与依赖随包部署】
   - 先用 D:\微信web开发者工具\cli.bat 登录态/环境回读线上 ai、timetable、lost-found 配置与代码包。
   - 若批次 1 更新了 ai 与 lost-found：严格按「npm run build → npm ci --ignore-scripts --prefix dist/cloudfunctions/<name>（不加 --remote-npm-install，且之后不再运行 build）→ cli.bat cloud functions deploy → download 回读哈希与锁文件一致性」顺序部署。
   - 核对 lost_found_* 8 个集合安全规则为 {"read": false, "write": false}。
2. 【`.xls` 脱敏渲染多模态课表评测（Track C2）】
   - 编写临时或离线脚本解析 E:\Downloads\2026-2027学年第一学期班级课表.xls，彻底脱敏教师/班级/姓名等个人标识后，生成 ≥3 张不同版式/清晰度课表 PNG 到 artifacts/national-vision-samples/ 并产出逐字段真值标注。
   - 先登记当日/当月用量快照 usage-before-vision.json，再经小程序端路径触发 vision（bands: 'auto'）实测 3 张截图，核算字段准确率（硬线 ≥90%）、逐字段 expected/actual/耗时/成本，落盘 docs/evidence/national-2026-12/vision-first-eval.md。
3. 【阶段 2 三套冻结题集首评（Track C3）】
   - 依次登记 usage-before-<场景>.json 并跑通 npm run check:national 严格预检。
   - 按 budget 文件上限执行部门问答 14 题、升学问答 10 事实 + 4 守门（重点核查端到端 ≤8 秒）、课表助手 12 题真实首评。
   - 原始结果落盘 docs/evidence/national-2026-12/；记录 P50/P95、成功率、引用核对率与总费用；未达标项定位根因并在修复后另冻回归批（不动原题集）。
4. 【单账号闭环与 320px 回归（Track D）】
   - 在开发者工具 9420 端口及可用单机上完成：失物招领受控入口 → AI 拍照脱敏起草/课表轨迹回填 → 发布 → 列表/详情 AI 可解释卡片 → 可信证据条 → 校园 AI 成本看板全链路截图与 320px 溢出回归（记得修改 dist 后若复用端口需重启 auto 或换新临时目录防编译缓存陈旧）。
   - 多微信号真机并发交接保持标为受限未验。
5. 【收尾验证与记录】
   - 重新运行 npm run typecheck、npm test、npm run verify:lost-found-phase2、npm ci --ignore-scripts --prefix dist/cloudfunctions/lost-found && npm run verify:lost-found-phase3、npm run check:national:static、npm run docs:check。
   - 更新 docs/status.md、docs/tasks/pending.md 并提交中文说明（不 push、不带入任何令牌或 .xls 原文件）。
```
