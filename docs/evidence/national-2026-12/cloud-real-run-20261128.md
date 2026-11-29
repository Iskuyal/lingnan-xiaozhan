# 阶段 2 真实云执行现场（2026-11-28 夜间）

批次：阶段 2 · 批次 2 · Track C + Track D 真实云闭环
授权：负责人于 2026-11-28 明确授权部署批次 1 更新后的 `ai` 与 `lost-found`，并执行真实首评
状态：**部署已完成并回读一致；真实首评在内容安全通道被阻断，按止损规则停止**

---

## 1. 令牌与环境（敏感值不入档）

- `WECHAT_DEVTOOLS_CLI_TOKEN` 由负责人经会话注入，**只存在于执行进程环境**，未打印、未写入任何文件、证据、截图或提交。
- 本文件与所有产物中出现的都只是变量名，不含值。

## 2. 部署前回读（旧包已备份）

`cli cloud functions info`（部署前）：

| 函数 | status | timeout | runtime |
| --- | --- | --- | --- |
| ai | Active | 60 | Nodejs16.13 |
| timetable | Active | 20 | Nodejs16.13 |
| lost-found | Active | 20 | Nodejs16.13 |

旧包完整下载留档至 `artifacts/rollback-2026-11-28/{ai,timetable,lost-found}/`（`artifacts/` 已 gitignore，只在执行机上）：

| 函数 | 文件数 | 字节 |
| --- | --- | --- |
| ai | 5,883 | 23,830,665 |
| lost-found | 5,779 | 23,457,809 |
| timetable | 5,898 | 31,730,531 |

**旧线上确认尚未包含批次 1 改动**（这就是要部署的原因）：

- `lost-found`：无 `moderation.js`、无 `drafts.js`；`config.json` 的 `permissions.openapi` 为**空数组**。
- `ai`：`index.js` 不含 `transparency`（`elapsedMs` 已有，是更早版本就带的）。

## 3. 部署执行（严格按关卡顺序）

```text
npm run build
  → 部门动态语料 5 个组织 / 升学语料 4 份材料 25 段落 adv-corpus-71b5cec1700d / 答辩材料 2 份
  → dist/cloudfunctions/{ai,timetable,lost-found} 生成
npm ci --ignore-scripts --prefix dist/cloudfunctions/ai          → 0 vulnerabilities
npm ci --ignore-scripts --prefix dist/cloudfunctions/lost-found  → 0 vulnerabilities
【此后未再执行 build/test，dist 保持安装后的状态】
cli cloud functions deploy --env <ENV> --names ai lost-found --project <dist>
  （不加 --remote-npm-install，依赖随包上传）
```

部署结果：`ai` success=true / 5,883 files / 7.0 MB；`lost-found` success=true / 5,781 files / 6.8 MB。

### 3.1 部署后回读判据

| 判据 | ai | lost-found |
| --- | --- | --- |
| 根文件逐字节一致（SHA256） | **22/22 identical，0 diff，0 missing** | **16/16 identical，0 diff，0 missing** |
| 锁文件条目与实际安装版本一致 | **106/106 match，0 版本差，0 缺失** | **104/104 match，0 版本差，0 缺失** |
| 直接依赖 | `wx-server-sdk` 4.0.2 | `wx-server-sdk` 4.0.2 |
| 函数状态 | Active / 60s / Nodejs16.13 | Active / 20s / Nodejs16.13 |

批次 1 特征在**回读包**里逐项确认（不是看本地 `dist`）：

- `ai/index.js` 含 `transparency`（line 73）；`ai/config.json` = `["security.msgSecCheck","security.imgSecCheck"]`。
- `lost-found/moderation.js`、`lost-found/drafts.js` 均存在；`lost-found/config.json` = `["security.msgSecCheck"]`。

> **"实际安装版本与锁文件一致"和"运行依赖安全"是两个结论**，本节只给前者；后者的 `npm ci` 审计结果是 0 漏洞，与批次 1 同口径。

## 4. 第 3 步：真实用量回填与严格预检

从小程序端（`probe-ai-raw-response.cjs`，直发模式，云调用由小程序端发起）读回 `usage`：

```text
month 2026-11  calls 94  failures 0  totalTokens 109996
costYuan 0.027506  capYuan 50  warnThresholdYuan 40  warn false  exceeded false
userDailyLimit { day 2026-11-29, used 0, limit 60, remaining 60 }
```

`transparency` 新动作同步实测可用，且**只返回白名单字段**（无 `userKey`、无明细、无个人限额）：

```text
{ month, calls, failures, costYuan, capYuan, warnThresholdYuan, warn, exceeded,
  safetyProvider: "openai", safetyFailMode: "closed" }
```

> **重要发现**：`safetyProvider` 是 **`openai`（第三方审核）**，不是文档里默认的 `wechat`。
> 这直接改变了本次评测的失败模式——不再受 `-501001`（云调用票据）影响，而是受第三方审核的鉴权与额度影响。见第 5 节。

四份 `usage-before-*.json` 已用这份真实结果回填（`status: READY`）。

`npm run check:national` → **严格预检通过，exit 0**。

## 5. 真实首评：被内容安全通道阻断

### 5.1 执行过程

按负责人指定，先跑 3 张原图。第一次运行在第 1 张就失败，**但失败原因是我的执行器有缺陷**：

1. `bands` 是 `runOne` 的 JS 参数，没有放进 `evaluate` 的 payload。automator 序列化函数体后在模拟器执行，闭包变量取不到，
   抛 `ReferenceError` 且整条链一句都没写回，表现为「无响应」。
2. 记录行只取 `result.detail`，而失败发生在客户端管线时 `result` 为空，现场被丢干净。

两处都已修：`bands` 改走 payload；管线加 `started` 标记；上传/识别两段错误分开收口；
记录行新增 `pipelineStage` / `pipelineError`。

修好后逐阶段追踪，管线一路正常：

```text
{"stage":"prepared","cp":true}            ← preparePhotoUpload 返回 cloudPath
{"stage":"uploaded","fid":"cloud://…"}    ← uploadFile 成功
{"stage":"vision","ok":false,"fc":"internal","el":2965}
```

### 5.2 根因（非预期审核故障）

`ai` 返回的 `detail` 原文：

```text
内容安全检测不可用：HTTP 403（鉴权失败，检查 AI_API_KEY 与账号权限）：
{"error":{"message":"The provider refused this request. The refused request wasn't charged.",
"type":"permission_error","code":"upstream_refused"}}
（AI_SAFETY_FAIL_MODE=closed，拒绝调用；可切换第三方适配器或改为 open，见 docs/development/cloud/ai.md）
```

判定：

- 这是**内容安全适配器（`AI_SAFETY_PROVIDER=openai`）被上游拒绝**，属计划第 3 节止损条件里的
  「内容安全通道异常」，**不是**模型不可用、也不是额度用尽。
- `AI_SAFETY_FAIL_MODE=closed` ⇒ fail-closed 会挡住**全部** AI 动作，不只是 `vision`。
- 服务方明确 `The refused request wasn't charged`。

**已实测确认是全局阻断，不是 vision 特有问题**：另发一条最小 `chat`
（`{"action":"chat","feature":"diag-safety","messages":[…]}`）得到**同一个 403**
与同一段 `detail`：

```text
"ok": false, "failureClass": "internal",
"detail": "内容安全检测不可用：HTTP 403（鉴权失败，检查 AI_API_KEY 与账号权限）：{…permission_error,
           code: upstream_refused}…（AI_SAFETY_FAIL_MODE=closed，拒绝调用）"
```

⇒ 部门 14 题、升学 10+4、课表助手 12 题**必然同样失败**，继续跑只会重复消耗失败计数、
拿不到任何有效评测数据。这正是止损规则要求停下来报告的情形。

### 5.3 费用影响

| 项 | 部署前 | 阻断后 | 说明 |
| --- | --- | --- | --- |
| 当月 `calls` | 94 | **98** | +4：3 次 vision + 1 次 chat 诊断，全部为失败调用 |
| 当月 `failures` | 0 | **4** | 4 次全部在内容安全阶段被拒 |
| 当月 `costYuan` | 0.027506 | **0.027506（未变）** | 失败发生在进模型之前，**零模型费用** |

`usage` 与 `transparency` 两个只读探针不产生模型账。**本次真实付费模型调用：0 次**，
没有任何未知费用。

### 5.4 为什么不在本轮自行修复

按止损规则「遇未知费用/非预期审核故障/配额用尽立即停止后续付费请求并报告现场」：

- 切换 `AI_SAFETY_PROVIDER` 或把 `AI_SAFETY_FAIL_MODE` 改 `open` 都要改**线上生产配置**，
  且 `open` 是文档明令「生产不得使用」的逃生口；
- 403 是 `permission_error`，需要有效密钥或账号权限，不是我能从代码侧解决的；
- 继续跑剩余题集只会重复消耗失败计数，拿不到任何有效评测数据。

因此**停止**，不重试、不改配置、不删失败样本。

## 6. 本轮已完成 / 未完成

| 步骤 | 状态 |
| --- | --- |
| 1 回读线上现状并备份旧包 | **完成** |
| 2 部署 `ai` + `lost-found` 并回读哈希/锁文件 | **完成**（22/22、16/16、106/106、104/104 全一致） |
| 2b `lost_found_*` 8 集合安全规则核对 | **未完成**（CLI 无读规则的命令；需控制台或客户端直读实测，见第 7 节） |
| 3 真实用量回填 + `npm run check:national` | **完成**（exit 0） |
| 4a vision 3 张原图首评 | **阻断**（内容安全 403，零模型费用） |
| 4b 部门 14 题 | **未执行**（已实测 `chat` 同样 403，fail-closed 全局阻断） |
| 4c 升学 10+4 题 | **未执行**（同上） |
| 4d 课表助手 12 题 | **未执行**（同上） |
| 5 单账号走查 01–04 屏 + 320px 截图 | **未执行**（AI 卡片全部依赖同一通道；手工文本路径可走但无 AI 态） |
| 6 汇总统计与人工复核清单 | **部分**（统计见本文件；语义复核清单无数据） |

## 7. 恢复真实首评需要什么

任选其一即可解除阻断（都属配置层，需要负责人决定）：

1. **修好第三方审核密钥**：确认 `AI_SAFETY_API_KEY` / `AI_SAFETY_MODEL` / `AI_SAFETY_BASE_URL`
   在服务方仍有效且有权限。按 `docs/development/cloud/ai.md`「恢复第三方审核」一节，先在本地跑
   `npm run probe:safety-key -- --base-url=… --model=…` 验证，**退出码 0 再改线上**，不要在线上试错。
2. **切回微信官方审核**：`AI_SAFETY_PROVIDER=wechat`（默认值）。注意这条要求**从小程序端触发**，
   控制台/CLI 触发会得 `-501001`；本轮已有可用的小程序端通道，切回后即可直接重跑。
3. `AI_SAFETY_FAIL_MODE=open` **不建议**：文档写明生产不得使用，会放行未检测内容上屏。

恢复后直接重跑（脚本已就位，命令见 `docs/tasks/pending.md`）：

```powershell
node scripts/eval-national-vision.cjs --run --only=01-grid.png,02-compact.png,03-card.png
node scripts/eval-national-questions.cjs --scene=department --run
node scripts/eval-national-questions.cjs --scene=advancement --run
node scripts/eval-national-questions.cjs --scene=timetable --run
```

## 8. 8 个集合安全规则的核对方式（本轮未完成）

CLI 只有 `cloud env` 与 `cloud functions` 两组子命令，**没有读数据库安全规则的命令**，所以无法用 CLI 核对。
可行路径两条，都需要一次实操：

1. **客户端直读实测（推荐，比看配置更强）**：在开发者工具控制台对 8 个集合逐个
   `wx.cloud.database().collection('lost_found_posts').get()`，期望全部 `DATABASE_PERMISSION_DENIED`。
   这也正是阶段 3 手册 R4 要的证据。
2. **控制台比对**：云开发控制台 → 数据库 → 每个集合 → 权限设置，逐个确认自定义规则为
   `{"read": false, "write": false}`。

本轮因审核通道阻断未继续，这一项如实记为**未验证**。

## 9. 复现命令与产物位置

- 部署回读包：`artifacts/readback-2026-11-28/{ai,lost-found}/`
- 旧包回退备份：`artifacts/rollback-2026-11-28/{ai,timetable,lost-found}/`
- 用量探针原始返回：`artifacts/verify/usage-probe.json`
- `transparency` 探针原始返回：`artifacts/verify/transparency-probe.json`
- vision 首评记录（含失败现场）：`artifacts/verify/national-vision-first-eval.json`、
  `artifacts/verify/vision-diag.json`

以上均在 `artifacts/` 下，按 `.gitignore` **不入库**。
