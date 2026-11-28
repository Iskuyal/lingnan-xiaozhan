# 国赛 AI 升级实施计划（2026-11-28 定稿版）

状态：**已定稿可执行**。依据负责人 2026-11-28 确认：01–04 屏设计图（[national-ai-upgrade-2026-11](../design/national-ai-upgrade-2026-11/README.md)）全部定稿，失物招领已合入 `main` 并纳入国赛主线。执行入口见[执行 Agent 提示词](../tasks/national-ai-upgrade-prompt.md)。

## 1. 基线、节点与硬约束

| 项目 | 事实口径 |
| --- | --- |
| 当前代码基线 | `main`（已合入失物招领受控体验与 v2 五页重构，`npm test` 1447 项全过） |
| 团队交付硬截止 | **2026-12-05 Go/No-Go 判定**；**2026-12-10 代码冻结 RC1**；**2026-12-17 团队总截止**（见[国赛冲刺计划](national-2026-12-17-plan.md)） |
| 开发者工具 CLI | 已核实路径为 `D:\微信web开发者工具\cli.bat` |
| 凭证安全红线 | `WECHAT_DEVTOOLS_CLI_TOKEN` 仅由负责人在执行终端临时注入环境变量，**严禁写入仓库、代码、文档、提交说明或日志** |
| 课表样本红线 | 本机 `E:\Downloads\2026-2027学年第一学期班级课表.xls` 绝不入库；仅脱敏渲染至 `artifacts/national-vision-samples/`（已 gitignore）用于多模态评测 |
| 多微信号真机边界 | 受限于设备与微信号条件，**无法进行多微信号真机测试**；并发/跨账号契约以单测、内存桩与离线门禁为据，单账号模拟器/真机另计，绝不伪造双账号真机证据 |

---

## 2. 实施轨道拆分（Track A–D）

### Track A：失物招领 UGC 安全与 AI 找回闭环（01 / 02 屏）

| 子项 | 目标与接口契约 | 关键文件与注意事项 |
| --- | --- | --- |
| **A1 · UGC 内容安全** | 为失物招领帖子标题/描述/关闭原因与认领核验信息接入微信 `security.msgSecCheck`（复用 `ai` 函数同款错误码与 fail-closed 语义），同时保留现有正则联系方式过滤。 | ① 修改 `cloudfunctions/lost-found/config.json` 声明 `permissions.openapi: ["security.msgSecCheck"]`；② 新增 `cloudfunctions/lost-found/moderation.ts`（支持测试注入 mock，无凭据可跑单测）；③ 注意平台约束：云调用须从**小程序端**触发，否则报 `-501001`；④ 接入 `posts.ts` / `claims.ts` 并补失败测试。 |
| **A2 · AI 拍照脱敏起草** | 在发布页提供「AI 拍照脱敏起草」（01 屏）：选图上传临时云路径 → 先过图片内容安全 → `ai` 云函数 `vision`（`feature: 'lost-found-draft'`）识别类别/标题/公开描述 + 敏感信息提醒 + 建议隐藏的「私密核验特征」→ 用后清理临时云图；AI/审核失败无阻断退回手工文本发布。 | ① 扩展 `cloudfunctions/ai/access.ts` 的 `assertOwnPhotoFile` 白名单，允许 `lost-found-drafts/{16位hex}/{id}-{hash}.{ext}` 路径；② `lost-found` 云函数或前端复用 `preparePhotoUpload` / 删除临时文件约定；③ 客户端新增 `miniprogram/services/lost-found/ai.ts`，改造 `pages/lost-found/publish/`；④ 保持原有 `clientToken` 幂等与 `pending`/`rejected` 两类失败状态不变。 |
| **A3 · 跨帖 AI 可解释匹配** | 补完 `cloudfunctions/lost-found/matches.ts` 预留的 AI 重排位：在规则召回 Top-K（≤5 条）后调用 `ai` 云函数（`feature: 'lost-found-match'`，仅传公开字段，严禁传 `verificationTraits`），输出 `similarities / conflicts / uncertainties / confidenceBand`，过 `security.ts` 的 `explanationsLeakPrivate` 零泄漏检查，标记 `modelVersion`/`promptVersion` 与「AI 只排序与解释，不裁定归属」；超时/失败/被拒自动降级为 `rules-v1`。 | ① 客户端 `detail/index`（02 屏）按 `modelVersion !== ''` 区分金色 AI 优选态与规则降级态，并保留「有帮助 / 不相关」反馈动作；② 云函数内部若直接调用 `cloud.callFunction({ name: 'ai' })` 会丢失云调用票据（触发 `-501001`），因此**优先由客户端先调或传公开摘要调 `ai`（或明确内部调用不走 `wechat` 云调用而走第三方审核/由客户端直调 `ai` 重排再写回匹配表）**——实现前先核实审核通道避免 `-501001` 坑点。 |
| **A4 · 本机课表轨迹回溯** | 在发布页寻物态（01 屏）按需调用既有 `listCourses()` 与 `readSettings()`，在客户端纯本机计算昨天/近期已上课程的楼宇区域与时段胶囊供一键回填。 | ① 新增 `miniprogram/services/lost-found/trace.ts`；② **硬红线**：纯端侧计算，绝不把课表发送至 `lost-found` 云函数，绝不把课程名/教室号/教师写入公开描述，只提取楼宇片区与时段枚举。 |

### Track B：可信 AI 透明卡片与校园成本看板（03 / 04 屏）

| 子项 | 目标与接口契约 | 关键文件与注意事项 |
| --- | --- | --- |
| **B1 · 前台可信证据条** | 为部门问答、升学问答、课表助手回复气泡底部统一渲染 03 屏可折叠证据条，展示来源条数、内容安全是否真正执行（`safety.checked === true`）、端到端耗时及展开出处原文。 | ① 在 `miniprogram/services/ai.ts` 的 `AiCallResult` 与 `aiResultOf` 中补齐服务端已返回的 `elapsedMs: number` 字段；② 严禁把 `safety.checked !== true` 或引用降级画成已核验（必须走琥珀色警告态）；③ 改造 `pages/departments/`、`pages/advancement/index`、`pages/timetable/` 对应视图与组件。 |
| **B2 · 校园只读成本看板** | 新增面向普通用户的只读聚合页（04 屏），从 `pages/campus/index` 底部轻量入口进入。 | ① `cloudfunctions/ai/index.ts` 新增 `action: 'transparency'`（**不取代**仅维护者可用的 `usage` 动作）：跳过 `assertAdmin` 与个人频控，**只返回**脱敏聚合字段（`month / calls / failures / costYuan / capYuan / warnThresholdYuan / warn / exceeded / safetyProvider / safetyFailMode`），绝不返回 `userKey`、`detail` 明细、个人日限额或密钥；② 新建 `miniprogram/pages/campus/ai-trust/index.{ts,wxml,wxss,json}` 并在 `miniprogram/app.json` 注册路由、`pages/campus/index.wxml` 加入口。 |

### Track C：阶段 2 真实 AI 首评与 `.xls` 脱敏渲染多模态评测

| 子项 | 执行要求 | 验收判据 |
| --- | --- | --- |
| **C1 · 凭证核验与云回读** | 临时注入 `WECHAT_DEVTOOLS_CLI_TOKEN`，使用 `D:\微信web开发者工具\cli.bat` 回读线上 `ai / timetable / lost-found` 配置与版本；读取当日/当月用量登记 `docs/evidence/national-2026-12/usage-before-<场景>.json`，运行 `npm run check:national` 通过。 | `check:national` 退出码 0；回读报告落盘 `docs/evidence/national-2026-12/`。 |
| **C2 · `.xls` 脱敏课表截图评测** | 编写离线脱敏渲染脚本，读取 `E:\Downloads\2026-2027学年第一学期班级课表.xls`，**彻底脱敏**（替换学院/专业/班级/姓名/教师为虚构值）并渲染 ≥3 张多形态课表 PNG 至 `artifacts/national-vision-samples/`（不入库）及对应真值 JSON；从小程序端路径跑 `vision`（`bands: 'auto'`）。 | 字段准确率（课程名/教师/星期/节次/周次/地点）**≥90%**；记录每张图 SHA256、逐字段 expected/actual、耗时与费用，写入 `docs/evidence/national-2026-12/vision-first-eval.md`。 |
| **C3 · 三套冻结新题真实首评** | 严格按 `docs/evidence/national-2026-12/` 预算执行部门 14 题、升学 10 事实 + 4 守门、课表助手 12 题真实首评。 | 部门/课表 ≥80% 且未支持断言为 0；升学事实 ≥80%、守门 4/4、引用支持 100%、端到端 **≤8 秒**；记录 P50/P95 与成本。未达标项不得改题刷分，先修再另冻回归批或于 12-05 Go/No-Go 缩小主张。 |

### Track D：部署回读、单账号与 320px 回归

1. **云函数随包部署顺序**：严格执行 `npm run build` → `npm ci --ignore-scripts --prefix dist/cloudfunctions/<name>`（不加 `--remote-npm-install`，且安装后不再运行 `build`/`test` 清空 `dist`）→ `D:\微信web开发者工具\cli.bat cloud functions deploy` → `download` 回读根文件哈希与锁文件一致性。
2. **安全规则与开关**：确认 `lost_found_*` 8 个集合安全规则 `{"read": false, "write": false}` 与建议索引；按受控演示需要配置 `LOST_FOUND_ENABLED` 与白名单并记录。
3. **单账号与窄屏回归**：用开发者工具 `9420` 端口及单真机走查核心链路、键盘/安全区与 `320px` 逻辑宽度溢出检查；多微信号真机明确记为受限未验。

---

## 3. TDD 与停止条件（执行 Agent 必须遵守）

- **先红后绿**：Track A/B 每项功能先写失败测试（重点覆盖：内容安全拦截/超时 fail-closed、私密特征零泄漏、AI 匹配降级规则、课表轨迹不上传、可信条 `checked=false` 不伪装绿标、`transparency` 不漏隐私），再写最小实现，再跑绿。
- **门禁回归**：每批结束后必须通过 `npm run typecheck`、`npm test`、`npm run verify:lost-found-phase2`、`npm run eval:lost-found -- recall`、`npm ci --ignore-scripts --prefix dist/cloudfunctions/lost-found && npm run verify:lost-found-phase3`、`npm run check:national:static`、`npm run docs:check`。
- **停止条件**：任何单批真实 AI 调用命中 `quota_exhausted`、内容安全通道异常（非预期 401/`-501001`）、未知费用或预算超限，立即停止后续付费请求并原样报告现场。
