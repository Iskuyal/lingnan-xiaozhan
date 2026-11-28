# 失物招领受控体验 · 阶段 3 运行与验收手册

日期：2026-11-27。分支 `codex-lost-found-controlled-experience`（隔离工作树，不合入 `main`）。
阶段二终版（本阶段起点）：`94a1a5e8789ddfafc5a725cc2a6897534aff336e`。

范围依据[受控体验计划](../../planning/lost-found-controlled-experience-2026-11-26.md)第 3 阶段与
[执行提示词](../../tasks/lost-found-controlled-experience-prompt.md)阶段 3，部署关卡依据
[部署与环境复核](../../development/cloud/deployment.md) 2026-10-29 条、环境信息依据
[云开发手册](../../development/cloud/README.md)。

> **本手册的诚实边界。** 截至本文写作时，本机**不具备**阶段三真实云验证所需的任一资源：
> 隔离测试环境 ID、微信开发者工具（未安装，无 CLI 与模拟器）、CLI 登录令牌、
> A/B/C 三个受邀测试账号、真机。因此本文分两部分：
> **第一部分**是已经在本机执行并留下证据的离线门禁（`npm run verify:lost-found-phase3`，23 项通过 / 0 失败）；
> **第二部分**是**待授权执行**的真实云手册，逐项写明前置资源与判据——在负责人提供资源并明确授权前，
> 不执行、也不伪造其结论。逐项状态与缺口清单见第 7、8 节。

---

## 0. 结论速览

| 维度 | 状态 | 依据 |
| --- | --- | --- |
| 离线门禁（开关、名单、越权、深链、主路径、幂等） | **已完成**，23 项通过 / 0 失败 | `npm run verify:lost-found-phase3`，第 1 节 |
| 函数级依赖锁定与审计 | **已完成**，锁 104 个传递依赖、`npm audit` 0 漏洞、无原生 `.node` | 第 2 节 |
| 部署命令与先后端后前端顺序 | **已写明**，未执行 | 第 3 节 |
| 集合与安全规则、索引清单 | **已写明**，未在云端配置 | 第 4 节 |
| 三角色走查表（A/B/C） | **已写明**，离线跑了主路径与两条拒绝；真云/真机未跑 | 第 5 节 |
| 云函数部署、版本回读、真实集合权限 | **未执行**（缺环境与令牌） | 第 7 节 R1–R4 |
| A/B 双账号真机主路径、并发、弱网 | **未执行**（缺账号与设备） | 第 7 节 R5–R8 |
| 样本清理与开关关闭复核 | **未执行**（依赖真实云） | 第 7 节 R9–R10 |

---

## 1. 离线门禁：已执行的部分

```bash
npm run build
npm ci --ignore-scripts --prefix dist/cloudfunctions/lost-found
npm run verify:lost-found-phase3
```

> **执行顺序不能换。** `npm run build` 与 `npm test` 都会**重建 `dist` 并清空它**，
> 连带删掉上一步装好的 `node_modules`。所以顺序必须是 **build → `npm ci` → 门禁**。
> 若先跑了 `npm test`，`G8-E`（原生 `.node` 扫描）会退回 `BLOCKED`——脚本会在该项的说明里
> 直接写出补救命令，不会把它算成通过。

脚本 `scripts/verify-lost-found-phase3.cjs` 只做一件事：**把下面这些原本靠人眼看的门禁项变成断言**。
它不碰生产云，不读任何凭据，三角色一律用占位串（`openid-role-a-publisher` 等）。

实测输出（2026-11-27，Node v24.16.0）：

```
PASS    G1-A  开关关闭时 A 的 18 个动作 + 1 个拼错 action 全部被拒且无数据泄漏
PASS    G1-B  开关关闭时 B 的 18 个动作 + 1 个拼错 action 全部被拒且无数据泄漏
PASS    G1-C  开关关闭时 C 的 18 个动作 + 1 个拼错 action 全部被拒且无数据泄漏
PASS    G2-C  开关打开但 C 未受邀:只读动作全部被拒且无业务数据
PASS    G2-A  开关打开且 A 受邀:正常进入,受控分支不误伤
PASS    G3    客户端在 event 里塞 __gate/enabled/allowlist 均无法开闸
PASS    G3-B  开关字符串 8 个非 true 取值一律按关闭处理
PASS    G4-A  代码里实际引用 8 个集合,与手册的 8 个逐项一致
PASS    G4-B  小程序端没有任何集合名字面量:全部读写只能经云函数管理端
PASS    G5-lost-found         深链直达落在受控拒绝态,无写入口
PASS    G5-lost-found/mine    深链直达落在受控拒绝态,无写入口
PASS    G5-lost-found/publish 深链直达落在受控拒绝态,无写入口
PASS    G5-lost-found/detail  深链直达落在受控拒绝态,无写入口
PASS    G5-lost-found/claim   深链直达落在受控拒绝态,无写入口
PASS    G6    主路径离线走查 8 步全部成立
PASS    G7-C  C 读 A 帖的申请列表被拒,且不带任何业务数据
PASS    G7-B  B 不能自审:forbidden
PASS    G7-Idem  同编号重复确认幂等:两次都成功,申请仍停在待对方确认(不重复推进)
PASS    G8-A  wx-server-sdk 直接依赖固定为 4.0.2
PASS    G8-B  函数级锁文件存在,锁定 104 个传递依赖
PASS    G8-C  overrides 与 ai / timetable / newsSync 四函数同口径
PASS    G8-D  部署产物 index.js 含受控闸门读取(环境变量名齐全)
PASS    G8-E  部署依赖中没有需要按目标平台构建的 .node / binding.gyp

离线通过 23 项 · 失败 0 项 · 待真云/真机验证 10 项
```

机器可读明细落盘在 `artifacts/lost-found/phase3-offline-gate.json`（`artifacts/` 按 `.gitignore` 不入库，
按需重跑即可复现）。

**G6 主路径的 8 步**（每一步都断言了库内实际状态，不是只看返回值）：

1. A 发布拾获帖 → `postId`；
2. B 在拾获列表按 `type=found` 检索到该帖；
3. B 提交认领 → `claimId`；
4. A 要求补充（`needs_more_info`）；
5. B 从「我的认领」读到需补充，补充后重交回到 `pending`；
6. A 复核通过（`accepted`）；
7. A 单方确认 → **申请仍 `accepted`**（不得提前结案）；
8. B 第二方确认 → 申请 `completed` **且** 帖子 `resolved` **且** `resolvedClaimId` 指向本条，三者一致。

**这一步不证明什么**：它跑在内存 db 桩与 vm 页面桩上（`tests/lost-found-db-stub.cjs`、
`tests/lost-found-page-harness.cjs`），不覆盖真实云数据库的权限、索引、超时、并发时钟，
也不覆盖真机渲染。第 7 节逐项标注。

---

## 2. 函数级依赖锁定与审计（已完成）

`cloudfunctions/lost-found` 此前**没有** `package-lock.json`（另外三个函数都有），
`wx-server-sdk` 的传递依赖因此无约束。本轮补齐，做法与既有三函数同口径。

### 2.1 为什么必须加 `overrides`

只跑 `npm install --package-lock-only --ignore-scripts`（不加 `overrides`）时实测：

```
audited 101 packages
6 vulnerabilities (1 moderate, 5 high)
```

`wx-server-sdk@4.0.2` 的传递依赖带着 `axios` / `qs` / `lodash.set` / `lodash.unset` 的旧版本通告。
这与[部署文档](../../development/cloud/deployment.md) 2026-10-29 条记录的现象一致
（该轮在三条函数下载包里复现过：`--remote-npm-install` 部署后实际依赖仍命中通告）。
`ai` / `timetable` / `newsSync` 三函数都用同一组 `overrides` 解决，`lost-found` 必须一致，
否则同一份运行时依赖在两个函数里是两个安全口径。

`cloudfunctions/lost-found/package.json` 现在与另外三函数完全同构：

```json
{
  "dependencies": { "wx-server-sdk": "4.0.2" },
  "overrides": {
    "axios": "0.34.0",
    "qs": "6.16.1",
    "lodash.set": "npm:set-value@4.1.0",
    "lodash.unset": "4.18.0"
  }
}
```

### 2.2 实测结果

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 生成锁文件 | `cd cloudfunctions/lost-found && npm install --package-lock-only --ignore-scripts` | `audited 105 packages`，**0 vulnerabilities**，`lockfileVersion: 3` |
| 锁文件条目数 | 读 `package-lock.json` | **104** 个传递依赖条目（另加根条目） |
| 直接依赖 | 读锁文件 | `wx-server-sdk` = **4.0.2** |
| 覆盖生效 | 读锁文件 | `axios` 0.34.0、`qs` 6.16.1、`lodash.set` → `set-value` 4.1.0（别名）、`lodash.unset` 4.18.0 |
| 锁与磁盘一致性 | 逐条比对 `package-lock.json` 与 `dist/.../node_modules/*/package.json` | 104/104 一致，**0 缺失、0 版本不符** |
| 函数级审计 | `npm audit --prefix dist/cloudfunctions/lost-found --audit-level=low` | `found 0 vulnerabilities` |
| 原生模块 | 递归找 `*.node` / `binding.gyp` | **无**（不存在需要按目标平台构建的模块，可安全上传 Linux 运行时） |

> **为什么要在 `dist` 而不是源码目录装。** 部署上传的是 `dist/cloudfunctions/lost-found`，
> 只有装在那里的 `node_modules` 才会随包上传。在 `cloudfunctions/lost-found` 下装的那份不会被部署，
> 也不能拿来判「上线的是什么」。

---

## 3. 部署命令与顺序（已写明，未执行）

严格按[部署文档](../../development/cloud/deployment.md) 2026-10-29 关卡，**这个顺序不能改**：

```bash
# 1) 先备份旧函数包(代码回退用)。环境变量另按实际能取得的字段登记,
#    不把代码包称为完整环境备份。
#    控制台 → 云开发 → 云函数 → lost-found → 下载代码包
#    留档到 artifacts/rollback-<日期>/lost-found/  (artifacts/ 已 gitignore,只在执行机上)

# 2) 从已通过 CI 的提交构建
npm run build

# 3) 独立安装部署依赖(源码目录与 dist 两处都要,dist 那份才是上线的)
npm ci --ignore-scripts --prefix dist/cloudfunctions/lost-found

# 4) 【关键】安装完依赖后不要再执行 build —— build 会清空 dist,把上面装好的 node_modules 一起删掉

# 5) 部署:不加 --remote-npm-install / -r,随包上传已干净安装的 node_modules
cli cloud functions deploy \
  --env <隔离环境 ID> \
  --names lost-found \
  --project <dist 绝对路径>

# 6) 完整下载回读,分别核对
#    - 根文件哈希是否与本地构建一致
#    - node_modules 里实际安装的包版本是否与锁文件一致(v- 不是同一个结论)
#    - 是否仍有安全通告
#    不把"实际安装版本与锁文件一致"和"运行依赖安全"混成一个结论
```

**顺序硬约束：先后端、后前端。** 阶段二到阶段三没有新增 action（18 个 action 在阶段二已全部存在），
但前端依赖服务端返回的 `data.settlement` / `data.settledByServer` / `data.reconciled` / `data.state`
这些**账号与状态字段**。先发前端会撞上「线上旧版本不会返回这些字段」，页面会停在错误的态。
所以：**云函数部署并回读确认 → 再发布小程序前端**。

**为什么不用 `--remote-npm-install`。** 2026-10-29 实测：远端安装会让实际依赖绕过锁文件，
命中 `axios` / `lodash.set` / `lodash.unset` 通告。只有在本地 `npm ci --ignore-scripts` 装好、
随包上传，锁文件才真的约束住运行时。

### 3.1 部署后必须回读的字段

| 项 | 读法 | 判据 |
| --- | --- | --- |
| 函数状态 | `cli cloud functions info` | Active |
| 运行时 | 同上 | 与既有三函数一致的 Nodejs16.13 |
| 超时 | 同上 | 20 秒（阶段二已在控制台调大并读回确认） |
| 根文件哈希 | `cli cloud functions download` 后比对 | `index.js` 等与本地 `dist` 构建逐字节一致 |
| 实际依赖版本 | 下载包的 `node_modules/*/package.json` | 与 `package-lock.json` 104 条一致 |
| `LOST_FOUND_ENABLED` | 控制台函数配置 | 测试期间 `true`，测试结束必须回到 `false`（或删除该变量） |
| `LOST_FOUND_ALLOWLIST` | 控制台函数配置 | **只填 A、B 两个 OpenID**，C 不在名单内 |

> **凭据纪律。** 环境变量值、CLI 令牌、真实 OpenID **不得**出现在仓库、日志、截图、提交说明里。
> 本手册与证据目录一律用 `openid-role-a-publisher` / `openid-role-b-claimant` / `openid-role-c-bystander`
> 这类占位串。截图时必须先遮住 OpenID 与令牌。

---

## 4. 集合与安全规则、索引（已写明，未在云端配置）

### 4.1 八个集合与安全规则

代码里实际引用的集合（`G4-A` 逐项断言，与本节一一对应）：

| # | 集合 | 作用 | 安全规则 |
| --- | --- | --- | --- |
| 1 | `lost_found_posts` | 帖子公开字段与业务状态（**不含**私密特征、精确时间地点）；含 `resolvedClaimId` | `{"read": false, "write": false}` |
| 2 | `lost_found_post_private` | `verificationTraits`、精确时间地点、授权与删除计划 | `{"read": false, "write": false}` |
| 3 | `lost_found_claims` | 认领申请：结构化核验回答、状态、双方确认时间 | `{"read": false, "write": false}` |
| 4 | `lost_found_claim_slots` | 活跃申请槽位（同帖同人一条），终态即释放 | `{"read": false, "write": false}` |
| 5 | `lost_found_matches` | 规则候选对、结构化解释、rank、失效时间、反馈 | `{"read": false, "write": false}` |
| 6 | `lost_found_audit_events` | 审计事件（状态变更、敏感访问、举报）；不存图片/提示词/密钥 | `{"read": false, "write": false}` |
| 7 | `lost_found_write_intents` | 写入占位（`settled` 表示业务表已写成功），收尾完成即删 | `{"read": false, "write": false}` |
| 8 | `lost_found_write_receipts` | 写入回执（账号/类型/目标/编号 + 摘要），永不删 | `{"read": false, "write": false}` |

> **一律客户端不可直读直写。** 这是本阶段最重要的一条配置。
> 领域文档第 4 节把 `lost_found_posts` 写成「公开只读」，但**本阶段不采用**：
> 公开字段的投影由云函数按身份完成（`publicView` / 本人视图 / 双方视图三种），
> 若把 `posts` 开成客户端可读，私密核验特征之外的一切都能被枚举——包括草稿与已关闭帖。
> 全部读写经云函数管理端（云函数属管理端，不受安全规则限制），是本阶段的安全基线。
>
> **为什么不用预设「所有用户不可读写」。** 与 `news_articles` 用自定义规则的同一理由：
> 预设依赖登录态，行为随平台口径变化；显式写 `{"read": false, "write": false}` 不留解释空间。

`G4-B` 已断言：小程序端**没有任何**这 8 个集合名字面量，不存在绕过云函数的直连路径。

### 4.2 建议索引

云数据库对大集合的 `where` 查询若无可命中索引会全表扫。按代码里真实的查询形态给建议
（左列是真实调用点，不是猜的）：

| 集合 | 索引字段 | 服务的调用 | 不加的后果 |
| --- | --- | --- | --- |
| `lost_found_claims` | `claimantOpenId` | `getMyClaims`、`listPendingRecoveries`（认领人侧） | 每次进「我的认领」全表扫 |
| `lost_found_claims` | `postId` | `listClaimsForPost`、`listPendingRecoveries`（帖主侧按帖反查）、`closeOtherClaims` | 每条帖的申请列表全表扫；帖主侧按帖循环，放大量 × 帖子数 |
| `lost_found_claims` | `postId + claimantOpenId` | `submitClaim`（防重复提交） | 每次认领全表扫 |
| `lost_found_claims` | `claimId` | `readClaim`、各处条件更新 | 单条读取退化为扫描 |
| `lost_found_posts` | `ownerOpenId` | `getMyPosts`、`listPendingRecoveries`（帖主侧） | 每次进「我的发布」全表扫 |
| `lost_found_posts` | `deleted` | `listPosts`、`ruleRecall` 的候选池 | 列表与候选全表扫 |
| `lost_found_posts` | `postId` | `readPost`、各处条件更新 | 单条读取退化为扫描 |
| `lost_found_matches` | `sourcePostId` | `listMatches` | 每次看候选全表扫 |
| `lost_found_write_intents` | `_id`（默认主键） | `takeoverIntent` 按 `_id + createdAt` 条件更新 | 已有 `_id` 唯一索引，无需新建 |
| `lost_found_write_receipts` | `_id`（默认主键） | 回执按键取回 | 已有 `_id` 唯一索引，无需新建 |

> **受控体验的规模边界要先说清。** `listPosts` 与 `ruleRecall` 的候选池都是
> `where({ deleted: false })` 后**在内存里过滤与分页**，没有 `.limit()`。
> 云数据库单次 `get()` 有返回条数上限（服务端默认 100 条），所以：
> **受控体验的样本量必须控制在 100 条以内**，否则列表与候选会静默丢数据——
> 这是本阶段的已知边界，不是缺陷修复范围。真实试点前要改成服务端分页 + 索引计数。
> 走查时用第 5 节的清理步骤把样本压在限额内。

### 4.3 受控环境变量

| 变量 | 默认 | 测试期间 | 说明 |
| --- | --- | --- | --- |
| `LOST_FOUND_ENABLED` | **不设 / `false`**（关闭） | `true` | 只认 `true` / `'true'` / `'1'`。`'false'`、`'0'`、`'yes'`、空串、带空格都按关闭处理（`G3-B` 已断言 8 种取值） |
| `LOST_FOUND_ALLOWLIST` | 空（无人放行） | `openid-A,openid-B` | 英文逗号分隔，服务端按小写归一后**整项相等**才匹配；C 不得在此 |

`G1-*` 已断言：开关关闭时 A/B/C 三个角色各 18 个 action + 1 个拼错 action 全部返回
`forbidden` 且 `data` 为空——拒绝时既不回显入参，也不区分「未受邀」与「action 不存在」，
所以「被拒」本身不能当成存在性探针。
`G3` 已断言：客户端在 `event` 里塞 `__gate` / `enabled` / `allowlist` 均无法开闸——
闸门在模块作用域，`event` 由 `callFunction({data})` 原样送达，任何客户端字段都不参与判定。

---

## 5. 三个角色与走查表

### 5.1 样本（团队自制，无真实个人信息）

沿用阶段一的钥匙与水杯样本，**不含**真实姓名、学号、手机号、微信号、精确宿舍或座位：

| 样本 | 类型 | 类别 | 区域 | 公开描述 | 私密核验特征 |
| --- | --- | --- | --- | --- | --- |
| S1 钥匙 | 拾获（`found`） | 钥匙 | 一教 | 蓝色挂绳，共三把，其中一把是车钥匙 | 挂绳内侧写着两个字（内容不公开） |
| S2 水杯 | 拾获（`found`） | 水杯 | 图书馆 | 白色保温杯，杯身有贴纸 | 杯底有一道划痕 |
| S3 钥匙（干扰） | 拾获（`found`） | 钥匙 | 二教 | 黑色挂绳，两把钥匙 | 挂绳没有字 |
| S4 丢失（B 的登记） | 丢失（`lost`） | 钥匙 | 一教 | 一串钥匙，蓝色挂绳 | 车钥匙是后来配的 |

| 角色 | 占位 OpenID | 在名单内 | 职责 |
| --- | --- | --- | --- |
| A 发布者 | `openid-role-a-publisher` | 是 | 发布 S1/S2/S3、审核 B 的申请、确认交接 |
| B 认领人 | `openid-role-b-claimant` | 是 | 发布 S4、检索候选、提交认领、补充核验、确认交接 |
| C 旁观者 | `openid-role-c-bystander` | **否** | 只做越权尝试与可见性核对 |

### 5.2 走查项

「离线」列是 `verify:lost-found-phase3` 已覆盖的项；「真云/真机」列待授权执行，判据写在同一行。

| # | 场景 | 步骤 | 预期 | 离线 | 真云/真机判据 |
| --- | --- | --- | --- | --- | --- |
| ① | **入口关闭** | `LOST_FOUND_ENABLED=false`，三个角色各自打开校园页 | 校园页**不渲染**第三张卡片（连「有这个功能」都看不到） | `G1-*` 已断言服务端全拒 | 真机截图：校园页只有两张原有卡片 |
| ① | 入口关闭 · 深链直达 | 直接跳 `pages/lost-found/{index,publish,detail,claim,mine}`（带 `postId`/`claimId` 参数） | 五个页面全部落在**受控拒绝态**：`gateBlocked=true`、`error` 为空、有「返回校园」入口、**不渲染任何表单或写入按钮** | `G5-*` 5 项已断言 | 真机逐个跳转并截图，确认无表单、无按钮 |
| ① | 入口关闭 · 云函数直接调用 | 开发者工具控制台直接 `wx.cloud.callFunction({name:'lost-found', data:{action:'listPosts'}})` | `ok:false` / `failureClass:'forbidden'` / `data:{}` | `G1-*` 18 action + 1 拼错 action | 真实云上重跑同三条，确认环境变量真的生效 |
| ② | **C 越权** | C 打开校园页、再深链直达五个页面 | 卡片不渲染；页面全部受控拒绝 | `G2-C`、`G5-*` | 真机用 C 账号重跑 |
| ② | C 直读集合 | 控制台 `wx.cloud.database().collection('lost_found_posts').get()`（8 个集合逐个试） | 全部 `DATABASE_PERMISSION_DENIED` | `G4-B` 只证明代码无直连，**平台权限测不出** | **必须真云**：8 个集合逐个试读试写，记录返回码 |
| ③ | **A 发布** | A 打开发布页，填 S1，不填私密特征 | 拒绝发布并提示保留一项只有当事人知道的特征 | 阶段二用例已覆盖 | 真机走一遍，截图提示文案 |
| ③ | A 发布成功 | A 填完 S1 发布 | 成功；列表出现该帖；**公开视图不含私密特征** | `G6` 第 1–2 步 | 真机：A 自己看详情能看到特征，B 看不到 |
| ③ | **B 列表与候选** | B 发布 S4（丢失），在拾获列表筛「钥匙」，再看 S4 的候选 | 拾获列表能搜到 S1；S4 的候选里 S1 排在 S3 之前 | `G6` 第 2 步（列表）；候选另由 `eval:lost-found -- recall` 覆盖 | 真机看候选解释里的相符点/冲突点/不确定性，确认**不含**私密特征 |
| ③ | **B 提交认领** | B 对 S1 提交认领，填核验回答 | 成功；状态 `pending`；A 的申请列表出现 | `G6` 第 3 步 | 真机提交并截图 |
| ③ | **A 要求补充** | A 打开申请，选「需补充」，写一句要求 | 申请转 `needs_more_info`；B 侧「我的认领」显示需补充 | `G6` 第 4–5 步 | 真机：A 侧操作后 B 侧刷新可见 |
| ③ | **B 退出重进补交** | B 杀掉小程序重进 → 我的认领 → 看到需补充 → 补交 | 重进后仍能找到该条（不靠内存）；补交后回到 `pending` | `G6` 第 5 步 | 真机**必须**杀进程重进，这是阶段二专门修的入口缺口 |
| ③ | **A 复核通过** | A 选「通过」 | 申请 `accepted`；帖子 `verifying`；双方都看到可进交接 | `G6` 第 6 步 | 真机 |
| ③ | **单方确认** | A 点「我已交付」 | 页面显示「**待对方确认**」；申请**仍 `accepted`**，不提前结案 | `G6` 第 7 步已断言不得提前结案 | 真机：B 侧刷新看到「待我确认」 |
| ③ | **双方确认结案** | B 点「我已接收」 | 申请 `completed` + 帖子 `resolved` + `resolvedClaimId` 指向本条；候选与可认领列表**立刻**不再出现该帖 | `G6` 第 8 步已断言三者一致 | 真机：两台设备各自刷新确认一致 |
| ③ | **并发确认** | A/B 在同一步骤同时点确认 | 只有一方成功推进，另一方得到一致结果；**不得**出现两个 `completed` 或帖子被两条申请各写一次 | 离线只能用故障注入造确定性交错 | **必须真机双账号**；重复 3 次以上 |
| ③ | **半结案核对** | 造出「两个时间戳都在、申请仍 accepted、帖子仍 verifying」后重进 | 页面显示「结案还没完成」并保留核对入口；带**原编号**重放 `confirmHandover` 可补完 | 阶段二第八/九轮已覆盖 | 真机弱网下自然产生更快，按阶段二手册执行 |
| ③ | **相似干扰或拒绝** | A 拒绝 B 的申请（另开一条 C 不到场的记录） | 申请 `rejected`；帖子回到可认领；B 侧看到拒绝原因 | `G7-B` 反向已断言 B 不能自审 | 真机 |
| ③ | **弱网/断网失败核对** | 提交后立刻断网，再恢复 | 页面进「结果待核实」并**锁住**重试；恢复后用 `checkWrite` 核对：`committed` 才收尾、`absent` 才允许沿用同编号重试、`unknown` 继续锁 | 阶段二用例覆盖三态 | **必须真机**切网络；记录锁是否真的挡住第二次点击 |
| ③ | **样本清理** | 按第 6 节清理 | 8 个集合测试前缀残余为 0 | 无（离线无真实数据） | **必须真云**：清理后逐集合 `count()` 与清理前记录数对账 |

---

## 6. 样本清理与即时回退

### 6.1 清理前必须留下的记录

1. 清理前逐集合 `count()` 的**原始数字**（8 个集合）；
2. 本次测试涉及的 `postId` / `claimId` / `clientToken` 清单（从「我的发布 / 我的认领」截图取，
   **不要**从数据库导出含 OpenID 的行）；
3. 环境变量的当前取值（`LOST_FOUND_ENABLED` / `LOST_FOUND_ALLOWLIST` 的**存在性**，
   值只写「已配置 A/B 两个」，不写真实 OpenID）。

### 6.2 清理步骤

```text
顺序：先清业务数据 → 再清记账数据 → 最后关开关。
反过来做会让「关开关」之后仍留着一个能回答「上次写没写」的回执。

1) lost_found_matches         按 sourcePostId ∈ 本次测试 postId 删除
2) lost_found_claims          按 postId ∈ 本次测试 postId 删除
3) lost_found_claim_slots     按 postId ∈ 本次测试 postId 删除（终态本应已释放，这里兜底）
4) lost_found_post_private    按 _id ∈ 本次测试 postId 删除
5) lost_found_posts           按 postId ∈ 本次测试 postId 删除
6) lost_found_write_intents   按 postId/claimId ∈ 本次测试范围删除（残骸）
7) lost_found_write_receipts  按 postId/claimId ∈ 本次测试范围删除
   （永不删是产品语义；测试样本属例外，必须清掉，否则下次同编号会被判成重放）
8) lost_found_audit_events    按本次测试的 actorOpenId（A/B 两个）删除
9) 逐集合 count() 复核 → 与清理前数字对账 → 本次新增必须为 0
```

> **不要用 `_openid` 前缀猜。** 集合里的身份字段是业务字段（`ownerOpenId` / `claimantOpenId` /
> `actorOpenId`），不是平台的 `_openid`。按 `_openid` 删会漏。

### 6.3 回退

| 层次 | 动作 | 判据 |
| --- | --- | --- |
| 代码回退 | 用第 3 节第 1 步备份的旧函数包重新部署 | 回读根文件哈希等于备份包 |
| 配置回退 | `LOST_FOUND_ENABLED` 改回 `false`（或删除该变量） | 校园页第三卡片消失；深链直达回到受控拒绝态 |
| 名单回退 | `LOST_FOUND_ALLOWLIST` 清空 | A/B 也进不去 |
| 前端回退 | 小程序前端回滚到上一版 | 入口不可见即可（旧版前端对新服务端是兼容的：多出的字段被忽略） |

**前端回退比后端回退安全。** 新服务端 + 旧前端：多出来的 `data.state` / `settlement` 等字段
旧版不认识，会被 `asPost` / `asClaim` 的形状判断忽略，页面按旧逻辑走，不会崩。
**旧服务端 + 新前端**才会出问题（页面等不到这些字段），所以顺序必须是先后端后前端。

### 6.4 关闭开关后的复测（必做）

1. 三个角色各自打开校园页 → 第三卡片不渲染；
2. 五个页面逐个深链直达 → 全部受控拒绝态、无写入口；
3. 云函数直接调 `listPosts` → `forbidden` + `data:{}`；
4. C 直读 8 个集合 → 全部 `DATABASE_PERMISSION_DENIED`（这条与开关无关，是安全规则的兜底）。

---

## 7. 本机未执行的项与原因（逐项）

以下 10 项由 `verify:lost-found-phase3` 打印为 `BLOCKED`——**不是通过**：

| ID | 项 | 缺什么 | 谁能提供 |
| --- | --- | --- | --- |
| R1 | 云函数实际部署与版本回读 | 隔离测试环境 ID；微信开发者工具（含 CLI）与登录令牌 | 负责人 |
| R2 | 8 个集合的创建与安全规则 | 隔离环境控制台权限 | 负责人 |
| R3 | 索引在云端实际生效并测读放大 | 同上 | 负责人 |
| R4 | 客户端直读/直写被拒 | 开发者工具或真机 + 已配置规则的集合 | 负责人 |
| R5 | A/B 双账号真实身份主路径 | A、B 两个受邀测试 OpenID 与两台设备 | 负责人 |
| R6 | C 越权拒绝（真实身份） | C 的测试 OpenID | 负责人 |
| R7 | 并发确认 | 两台真机同步骤同时操作 | 负责人 |
| R8 | 弱网/断网失败核对与重试 | 真机可切网络 | 负责人 |
| R9 | 样本清理残余为 0 | 云数据库读写 | 负责人 |
| R10 | 关闭开关后真实链路复测 | 能改云端环境变量 + 真机 | 负责人 |

**本机环境实测**：`微信web开发者工具` 未安装在常见路径
（`C:\Program Files (x86)\Tencent\微信web开发者工具\cli.bat`、
`C:\Program Files\Tencent\微信web开发者工具\cli.bat`、
`%LOCALAPPDATA%\Programs\微信web开发者工具\cli.bat` 均不存在），
`C:\Program Files (x86)\Tencent` 下只有 `Androws` / `UpdateSvr` / `WeType`。
因此没有模拟器、没有 CLI、也没有可用的登录态。

---

## 8. 需要负责人提供的最小信息与确认动作

按「给了就能立刻执行」的粒度列，不含任何凭据明文：

1. **隔离测试环境 ID**（形如 `cloudbase-xxxxxxxxxxxx`）。若与生产共用同一环境，
   请先明确一句「允许在该环境的 `lost_found_*` 集合上写入并清理测试样本」——否则本阶段只停在离线证据。
2. **微信开发者工具的安装与登录**：本机需安装开发者工具并登录项目 AppID 对应的账号，
   以便取得 CLI（`cli cloud functions deploy/download`、自动化桥）。
   请确认允许用 CLI 部署到第 1 条的隔离环境。
3. **A、B 两个受邀测试微信号**，以及 **C 的旁观测试微信号**。
   只需在控制台把 A/B 的 OpenID 填进 `LOST_FOUND_ALLOWLIST`——**不要**把 OpenID 贴进对话或提交。
   提供方式建议：负责人自己在控制台填，本会话只核对「名单里有 2 项」。
4. **两台真机**（型号不限，需能装同一小程序版本；建议一台 iOS 一台 Android 以覆盖渲染差异），
   并在走查时记录：设备型号 / 系统版本 / 微信版本 / 角色 / 步骤 / 预期 / 实测。
5. **确认动作**：一句明确的「同意在隔离环境 E 上按本手册第 3–6 节执行部署、配置、走查与清理」。
   在此之前不执行任何云端写入。

---

## 9. 与阶段二的衔接

- 阶段二终版 `94a1a5e` 已冻结；本阶段起点即该提交，`git diff --check 94a1a5e..HEAD` 为 0 退出码。
- 阶段二的全部结论仍只来自内存桩 + 页面桩；本阶段把它们**换成了可执行门禁**
  （`verify:lost-found-phase3` 23 项），但没有一条变成真实云证据。
- 阶段二的 37 项专项门禁与 1432 项全量测试在本阶段继续全绿（第 10 节）。

---

## 10. 本阶段实跑命令与结果

见[阶段三证据记录](README-phase3-delivery.md)与 `docs/status.md` 顶部条目。
