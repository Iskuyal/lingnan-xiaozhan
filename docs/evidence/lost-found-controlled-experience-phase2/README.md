# 失物招领受控体验 · 阶段 2 记录（发布与认领）

日期：2026-11-26。分支 `codex-lost-found-controlled-experience`，基线 `dd55984`（阶段 1 第二次修订提交）。

> **收口记录**：本轮之后的收口（操作记录按操作者绑定、取消与最终确认的仲裁、
> 页面保留原操作并可核对）见 [README-closeout.md](README-closeout.md)。
> 起点 `5f8056f`，新增 20 项回归，修前 16 红。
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

## 11. 定点修复补记（2026-11-26 深夜，基线 `1c50463`）

审查复现的四条缺陷。流程同前：先写红用例（**37 项失败**）→ 修实现 → 全绿。
新增 49 项回归，另修改 1 项旧用例的过时前提。

### 11.1 一帖只对应一条结案申请

**缺陷（`claims.ts`）**：多条 `accepted` 申请可以各自走完「双方确认」——帖子只有一个
`resolved`，但每条申请都会把自己写成 `completed`，于是**一帖结案两次**，
两个人各自的「我的认领」都显示「已完成」。同帖多条已通过申请的 `getMyClaims`
断言在 `1c50463` 上直接失败。

**修法**：

- 帖子上新增 `resolvedClaimId`，它是「谁结案」的唯一权威事实；
- 顺序改为**帖子先行**：先条件更新帖子（`status: verifying` + 无 `resolvedClaimId` → `resolved` + 记下本申请），
  只有抢到的那个请求才继续把申请标 `completed`；没抢到的立刻知道名额被占；
- `closeOtherClaims` 把同帖其它仍在流转的申请一并收成 `cancelled`（带说明），
  它们不再停在 `accepted` 让人以为还能交接；
- 只有 `resolvedClaimId === 本条申请` 才算终态一致、才返回成功。

**竞争**：`deletePost` 原来是无条件 `doc().update()`，与最后一方确认并发时会
「帖子已删、申请却结案成功」。改成条件更新（`version` + `status`），并在确认路径里
显式拒绝 `deleted` 的帖子。关闭本来就带条件，本轮补上「关闭赢了则申请不得 completed」的显式分支。

**中途失败**：结案写入失败后重试可自愈（`settleClaimConsistency` / `ensurePostResolved`
都按 `resolvedClaimId` 判定，缺了就补、是别人就报冲突）。

### 11.2 写入占位与已提交回执分开

**缺陷（`posts.ts`）**：一个集合 `lost_found_write_tokens` 同时当占位与回执用。
写业务表失败时 `releaseWriteToken` 把占位删掉，于是「其实已写进去、只是响应丢了」
与「确实没写进去」在库里痕迹完全一样；占位键 `kind#owner#token` 没带目标，
同一串编号用在两篇不同的帖上会互相顶掉。

**修法**：

- `lost_found_write_intents`（写前占位，写完全删）与 `lost_found_write_receipts`
  （写成功后落回执，永不删）分成两个集合；
- 键为四元组「可信账号 / 操作类型 / 目标 / 操作编号」，各类型的「目标」按发起时
  能确定什么取字段：`create` 无目标、`claim` 按帖子、`review` 按申请、
  `update` / `confirm` 帖子+申请；
- 顺序是**先查回执、再抢占位**（反过来会让已提交的重放先去撞占位）；
- 新增服务端路径 `checkWrite`（action `checkWrite`），返回 `committed` / `absent` / `unknown`；
- 发布、草稿、补充、审核、确认五类写入都走同一条核对；
- 页面侧 `checkAfterPending` 改为调 `checkWrite`，删掉了原来「按标题+描述在列表里猜」
  的 `findByRevealedToken`——同标题的旧草稿、同帖的旧申请都会让猜测给出错答案。

### 11.3 受控拒绝态包住认领页全部业务区

**缺陷（`claim/index.wxml`）**：拒绝态只包住了页头，后面几块业务区各自是独立的
`wx:if="{{isOwner}}"` / `wx:if="{{!isOwner}}"` / `wx:if="{{myClaim !== null && ...}}"`。
它们不在 `wx:else` 链里，所以 `gateBlocked` 为真时照样求值——`data` 里残留的
`isOwner=false` 就足以让认领表单渲染出来。

**修法**：业务区整块包进 `wx:else`。

**断言方式变了**：不再比较字符串位置，而是用新写的 `renderWxml` 真正按
`wx:if` / `wx:elif` / `wx:else` / `wx:for` 求值一遍，断言表单控件与写入按钮
**不出现在渲染结果里**。字符串位置证明不了「这个状态下它不会被渲染」。

写这个渲染器时踩到一个真实的坑并修掉了：`wx:else` 是**布尔属性**（不写值），
只匹配 `name="value"` 的解析器会把它整个丢掉，于是条件链最后一支被当成普通元素
无条件渲染——那会让这类断言永远得不到正确结果。

### 11.4 快速切换筛选时旧响应不覆盖新结果

**缺陷（`lost-found/index.ts`）**：列表页没有请求序号，先发出的旧请求后回来会覆盖新结果，
表现为「选中的胶囊与列表内容对不上」。

**修法**：`requestSeq` 递增，只有「最后一次发出的请求」的结果落地；旧请求的成功、失败、
`forbidden` 三种回包全部丢弃。

### 11.5 红绿对照

| 用例文件 | 项数 | 修前红 | 修后 |
| --- | --- | --- | --- |
| `tests/lost-found-phase2-unique-close.test.cjs` | 16 | 12 | 16 绿 |
| `tests/lost-found-phase2-write-receipt.test.cjs` | 19 | 11 | 19 绿 |
| `tests/lost-found-phase2-gate-render.test.cjs` | 14 | 13 | 14 绿 |

修前红的最短输出：

```
✖ 唯一结案：两条已通过申请依次完成双方确认,帖子上只结案一次 → 一帖只能有一条结案申请,实际 2 条
✖ 唯一结案：帖子记录唯一结案申请 ID                          → resolvedClaimId 为 undefined
✖ 竞争：关闭发生在最后一方确认的中间,不得两边都成功           → 终态不一致
✖ 中途失败：结案申请写入失败后重试,收敛到唯一结案申请          → 第二条 completed
✖ 核对路径：已提交的操作返回结果摘要                          → state 为 absent
✖ 同名旧草稿：库里已有同标题同描述的旧帖,核对不得把它认成本次写入 → 被认成本次
✖ 认领页拒绝态：渲染结果里没有提交表单与写入按钮               → 渲染出 2 个表单控件
✖ 快速切换筛选：先发出的旧请求后回来,不得覆盖新结果            → 得到 ['拾获的钥匙']
```

### 11.6 旧用例调整（前提过时，不是放宽断言）

`tests/lost-found-phase2-write-token.test.cjs` 的「补充用的编号被第二次补充复用」
一条，原断言「同编号第二次补充是新操作」。这与本轮要求（同账号+同类型+同目标+同编号
按回放处理）直接冲突。已拆成两条：同编号 → 重放且不改写内容；换新编号 → 新操作且写入生效。

### 11.7 本轮验证

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 退出码 0 |
| `npm run build` | 退出码 0 |
| `npm test` | **1211 项全通过**，0 失败 |
| `node scripts/verify-lost-found-phase2.cjs` | **16 项全通过** |
| `node scripts/eval-lost-found.cjs recall` | 退出码 0；四类指标与上轮一致 |
| `node scripts/check-docs.mjs` | 244 个 Markdown，1654 个本地引用，0 错误 |

### 11.8 未验项

- `lost_found_write_intents` / `lost_found_write_receipts` / `lost_found_claim_slots`
  三个集合的云端权限规则未配置（阶段 3）。
- 全部结论来自内存 db 桩与页面桩；未连真实云、未做双账号与真机。
- 「事务或等价的一致性机制」：本轮用条件更新 + 唯一结案申请 ID + 回执来实现，
  **没有**使用云数据库原生事务（该能力需要跨集合事务支持，属部署阶段确认项）。
  这一条请重点复核是否满足你对「等价机制」的要求。

### 11.9 请 Codex 本轮重点复验

1. **唯一结案**：`claims.ts` 的 `attemptConfirm` 里「帖子先行」的两段条件更新
   （帖子 → 申请）在「关闭/删除/取消」三种竞争下的返回值。特别看 `ownsClose` 的
   三条分支是否真的覆盖了「自己已结过、被别人抢了、别人关闭了」。
2. **回执键**：`writes.ts` 的 `keyOf` 按操作类型取不同目标字段——`claim` 只按帖子、
   `review` 只按申请。请确认「补充核验」与「首次申请」共用 `claim` 类型时，
   靠编号区分的边界是否够清晰。
3. **渲染断言**：`tests/lost-found-page-harness.cjs` 的 `renderWxml` 是手写子集实现。
   请确认它的条件链语义（尤其 `wx:else` 布尔属性与 `wx:for` 嵌套）与微信编译器一致——
   断言的说服力完全取决于这一点。

## 12. 复审修复补记（2026-11-26 夜，基线 `eae28a2`）

复审提出四条，逐条先写红用例再改实现。**新增 48 项回归，修前 29 项红**，修后 48 全绿。

### 12.1 最后一方确认与取消竞争同一个终态

**缺陷（`claims.ts`）**：确认路径是「帖子先写 `resolved` + `resolvedClaimId`，再把申请写成
`completed`」。两步之间有真实窗口——帖子已对外宣布结案，申请还停在 `accepted`。
此刻 `cancelClaim` 只看申请自己的状态（`accepted` 可取消）就放行了，于是留下：

```
帖子 resolved + resolvedClaimId = claim-X    而    claim-X.status = cancelled
```

也就是说「帖子宣布由一条已取消的申请结案」。发布者看到「已结案」，认领人在「我的认领」
里看到「已取消」——两边对同一件物品得出相反结论。

**确定性复现方式**（不靠运气）：只注入「申请 → `completed`」那一次条件更新失败
（`failCompletedUpdate`，匹配 `data.status === 'completed'`），失败的就恰好是那一步，
帖子停在 `resolved`。实测 `INCONSISTENT=true`。

**修法**：

- 新增**结算不变量**与三条维持机制（见[领域文档 §2.2](../../domain/lost-found.md)）：
  取消前置仲裁、`reconcileSettlement` 对账、读路径降级；
- `cancelClaim` 进入时先判结算归属：结案事实成立（双方都确认过）→ 冲突；结案事实
  不成立（帖子被中断写成 `resolved` 但确认不全）→ 先作废结案再取消；
- 作废是把帖子退回 `verifying` 并清 `resolvedClaimId`，不是拨回 `open`——
  此刻通常还有申请在流转，声称「可认领」会让别人在有人等着核验时插队；
- `getPost` 增加 `withSettlementView`：修好之前也不显示「已结案」（只降级显示，不写库）；
  读结案申请本身失败时**不**降级——读失败不是「不存在」。

保留既有回归：关闭、删除、多申请竞争、中途失败恢复全部沿用 `-unique-close.test.cjs`
与 `-consistency.test.cjs` 的用例，未放宽任何断言。

### 12.2 同编号发布的交错与回执恢复

**缺陷（`writes.ts`）**：顺序是「查回执 → 抢占位」。对「写完之后的重放」正确，
对**交错**错误：

```
A 查回执（空）→ A 暂停
B 查回执（空）→ B 抢占位 → B 写业务表 → B 落回执 → B 释放占位
A 恢复 → A 抢占位（此刻能抢到）→ A 写业务表 → 第二条帖
```

实测 `posts=2 receipts=1`：两条帖、只有一份回执，其中一条从此无人认领。

**修法**：

- 抢到占位后**再查一次回执**。这一步发生在占位这个互斥量已拿在手里之后，
  看到的状态不会再被同编号的请求改掉；
- 写业务表成功后**先把占位就地标记**（`settled: true` + 结果摘要），再落回执、清占位。
  就地 `update` 已存在的文档不撞唯一键，比新建回执更不容易失败；
- 重放时若回执缺失（上次那一笔失败了），用占位里的记录**补写回执**（`backfillReceipt`）；
- 业务表 `add` 报错时**按自己的编号回查**：写在库里就按成功继续，不再直接走补偿删除。
  旧实现「报错即当失败」会留下「一条已存在的帖 + 被清掉的占位」，重试再写第二条。

覆盖的三类场景：

| 场景 | 修前实测 | 修后 |
| --- | --- | --- |
| A 查不到回执后暂停 → B 提交并释放占位 → A 恢复 | `posts=2 receipts=1` | 1 条帖、1 份回执，A 按重放返回同一条 |
| 业务写入成功但响应丢失 | 重试再写一条，`posts=2` | 重试返回同一条，补回执，无残留占位 |
| 业务已提交但回执写入失败 | 重试永远 `conflict`，核对永远 `unknown` | 重试恢复，回执补齐 |

### 12.3 核对区分明确不存在与读失败

**缺陷（`writes.ts`）**：`readDoc` 把任何异常都吞成 `null`，于是数据库读失败被报成
「确定没写进去」，页面据此解锁重试——而业务表可能其实已经写好了。

**修法**：读操作返回三态 `found` / `missing` / `error`：

- 只有能认出「文档不存在」的异常才算 `missing`（`does not exist` / `errCode -1` 句式）；
- 其余（网络、超时、5xx、权限）一律 `error` → `checkWrite` 报 `unknown`，保持锁定；
- `beginWrite` 第一次读回执失败时也不往下写，直接按「结果不明」处理。

**四元组复核**：取回记录后逐字段比对账号、操作类型、目标、编号（`recordMatches`），
不只依赖哈希键。库里可能有历史数据、写错的键、被人手改过的行。

### 12.4 三处确认接入同一核对流程

**缺陷**：只有发布页接了「编号 → 传输失败 → `checkWrite` → 放行或锁定」，另外三处各写一套：

- 交接页 `confirm()`：不带编号，失败只留一句错误文案，再点一次就是全新的确认请求；
- 我的认领卡片 `confirmFromCard()`：不带编号，失败后重读列表——重读只能回答
  「现在的状态是什么」，回答不了「我刚才那一次有没有写进去」；
- 审核 `doReview()`：带了编号但用完就丢，失败后连「刚才那次是哪一次」都无从问起。

**修法**：三处统一成同一套流程：

1. 提交前生成编号并留在页面状态（`clientToken` + `pendingKind` / `cardPending`）；
2. 传输失败 → `failure: 'pending'` + `retryLocked: true`；
3. 核对走 `checkWrite`，按 `committed` / `absent` / `unknown` 三分支；
4. 只有 `absent` 才解锁，且沿用原编号；`unknown` 保留输入与原编号；
5. 核对本身失败同样保持锁定。

交接页三种写的「结果待核实」提示合并成页首一段共用块，避免三处各自漂移。
渲染侧用 `renderWxml` 断言：待核实时有核对入口、且不出现可点的确认按钮。

### 12.5 红绿对照

| 用例文件 | 项数 | 修前红 | 修后 |
| --- | --- | --- | --- |
| `tests/lost-found-phase2-final-settlement.test.cjs` | 11 | 4 | 11 绿 |
| `tests/lost-found-phase2-write-interleave.test.cjs` | 20 | 11 | 20 绿 |
| `tests/lost-found-phase2-settlement-pages.test.cjs` | 17 | 14 | 17 绿 |

三份合计 48 项，在 `eae28a2` 实现上实测 **29 红 / 19 绿**，修后 **48 绿**。

修前红的最短输出（节选）：

```
✖ 取消竞争：帖子已写结案、申请写失败时,取消不得让帖子指向一条已取消的申请
    → 取消竞争后: 帖子宣布由 claim-… 结案,但该申请状态是 cancelled
✖ 中断数据：帖子指向一条已取消的申请时,确认重试必须修掉不一致且不报成功 → 同上
✖ 同编号交错：A 查不到回执后暂停,B 提交并释放占位,A 恢复后只留一条帖与一份回执
    → 同一个编号只能留一条帖,实际 2 条: B 的帖 / A 的帖
✖ 响应丢失：公开表已写入但响应丢了,同编号重试必须返回同一条帖 → 重试不得再写一条,实际 2 条
✖ 回执失败：业务已提交但回执写不进去时,同编号重试必须能恢复并返回同一结果
    → conflict 这次提交还在处理中，请稍后刷新核对
✖ 核对三态：读回执失败时不得报 absent → 读失败说明暂时无法核实…,实际 absent
✖ 交接页确认：传输失败进入结果待核实并锁住重试,保留原编号 → undefined !== 'pending'
✖ 我的认领卡片确认：传输失败进入结果待核实并锁住,保留编号 → undefined !== 'claim-1'
```

### 12.6 本轮验证

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 退出码 0 |
| `npm run build` | 退出码 0 |
| `npm test` | **1259 项全通过**，0 失败 |
| `npm run verify:lost-found-phase2` | **19 项全通过**（新增 3 项：结算仲裁 11、交错与回执 20、三处确认 17） |
| `npm run eval:lost-found -- recall` | 退出码 0；四类指标与上轮一致 |
| `npm run docs:check` | 见下方记录，0 错误 |

### 12.7 本轮未覆盖项（新增）

- 三处确认的 `checkWrite` 只覆盖了页面编排（vm 桩），**未在真机上验证**输入法与
  弱网下的实际行为。真机属阶段 3。
- `reconcileSettlement` 目前只在「确认」与「取消」两个入口被调用。其它入口
  （审核、关闭、删除）若撞见不一致的历史数据，会靠读路径降级兜住显示，
  但不会主动修库。是否需要扩到全部入口，属阶段 3 的运维策略问题。
- 三个写入集合的云端权限规则仍未配置（与 §11.8 同一批，属阶段 3）。
- 全部结论仍来自内存 db 桩与页面桩；未连真实云、未做双账号。

### 12.8 请 Codex 本轮重点复验

1. **结算不变量的三处维持机制是否自洽**：`claims.ts` 的 `settlementOf` /
   `reconcileSettlement` / `claims.posts.ts` 的 `withSettlementView`。特别看
   「帖子 resolved、申请 accepted、双方确认只有一方」这一态：我按「结案事实不成立
   → 取消可以赢 + 帖子退出结案」实现，请确认这与你要的「取消赢了帖子不得进入结案」
   是同一个意思，而不是「任何 resolved 都不许取消」。
2. **占位就地标记的可信度**：`writes.ts` 的 `settleIntent` 与 `commitWrite`。
   现在「已提交」的第一份证据是占位文档（`settled` 字段），回执是副本。
   请确认在「标记成功、回执失败、进程立刻退出」这条最坏路径上，
   `checkWrite` 是否一定给出 `committed` 而不是 `unknown`。
3. **三处确认的编号生命周期**：页面里 `clientToken` 在成功与「服务端明确拒绝」时清空，
   在传输失败时保留。请核对有没有哪条路径会「保留了一个已经被用作新一次操作的编号」
   ——那会让下一次正常操作被当成重放。

## 13. 第二次复审修复补记（2026-11-27，基线 `4d21fdb`）

复审点名三处：写入与核对的持久化缺口、交接仲裁的顺序、页面恢复的锁与快照。
本轮仍是**先写能稳定失败的回归，再改实现**；新增 40 项，修前 **20 红 / 20 绿**，修后 40 全绿。

故障注入统一收在 [`tests/lost-found-faults.cjs`](../../../tests/lost-found-faults.cjs)：
按「集合 / 目标 / 第几次」注入,支持 `throw` / `zero` / `lose-response` / `pause` / `hook`。
本轮的失败窗口都在**两个持久化动作之间**,靠并发跑两遍碰运气测不出来。

### 13.1 写入与核对：四类持久化缺口

| 缺陷 | 起点 `4d21fdb` 的实际行为 |
| --- | --- |
| 占位后读回执超时 | 抢占位后的复查只判 `found`,`error` 与 `missing` 走同一条路 → 落到 `go`,写出第二条 |
| 发布已落库但回读超时 | `readPost` 把异常吞成 `null` → 当「没写进去」→ 删私密行、清占位、报失败;公开与私密不再配对 |
| 核对跨过占位转回执 | 两次读都空即报 `absent`,而那笔写入已经落地并清掉占位 → 页面解锁重复写入 |
| 业务成功后两个持久化结果均失败 | 只剩业务表,`checkWrite` 只认回执与占位 → 永久 `unknown`,同编号重试永久 `inflight` |

**修法**（`writes.ts` / `posts.ts` / `claims.ts`）：

1. **业务表成为第三方证据**。五类写入都在业务行上留操作编号与类型
   （帖子 `clientToken` / `lastWriteToken` + `writeKind` / `lastWriteKind`，
   申请 `clientToken` / `lastWriteToken` + `lastWriteKind`）；`checkWrite` 与 `beginWrite`
   的复查都按编号回查业务表,查得到就报 `committed`。
2. **残骸可接手,不删**。确认业务表没写 → 标 `abandoned + abandonedCertain: true` → 核对报
   `absent`（同编号可重试）；无法确认 → `certain: false` → 报 `unknown`。超过
   `STALE_INTENT_MS`（15 分钟）的占位一律当残骸。接手用条件更新（按 `createdAt`）抢。
3. **三态读贯彻到底**。`posts.readPostStrict` / `claims.readClaimStrict` 区分
   「文档不存在」与「读失败」；发布回读失败时**不动**私密行、**不动**占位,交给核对。
4. **`absent` 必须是稳定结论**。下 `absent` 前复读回执与占位,期间有落地迹象就报 `committed`。

### 13.2 交接仲裁：先校验，再对账

起点 `confirmHandover` 的循环体第一行就是 `reconcileSettlement`（**会写库**），校验在
`attemptConfirm` 里——于是陌生账号、拿不存在申请编号的调用都会先改库再被拒。

**修法**：新增只读的 `handoverGate`（帖子存在 → 申请存在 → 申请属于这条帖 → 调用者是双方
→ 帖子未删除），校验不过直接返回,一次写库都不发生；对账挪到校验之后。
`reconcileSettlement` 读结案申请失败时**什么都不做**——读失败不是「申请消失了」,
否则一次抖动就把真实的结案退回 `verifying`。`cancelClaim` 同样改用严格读。

最后一方确认的收尾改为只按 `status` 做条件更新（不再把 `version` 当条件）：
后到的一方可能刚在自己的半边补写过时间戳,拿旧 `version` 会命中 0 行,留下
「帖子已结案、申请还 accepted」。

### 13.3 页面恢复：锁住的是「重新提交」，不是「核对」

| 缺陷 | 起点 `4d21fdb` 的实际行为 |
| --- | --- |
| 核对按钮被禁用 | `disabled="{{retryLocked}}"` → 唯一的解除手段被锁掉,用户既不能重试也不能核对 |
| 核对用核对那一刻的页面状态 | 现读 `this.data.clientToken` / `pendingKind`;同页并行操作改写后问到另一次操作上 |
| 核对成功后不释放锁 | `committed` 分支把 `retryLocked` 留在 `true`,后续合法操作全被挡住 |

**修法**：

- 新增 `pendingWrite`（`{ kind, clientToken, postId, claimId }`）作为**发送时快照**,
  三条写路径在提交前落进去,核对只认它；
- `checkAfterPending` 的 `committed` 分支清空快照并 `retryLocked: false`,编号一并丢掉；
- `claim/index.wxml` 与 `mine/index.wxml` 的核对按钮去掉 `disabled`；
- `claim` 页 `refresh()` 不再清掉待核实态的 `actionError`；
- 「服务端写入前拒绝」（`rejected`）与「结果未知」（`pending`）维持两副面孔,互不借用。

### 13.4 红绿对照（每项都可按命令复跑）

| 用例文件 | 项数 | 修前 | 修后 |
| --- | --- | --- | --- |
| `tests/lost-found-phase2-write-durability.test.cjs` | 11 | 1 绿 / 10 红 | 11 绿 |
| `tests/lost-found-phase2-handover-arbitration.test.cjs` | 13 | 10 绿 / 3 红 | 13 绿 |
| `tests/lost-found-phase2-page-recovery.test.cjs` | 16 | 9 绿 / 7 红 | 16 绿 |
| 合计 | 40 | 20 绿 / 20 红 | 40 绿 |

修前红的最短输出（在 `4d21fdb` 实现上实测）：

```
✖ 占位后读回执超时：不写业务表,结果保持 unknown,不报「确定没写」
✖ 发布回读超时：不得报「确定没写」,也不得清掉占位让重试再写一条
✖ 发布回读超时：公开与私密记录保持配对,不留孤儿
✖ 核对交错：读完回执为空、核对中写入落地并清掉占位,仍要报 committed
✖ 核对交错：占位清掉后回执才落下,同样不得报 absent
✖ 双持久化失败：业务已写入,核对仍要能报 committed
✖ 双持久化失败：同编号重试不产生第二条帖
✖ 双持久化失败：认领申请同样按业务表恢复,不重复建申请
✖ 核对三态：占位还活着时不得报 absent,过期后才允许按未提交处理
✖ 核对三态：业务表读失败时不得报 absent
✖ 先校验后对账：陌生账号确认不得改动帖子        → 帖子被改成 verifying
✖ 先校验后对账：不存在的申请不得触发对账写库    → 帖子被改成 verifying
✖ 结案后读申请失败：对账不得把已成立的结案退回待核验 → 帖子退回 verifying
✖ 待核实渲染：核对按钮存在且不被禁用（锁的只是「重新提交」）
✖ 我的认领渲染：卡片待核实时核对按钮可点
✖ 发送时快照：核对按发送那一刻的编号与目标问,不被后来的合法操作改写
✖ 发送时快照：审核的核对用发送时的申请编号,不受后续审核另一条影响
✖ 核对成功：已提交后释放锁,新出现的合法操作可以继续
✖ 核对成功：解锁之后同一个确认按钮能再次写入
✖ B 从「我的认领」确认：传输失败后渲染出可点的核对入口
```

保留的既有回归全部沿用，未放宽断言。**一处旧用例的前提被本轮改掉了**，见 13.6。

### 13.5 本轮验证

| 命令 | 结果 |
| --- | --- |
| `npm run verify:lost-found-phase2` | **22 项全通过**（新增 3 项：持久化缺口 11、交接仲裁 13、页面恢复 16） |
| `npm test` | **1299 项全通过**，0 失败（本阶段上一轮 1259，本轮 +40） |
| `npm run docs:check` | 244 个 Markdown、1657 个本地引用，0 错误 |
| `npm run typecheck` | 退出码 0（含 `cloudfunctions/tsconfig.json`） |

复跑方式：任一干净检出上 `npm run build && node --test tests/lost-found-phase2-write-durability.test.cjs`
（另两份同法），或一次跑完 `npm run verify:lost-found-phase2`。

### 13.6 旧用例调整（前提过时，不是放宽断言）

`tests/lost-found-phase2-settlement-pages.test.cjs` 的「交接页确认：核对报已提交时不解锁重试」
原本断言 `retryLocked === true`——那**正是本轮第 3 条缺陷**（已完成的操作把后续合法操作
一起锁死）。改为断言：锁释放（`false`）+ 重读带回已落库的确认时间 + `handoverAction`
变 `readonly`。也就是说「不许再确认一次」由**状态**保证，而不是靠一把不该留下的锁。
新用例文件名同步改成「核对报已提交时不重复确认,但锁要放开给后续操作」。

### 13.7 本轮未覆盖项

- 全部结论仍来自内存 db 桩与页面桩；`STALE_INTENT_MS` 的真实取值缺少线上分布支撑
  （15 分钟是按「一次云函数调用 + 冷启动余量」估的），属阶段 3 的运维参数。
- `lastWriteToken` / `lastWriteKind` 是新增的业务表字段，云端历史数据没有它们：
  老数据靠回执与占位仍能核对，只是走不到「业务表兜底」那条路。迁移策略属阶段 3。
- 三处确认的核对仍只在页面桩上验证；真机输入法与弱网行为属阶段 3。
- 三个写入集合的云端权限规则仍未配置（与 §11.8、§12.7 同一批）。

### 13.8 请 Codex 本轮重点复验

1. **业务表兜底的可信度**：`writes.ts` 的 `findBusinessRow` 与
   `posts.ts` / `claims.ts` 里的 `lastWriteToken` 写入点。请确认「业务行上有这个编号」
   确实等价于「这一次操作生效了」——特别是 `update` 与 `confirm` 这两类**改已有行**的操作,
   它们的编号只在成功写入时才会落到业务行上。
2. **残骸接手的边界**：`takeIntent` 的接手条件（`abandoned === true || 超过 STALE_INTENT_MS`）
   与 `checkWrite` 里 `abandonedCertain` 的分支。请确认「能接手」与「报 absent」
   这两件事的判据是否一致——接手允许更多情形（还会复查回执与业务表），
   报 `absent` 更严（要求确认过没写）。
3. **`handoverGate` 之后的状态漂移**：校验是只读且短暂的，校验通过后到 `attemptConfirm`
   之间帖子可能被别人改。请确认 `attemptConfirm` 自己的终态判定（`ownsClose` 三条分支）
   足以兜住这段窗口，不需要在校验里加锁。

