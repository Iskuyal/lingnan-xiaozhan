# 失物招领受控体验 · 阶段 2 记录（发布与认领）

日期：2026-11-26。分支 `codex-lost-found-controlled-experience`，基线 `dd55984`（阶段 1 第二次修订提交）。
范围依据[受控体验计划](../../planning/lost-found-controlled-experience-2026-11-26.md)第 2 阶段：
「先交入口 → 发布 → 列表/详情 → 规则候选，再交认领 → 重进查看 → 补充/拒绝/通过 → 双方交接」。

本阶段**改了业务代码**，两段按顺序交付；每段都是先写失败测试（红）、再改实现（绿）。
**停留在阶段二验收，等 Codex 审查**；云端部署、双账号与真机留到阶段 3。

## 1. 定稿收尾（设计，单独提交）

设计从「13–24 共 12 屏、单屏塞 5–11 个态」重切成 **13–27 共 15 屏**，其中 22–24 一屏一份、
26/27 同页两态，新增 25 屏做「同一次操作怎么核对」的权威表。

| 修订 | 落点 |
| --- | --- |
| 第一方成功 → 只进入「等待对方」；第二方成功 → 只进入结案 | 22 屏态 ①②（A/B 镜像）、23 屏态 ③④、24 屏态 ⑤ |
| 单列「没有下一步」的两种情形 | 24 屏态 ⑥（帖子已关闭）、25 屏失败态 A（结果待核实） |
| 公开终态去掉分钟级时间 | 24 屏态 ⑤⑥、26/27 索引行只写「11-25 结案」「11-25 关闭」 |
| 五类写操作各写「怎么核对」 | 25 屏核对表（首次发布 / 存草稿 / 补充核验 / 审核 / 确认交接） |
| 刷新失败保留输入并锁住重试 | 25 屏失败态 A（`.btn-locked`「（刷新后可用）」）、17 屏态 B、18/20 屏 |
| 只有写入前拒绝才允许改后重交 | 25 屏失败态 B（`.valid-reject`）、17 屏态 C |
| 幂等标为阶段二验收目标 | 25 屏图面写三条判据：同方重复确认不改对方字段、同编号重试只一条、同帖同人只一条活跃申请 |
| 私密字段逐列写读者 | [设计说明](../../design/lost-found/README.md)「私密字段的读者」表 + 16 屏、26/27 屏图面 |
| 校验示例一律掩码 | 17 屏 `13800138000` → `138****8000` |
| 校园入口只加第三张卡片 | 13 屏维持既有完整校园页底稿，只插第三卡片（本轮不改） |
| 一屏或同页两态出主审稿 | 22–27 六屏，每屏 ≤2 块主态 |
| `png/` 放 390px，320px 单独存放 | `png/`=390px 主审稿（27 张）、`png-390/` 同内容、`png-320/`=320px（15 张） |

## 2. 阶段二第一段：入口 → 发布 → 列表/详情 → 规则候选

### 2.1 先写的失败测试（红）

`tests/lost-found-phase2-access.test.cjs`，20 项。改实现前实测 **11 过 / 9 失败**：

```
✖ 草稿隔离：非作者凭 postId 读草稿被拒,作者本人可读
✖ 公开字段投影：本人视图额外只有 isOwner 与私密特征两项
✖ 首次发布重试：同一草稿编号重试只留一条帖,不重复写公开表
✖ 部分写入：私密表写失败时不留孤儿公开帖
✖ 部分写入：孤儿帖不进公开列表,作者也读不到
✖ 部分写入：失败后重试成功只留一条,不因失败补偿而丢内容
✖ 关闭原因校验：reason 里出现手机号/微信号被拒,帖子保持原状态
✖ 关闭原因校验：拒绝文案只说事实,不回显用户写的号码
ℹ tests 20  ℹ pass 11  ℹ fail 9
```

受控入口 5 项当时就过——因为 `access.ts` 是新文件，测试随实现一起落地；
它的红时机在「入口是否真的挡住所有 action」上，由页面测试补（见 3.1）。

### 2.2 改了什么

| 项 | 改动 | 文件 |
| --- | --- | --- |
| 受控入口 | 新增 `access.ts`：默认关闭，只认 `true`/`'true'`/`'1'`；受邀名单按小写归一；`guard()` 拒绝时 `data` 恒为空 | `cloudfunctions/lost-found/access.ts` |
| 入口接线 | 15 个 action 全部先过闸门；未授权时深链与正常入口走同一条拒绝路径 | `cloudfunctions/lost-found/index.ts` |
| 草稿隔离 | `getPost` 判 `status === 'draft'` 且非作者 → `forbidden`，与 `listPosts` 的 `isPostActive` 口径一致 | `posts.ts` |
| 幂等发布 | `clientToken`（账号内唯一）；重试命中已有帖返回 `duplicate: true`，不写第二条 | `posts.ts`、`types.ts` |
| 部分写入 | 改成**先私密后公开**；公开写失败时补偿删除私密行，不留孤儿帖 | `posts.ts` |
| 关闭原因校验 | `reason` 过 `hasContactToken`；拒绝时不回显用户写的号码；改条件更新 | `posts.ts` |
| 校园入口 | 用一次最小读取问服务端可否使用；被拒或读取失败都不渲染第三张卡片 | `pages/campus/index.ts`、`.wxml` |
| 列表页受控形态 | `forbidden` 换整页「暂未开放」，不当成可重试的读取失败 | `pages/lost-found/index.ts`、`.wxml` |
| 发布页两类失败 | `pending`（结果待核实，锁重试）与 `rejected`（未提交·需修改）互斥 | `pages/lost-found/publish/index.ts`、`.wxml` |

### 2.3 转绿

```
$ node --test tests/lost-found-phase2-access.test.cjs
ℹ tests 20  ℹ pass 20  ℹ fail 0   EXIT=0
```

## 3. 阶段二第二段：认领 → 重进查状态 → 补充/审核 → 双方确认

### 3.1 先写的失败测试（红）

`tests/lost-found-phase2-claim.test.cjs`，18 项。改实现前实测 **2 过 / 16 失败**：

```
✖ 我的认领：只返回本人申请,不含他人申请,也不回传核验回答原文
✖ 我的认领：带出帖子摘要供列表渲染,取消/已拒绝也保留在列表里
✖ 我的认领：按更新时间倒序,最近的在前
✖ 同帖重复申请：并发两个请求只留一条活跃申请
✖ 同帖重复申请：顺序重复提交也拒绝,且区分得出「已有申请」
✖ 同一方重复确认：连点两次不推进状态、不改对方字段、version 不再涨
✖ 同一方重复确认：认领人重复确认镜像同样幂等
✖ 双方并发确认：申请 completed 且帖子 resolved,两个时间戳都在
✖ 双方并发确认：两个时间戳几乎同时到达也不丢,版本反映两次写入
✖ 关闭与确认并发：不得两边都成功,帖子终态只有一个
✖ 关闭与确认并发：已关闭帖子上的确认被拒,帖子保持 closed
✖ 响应丢失：确认已写库但客户端重放,第二请求幂等成功且不重复写
✖ 响应丢失：提交认领后重放同一动作,不产生第二条申请
✖ 候选失效：结案后过期候选不再被 listMatches 返回
✖ 候选失效：帖子被关闭后,它的候选也及时失效
✖ 候选失效：候选帖子改成草稿后也不再返回
ℹ tests 18  ℹ pass 2  ℹ fail 16
```

`tests/lost-found-phase2-pages.test.cjs`，23 项（页面编排：按钮在什么条件下出现）。
同期跑出 **21 过 / 2 失败**，其中一处是页面真缺陷（确认被拒后重读列表把错误提示擦掉了），
已改用 `loadClaims({ keepActionError: true })` 修掉。

### 3.2 改了什么

| 项 | 改动 | 依据 |
| --- | --- | --- |
| 我的认领 | 新增 `getMyClaims`：只返回本人申请，`evidence` 投影为空，帖子只带标题/状态/类别三个公开字段，按 `updatedAt` 倒序，终态保留 | 设计 27 屏；修阶段一 D1 |
| 活跃申请唯一化 | 新增 `lost_found_claim_slots` 集合，用 `_id` 唯一性做原子占位：并发两请求只有一个写得进去，另一个按同一套分流规则回答 | 领域 T4 |
| 重复提交分流 | 同一 `clientToken` → 幂等回 ok；`needs_more_info` → 走补充；其余 → `conflict` 且带 `existingClaimId` | 设计 18 屏 |
| 同方重复确认 | 已写过自己那一半就不再写：不改对方字段、`version` 不再涨、保留首次时间戳 | 设计 23 屏态 ③ |
| 双方并发确认 | 三次条件更新（先自己半边、再推进帖子、最后结案申请）+ 写后重读，最多重试 4 次；判定不再依赖内存旧快照 | 修阶段一 D3-1/D3-3 |
| 关闭与确认并发 | 确认前查 `isPostActive`；`closePost` 与确认都改条件更新，注定只有一方成功 | 设计 24 屏态 ⑥ |
| 已关闭帖子上的确认 | 直接 `conflict`，不改任何状态 | 同上 |
| 候选及时失效 | `listMatches` 重查每个候选帖：已结案/关闭/删除的候选立刻剔除，不等 `expiresAt` | 计划「候选与可认领列表及时更新」 |
| 候选页拒绝补召回 | 源帖非活跃时不再跑规则召回，不给已完成的帖重造候选 | 同上 |

### 3.3 转绿

```
$ node --test tests/lost-found-phase2-claim.test.cjs
ℹ tests 18  ℹ pass 18  ℹ fail 0   EXIT=0

$ node --test tests/lost-found-phase2-pages.test.cjs
ℹ tests 23  ℹ pass 23  ℹ fail 0   EXIT=0
```

## 4. D4 规则评测（按案例隔离）

### 4.1 旧脚本的两个问题

`scripts/eval-lost-found.cjs` 原来所有案例共用一个内存库、一个固定账号 `eval-owner`：

1. 第 11 条入库就撞上生产日发布上限（`DAILY_POST_LIMIT = 10`），`seed()` 直接抛错，指标全缺；
2. 各案例帖子混在一起互相污染——`negative-01` 会召回别的案例的帖子，把「无候选」读成「有候选」。

### 4.2 改法（阶段一 4.3 判据）

- **按案例隔离**：每个案例一个独立内存库，案例之间不共享集合；
- **合成账号走真实发布路径**：每案例按角色派生 `synth-<caseId>-source` / `synth-<caseId>-cand`，
  走 `createPost`（含校验、限额、两张表），不直接塞库；
- **以帖主身份走 `listMatches`**：读候选走生产读路径（内部调 `ruleRecall` 并落库带版本与失效时间）；
- **顺手锁越权**：每案例再用 `synth-outsider` 读一次，必须 `forbidden`；
- **保留业务限额**：新增 `checkLimitsRespected()`——同账号连发 10 条全成功、第 11 条必须被拒，
  证明评测没有为凑样本放宽限额；候选多于上限时按账号分片。

### 4.3 结果

```
[pair] pair-01: 候选 1 条, recall@1=true recall@3=true recall@5=true, 正例名次 [1], 负样本漏入 0/0
[pair] pair-02: 候选 1 条, recall@1=true recall@3=true recall@5=true, 正例名次 [1], 负样本漏入 0/0
[distractor] distractor-01: 候选 2 条, recall@1=true recall@3=true recall@5=true, 正例名次 [1], 干扰名次 [2], 负样本漏入 0/0
[negative] negative-01: 候选 0 条, (无正例,不计召回) 正例名次 [], 干扰名次 [], 负样本漏入 0/2, 无候选正确=true

规则召回评测:可答题 3 题
  正例 Recall@1 = 3/3  Recall@3 = 3/3  Recall@5 = 3/3
  相似干扰:召回 1 条 / 共 1 条,其中排在正例之前 0 条
  无候选样本:1/1 正确
  明确负样本漏入:0/2(必须为 0)
  样本入库触发限额次数:0(应为 0;限额不放宽,靠派生账号组织样本)
  限额复核:同账号第 11 条被拒(上限 10 条)
```

**四类指标分开报**：正例召回（3/3 全部进 top-1）、相似干扰排名（distractor 排第 2，在正例之后）、
无候选（negative-01 候选为 0，与阶段一共享库时的「1 条」形成对照）、明确负样本漏入（0/2）。

`negative-01` 从阶段一的「候选 1 条」变成「候选 0 条」，正是隔离起作用的直接证据：
那 1 条是别的案例留下的帖子。

### 4.4 评测口径也有回归测试

`tests/lost-found-eval.test.cjs`（4 项）直接跑脚本、读 `artifacts/lost-found/recall.json` 断言产出：
隔离生效（negative 候选为 0）、无跨案例泄漏、限额复核生效（第 11 条被拒）、四类指标齐全。
有人把隔离改回共享库、或放宽限额，这 4 项会立刻红。

## 5. 验证命令与结果

```
$ npm run typecheck                     EXIT=0
$ npm run build                         EXIT=0（构建至 dist/）
$ npm test                              tests 1090  pass 1090  fail 0   EXIT=0
$ npm run eval:lost-found -- recall     EXIT=0（正例 3/3、负样本漏入 0/2、限额复核第 11 条被拒）
$ npm run docs:check                    243 个 Markdown / 1647 个本地引用 / 0 个错误   EXIT=0
$ npm run verify:lost-found-phase2      EXIT=0（9 项全过，见下）
```

`npm run verify:lost-found-phase2` 是新增的聚合复验脚本，可从任意干净检出一条命令跑完：

```
PASS  typecheck
PASS  build
PASS  受控入口与发布（20 项）  tests=20 pass=20 fail=0
PASS  认领与交接（18 项）  tests=18 pass=18 fail=0
PASS  页面行为（23 项）  tests=23 pass=23 fail=0
PASS  既有失物招领回归（31 项）  tests=31 pass=31 fail=0
PASS  规则评测 recall
PASS  评测口径回归（4 项）  tests=4 pass=4 fail=0
PASS  文档检查
全部通过：9 项。
```

### 5.1 一个既有测试需要跟着改

`tests/lost-found-entry.test.cjs` 原来直接调 `main()`，闸门默认关闭后它按预期拿到 `forbidden`。
**这是行为变更而非回归**：受控体验默认不给任何人开门。测试改成显式注入已开启闸门
（`__gate: { enabled: true, allowlist: [...被测账号] }`），验的仍是权限与审计。

顺带修掉一个真问题：入口原来用 `event.__gate instanceof Object` 判断注入，跨 realm 的
`instanceof` 恒为 false，闸门会被**静默忽略**——测试注入根本没生效。改成结构判断
（`typeof === 'object'` 且含 `allowlist` 键）。

## 6. 双宽截图与触控实测

```
$ node scripts/render-mockups.mjs docs/design/lost-found --only 13..27 --width 390
$ node scripts/render-mockups.mjs docs/design/lost-found --only 13..27 --width 320 --check-overflow
两轮 EXIT=0（宽度校验与横向溢出检查通过）
```

| 目录 | 宽度 | 张数 | 用途 |
| --- | --- | --- | --- |
| `docs/design/lost-found/png/` | 390px（渲染成 780px @2x） | 27（01–12 旧稿 + 13–27） | **主审稿**，评审默认看这里 |
| `docs/design/lost-found/png-390/` | 同上 | 27 | 与 `png/` 逐字节一致（sha256 核对 0 处差异），便于按宽度筛选 |
| `docs/design/lost-found/png-320/` | 320px（渲染成 640px @2x） | 15（13–27） | 窄屏可用性，单独存放不与主审稿混 |

实测高度（390px / 320px）：

| 屏 | 390px | 320px |
| --- | --- | --- |
| 22 双方均未确认 | 1451 | 1683 |
| 23 一方已确认 | 1420 | 1561 |
| 24 已结案与已关闭 | 1388 | 1570 |
| 25 写入核对 | 1902 | 2170 |
| 26 我的发布 | 1612 | 1716 |
| 27 我的认领 | 1818 | 2063 |

触控面实测（`.scratch/measure-mockups.cjs`，逐元素量盒高）：

```
$ node .scratch/measure-mockups.cjs --width 320
PASS 13 … PASS 27    （15 屏，small=0 clipped=0，320px：15 屏，0 屏存在问题）  EXIT=0
```

390px 同一脚本同样 `15 屏 / 0 屏存在问题`。320px 下「其他」胶囊仍为 50×44、`visible:true`、
右边界在视口内（14 屏两个：206 与 148；17 屏一个：66），`clipped=0`。

我逐张看过 23、25、26 三张主审稿：确认语义、五类核对表、两类失败面孔、掩码示例、
索引里「已通过 · 仅自己已确认」无按钮——都在图面上。

## 7. 与旧实现的差异

| 项 | 阶段二之前 | 现在 |
| --- | --- | --- |
| 受控入口 | 仓库里没有任何开关实现；未受邀账号能正常读写 | `access.ts` 默认关闭，15 个 action 全部先过闸门；未受邀时 `data` 恒空、文案不泄露标题 |
| 草稿详情 | 列表看不到、详情凭 postId 可读 | 非作者读草稿 `forbidden`，与列表口径一致 |
| 发布重试 | 无编号，网络中断后重试会产生两条 | `clientToken` 幂等，重试命中同一条并回 `duplicate: true` |
| 部分写入 | 先公开后私密，私密失败留孤儿帖（能进列表） | 先私密后公开，失败补偿，不留孤儿 |
| 关闭原因 | 只 `slice(0,100)`，手机号可公开 | 过 `hasContactToken`，拒绝时不回显号码 |
| 认领人查状态 | 无接口、无入口（B 退出即失联） | `getMyClaims` + 我的认领页签；按 confirm 字段投影按钮 |
| 同帖重复申请 | 并发可留 2 条活跃申请 | 槽位原子占位，恒为 1 条 |
| 并发确认 | 两个时间戳都落库但停在 `accepted`/`verifying` | 条件更新 + 写后重读，落 `completed`/`resolved` |
| 关闭与确认并发 | 可两边都成功 | 条件更新，只有一方成功，另一方 `conflict` |
| 候选失效 | 只等 24 小时 `expiresAt` | 每次读候选重查候选帖状态，结案/关闭/删除立刻剔除 |
| 规则评测 | 固定账号撞限额、案例互相污染 | 按案例隔离 + 合成账号 + 生产读路径 + 限额复核，四类指标分开报 |

## 8. 未覆盖项与待验

- **真实云函数**：未部署、未回读线上版本；所有结论来自内存 db 桩与页面桩。
  受控开关的环境变量（`LOST_FOUND_ENABLED` / `LOST_FOUND_ALLOWLIST`）需要在云端配置，属阶段 3。
- **双账号 / 真机**：未执行，无设备记录。按计划属阶段 3。
- **`lost_found_claim_slots` 集合**：需要新建并设置权限（仅云函数可读写），属阶段 3。
- **交互盲区**：下滑手势、加载动画、无障碍朗读不在静态图与页面桩范围。
- **规则评测指标**：`tests/fixtures/lost-found/eval-set.json` 仍是合成样例（6 案例、可答 3 题）；
  正式评测前要替换为许可样本。当前指标只证明链路与口径正确，不代表真实召回质量。
- **AI 重排**：未接入，`modelVersion` 保持空，候选明确标注「规则召回」。
- **待拍板**（沿用阶段一）：默认页签、区域清单、时段枚举、交接点候选清单、第三卡片文案。

## 9. 请 Codex 重点复验

1. **双方并发确认的一致性**：`claims.ts` 的 `confirmHandover` 现在是「条件更新自己半边 → 条件更新帖子
   → 条件更新申请」三段，每段失败就重读重试（最多 4 次）。请确认在「两请求同一时刻」与
   「一方确认后另一方立刻关闭」两种交错下，`completed` 与 `resolved` 永远同进同退，
   不会出现「申请结案、帖子 closed」或反过来。
2. **受控闸门的覆盖面**：`index.ts` 的 15 个 action 是否**每一个**都过了 `guard()`；
   拒绝时 `data` 是否真的恒为空（我把 `guard()` 写成返回固定 `{}`，但值得独立确认一次）。
   另外确认默认关闭：不配环境变量时，任何账号（包括已有数据的作者）都读不到。
3. **评测隔离是否真的必要**：请用 `npm run eval:lost-found -- recall` 与
   `tests/lost-found-eval.test.cjs` 独立确认 `negative-01` 在隔离后是 0 条候选，
   并判断「四类指标分开报」是否覆盖了计划要求的 Recall@1/3/5、相似干扰、无候选与负样本漏入。

## 10. 修订补记（2026-11-26 晚，基线 `2c139f8`）

按负责人点名的五条修完，补 **69 项新回归**。流程同前：先写红用例（31 项失败）→ 修实现 → 全绿。

### 10.1 生产准入只读服务端配置

**缺陷**：`index.ts` 从 `event.__gate` 取闸门。云函数的 `event` 由客户端 `callFunction({ data })`
原样送达，任何客户端带一个 `__gate: { enabled: true, allowlist: [自己] }` 就能把受控体验对自己打开，
默认关闭形同虚设。

**修法**：闸门移到模块作用域（`__setAccessGateForTest`），客户端送不上来；未知 action 同样先过闸门，
否则「这个 action 报 invalid_request、那个报 forbidden」本身就是接口面探针。

**页面**：五个页面（列表 / 我的 / 发布 / 详情 / 认领）统一加受控拒绝态——整页说明 + 「返回校园」，
不渲染任何写入口；拒绝态下点提交是空操作。

### 10.2 交接、帖子终态与认领槽位一致

1. **审核动作只能处理申请**：新增 `canReviewClaimTo`，把「审核能产生的目标状态」与全量迁移表分开。
   旧实现允许 `accepted → completed`，发布者一次审核就结案，绕过双方确认。
2. **终态释放槽位**：槽位原来只在 `cancelClaim` 释放，被驳回的人再也申请不了——撞重复键后按
   「已有活跃申请」回答，可活跃申请其实是 0 条。现在 `isClaimTerminal` 统一释放。
3. **申请终态后帖子收敛**：`settlePostAfterClaimClosed` 在「已无活跃申请」时把帖子拨回 `open`
   （驳回或取消后别人才能继续认领），有人还在等核验时不拨。
4. **第二方确认先标申请、再推进帖子**：顺序反过来会在申请写入失败后留下「帖子 resolved、申请
   accepted」——那时帖子已不是活跃态，重试被拦，永远收敛不了。现在两步都可重入，
   `ensurePostResolved` 在识别到「申请已 completed 但帖子没推进」时自愈。
5. **源帖失效停止返回缓存**：`listMatches` 原来只在候选为空时才查源帖状态；源帖已结案/关闭时
   落库候选照样返回。现在先判源帖（已删除 → `not_found`，已失效 → `conflict`）。

### 10.3 写入使用可核对的操作编号

**缺陷**：

- `createPost` 的幂等靠「先查 `clientToken` 再写」，并发下两个请求都查不到，各写一条；
- `updatePost` 完全不接编号，补充核验与草稿发布按 `version` 推，重放必然撞「已被修改」；
- `checkAfterPending()` 只要列表读成功就解锁重试，把「列表读到了、里面没有这次发布」和
  「其实已经写进去」当成同一件事；
- 发布页存草稿后不回填 `editVersion`，紧接着发布必然撞乐观锁。

**修法**：新增 `lost_found_write_tokens` 集合，用 `_id` 唯一性做原子占位（发布与编辑各一套编号域，
同一个串先存草稿再发布是两次操作，互不顶掉）。补充核验的编号随补充一起落库；
`replayOrSupplement` 用「编号相同 + 操作已落地」两条一起判重放，只凭任一条都会错
（只凭编号会把复用旧编号的新补充当重放丢掉；只凭状态会把补充的重放撞上条件更新失败）。
页面侧 `checkAfterPending` 改为**认出原操作**：列表里出现本次写入的痕迹就跳过去，确定没有才解锁重试，
刷新本身失败继续锁住。

### 10.4 原生 WXML 事件绑定与页面路径

**缺陷**：

- `mine/index.wxml` 写 `data-postId` / `data-claimId`。模板编译器把属性名整体小写为 `data-postid`，
  运行时折成 `dataset.postid`，而 handler 读 `dataset.postId` → `undefined`，于是「处理申请」
  「去确认交接」「补充核验信息」三个按钮点了没反应；
- 「继续编辑」绑 `openDetail`（读 `dataset.id` 跳详情），草稿永远进不了编辑表单；
- 认领入口不看帖子类型，丢失帖也给「这是我的，去认领」；
- 列表只按类型与类别筛选，没有区域与日期／时段；
- `detail` 页没有 `onShow` 重读，从交接页返回仍显示旧状态。

**修法**：属性名一律 `data-post-id` 形式；新增 `editDraft` 进发布页编辑态；`claimStateOf` 按
类型 + 活跃态 + 是否本人三项给出可用性与原因，服务端同时拒绝丢失帖的认领；
`listPosts` 接 `locationArea / dateRange / timeSlot`，四组胶囊与「重置筛选」接通；
列表与详情补 `onShow` 重读。

页面事件用**真实 WXML 属性形状**驱动：测试从 `dist/**/*.wxml` 抽出 `data-*` 并按模板编译器规则
换算 `dataset` 键，再据此构造事件调用 handler——属性名写错就取不到值，用例才真的能拦住这类回归。
新增 `tests/lost-found-page-harness.cjs` 作为两个页面测试文件共用的装载器，避免「事件形状」
在不同文件里出现两种口径。

### 10.5 红绿对照

| 用例文件 | 项数 | 修前红 | 修后 |
| --- | --- | --- | --- |
| `tests/lost-found-phase2-gate.test.cjs` | 11 | 5 | 11 绿 |
| `tests/lost-found-phase2-consistency.test.cjs` | 20 | 11 | 20 绿 |
| `tests/lost-found-phase2-write-token.test.cjs` | 14 | 7 | 14 绿 |
| `tests/lost-found-phase2-events.test.cjs` | 24 | 15 | 24 绿 |

修前红的具体断言（保留最短输出）：

```
✖ 直达页面：未受邀时五个页面都进入受控拒绝态  → lost-found/mine: 应进入受控拒绝态 (undefined !== true)
✖ 审核范围：reviewClaim 不得把申请直接推到 completed → true !== false
✖ 驳回后重新申请：槽位随终态释放 …           → 残留 1 条
✖ 确认中途失败：帖子推进成功、申请写入失败后… → 中间态无法自愈
✖ 源帖失效：源帖结案后,已落库的候选不再返回   → true !== false
✖ 同编号并发：两个发布请求同时到达 …          → 公开表 2 条
✖ 响应丢失：补充核验的重放回 ok …             → 状态已变化
✖ 事件绑定：所有 data-* 属性名全小写 …        → data-postId 含大写字母
✖ 列表筛选：区域胶囊存在且能触发重查          → areas undefined
```

既有用例按新契约同步更新了三处（不是放宽断言，是把过时前提改准）：

- `tests/lost-found-entry.test.cjs`：不再用 `event.__gate` 开闸，改用进程内 `__setAccessGateForTest`；
  另加两条——`event.openid` 不得冒充受邀账号、生产路径下事件里的闸门字段一律无效。
- `tests/lost-found-flow.test.cjs`：认领段落一律改用**拾获帖**（丢失帖不接受认领是新增的服务端规则）；
  并补一条「审核动作不得直接结案」。
- `tests/lost-found-phase2-pages.test.cjs`：三处读取计数改为以 `onLoad` 自身那次读取为基线
  （`onLoad` 现在会主动加载，否则首屏有空档）。

### 10.6 本轮验证

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 退出码 0 |
| `npm run build` | 退出码 0 |
| `npm test` | **1161 项全通过**，0 失败 |
| `node scripts/verify-lost-found-phase2.cjs` | **13 项全通过** |
| `node scripts/eval-lost-found.cjs recall` | 退出码 0；Recall@1/3/5 = 3/3、干扰排在正例之后、无候选 1/1、负样本漏入 0/2、限额触发 0 次 |
| `node scripts/check-docs.mjs` | 244 个 Markdown，1653 个本地引用，0 错误 |

### 10.7 本轮新增未覆盖项

- `lost_found_write_tokens` 集合的云端权限规则未配置（属阶段 3，与 `lost_found_claim_slots` 同批）。
- 认领人视角的「补充核验信息」按钮统一进交接页（与设计 20 屏一致）；页面级用例覆盖了提交与重放，
  未覆盖真机输入法行为。
- 时段落库字段 `timeSlot` 为本轮新增；旧数据缺该字段时按 `all` 处理，不影响既有帖子的列表可见性。

### 10.8 请 Codex 本轮重点复验

1. **准入**：`cloudfunctions/lost-found/index.ts` 的 `currentGate()` 是否真的无法从 `event` 影响；
   五个页面的受控拒绝分支是否漏了写入口。
2. **确认顺序**：`claims.ts` 的 `attemptConfirm` / `ensurePostResolved` 在「申请已 completed、
   帖子未 resolved」这一中间态是否真的能自愈；`settlePostAfterClaimClosed` 在多申请场景下是否误拨 `open`。
3. **编号域**：`posts.ts` 的 `tokenIdOf` 把 `kind` 计入哈希——同一串先存草稿再发布是两次操作。
   请确认这是不是想要的语义（我按「两次操作」实现，见
   `tests/lost-found-phase2-write-token.test.cjs` 最后一条）。
