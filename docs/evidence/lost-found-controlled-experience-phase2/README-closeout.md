# 失物招领受控体验 · 阶段 2 收口记录

日期：2026-11-27。分支 `codex-lost-found-controlled-experience`，起点 `5f8056f`
（第二次复审修复提交）。沿用[阶段二记录](README.md)与[受控体验计划](../../planning/lost-found-controlled-experience-2026-11-26.md)，
验收依据为[领域文档](../../domain/lost-found.md)与[定稿第 25 屏](../../design/lost-found/25-写入核对-五类写操作与结果待核实.html)。

本轮是**收口**：不新增页面、不改设计，把「同一次操作怎么被记住、怎么被仲裁、怎么被核对」
三件事在实现里做到底。**交付到阶段二复审**；云端部署、双账号与真机仍属阶段 3。

## 1. 本轮做法

先写能在起点稳定失败的回归，再改实现。三份新文件，**共 20 项**：

| 用例文件 | 项数 | 起点 `5f8056f` | 本提交 |
| --- | --- | --- | --- |
| `tests/lost-found-phase2-write-record.test.cjs` | 6 | 6 红 | 6 绿 |
| `tests/lost-found-phase2-cancel-arbitration.test.cjs` | 6 | 2 红 / 4 绿 | 6 绿 |
| `tests/lost-found-phase2-page-unknown.test.cjs` | 8 | 8 红 | 8 绿 |
| 合计 | 20 | **16 红 / 4 绿** | 20 绿 |

起点红绿是用隔离工作树实测的，不是推断：

```
$ git worktree add --detach $TEMP/lf-start-5f8056f 5f8056f
$ cd $TEMP/lf-start-5f8056f && npm run build      # EXIT=0
$ node --test tests/lost-found-phase2-write-record.test.cjs
✖ 编辑记录：已落库但占位标记与回执都失败时,核对仍报已提交,重放不改写内容
✖ 确认记录按操作者绑定：A 确认后 B 确认,不得把 A 的已提交结果变成未知
✖ 核对期间提交：核对途中有写入落库,只能报已提交,不得报确定没写
✖ 恢复路径：写入时读失败留下的占位,读恢复后必须收敛为「确定没写」并能重试
✖ 确认入口：陌生账号的确认不得留下任何记账写入,也不得占用编号
✖ 确认入口：申请与帖子对不上时先判不存在,不得写下任何记账
ℹ tests 6  ℹ pass 0  ℹ fail 6

$ node --test tests/lost-found-phase2-cancel-arbitration.test.cjs
✖ 取消仲裁：双方确认都已落库但帖子还待更新时,取消必须失败并把结案补完
✖ 对账读申请短暂失败：取消不得据此推翻结案,帖子与申请保持一致
ℹ tests 6  ℹ pass 4  ℹ fail 2

$ node --test tests/lost-found-phase2-page-unknown.test.cjs
ℹ tests 8  ℹ pass 0  ℹ fail 8
```

四条在起点就绿的用例是**故意保留的**：它们是「修复时不能弄坏」的既有能力
（认领人一侧的取消同样被拒、读恢复后确认能补完结案、赢家重试能认出已完成、
输家重试被告知已被结案），与红的四条成对，防止为修一处而放松另一处。

## 2. 统一写入、重放与核对所依据的操作记录

### 2.1 缺陷（起点实测）

| # | 缺陷 | 起点行为 |
| --- | --- | --- |
| 1 | 改已有行的操作（编辑）在业务行上找不到自己的编号 | `findBusinessRow` 拿 `writeKind`（创建时写的 `create`）去判一次编辑，永远不匹配 → 核对报 `unknown` |
| 2 | 确认记录只留最后一次写入 | A、B 双方确认共用 `lastWriteToken`，B 确认后 A 那一笔在业务表上再无痕迹 → A 的核对报 `unknown` |
| 3 | 下 `absent` 前不复读业务表 | 核对期间落库（两个记账写入都失败）→ 两次回执读 + 两次占位读都空 → 报 `absent`，页面据此解锁一次重复写入 |
| 4 | 「无法确认」的占位没有恢复路径 | 写入时读失败留下 `abandonedCertain: false` → 核对永远 `unknown`，读恢复了也不复查 |
| 5 | 确认入口先占位、后校验 | 陌生账号、或拿别的帖子申请编号来确认，都先写一行占位再被拒 → 被拒请求留下痕迹并占用编号 |

### 2.2 修法

**一、操作记录按「操作者 / 类型 / 目标 / 编号」绑定结果**（`writes.ts`）

- `findBusinessRow` 分开两条判据：`create` 认 `writeKind`（一行帖的创建类型永远不变），
  `update` 认 `lastWriteKind`（最后一次改这一行的类型）。混用必然把一边判成不存在。
- 确认改为**一方一条记录**：`ownerConfirmToken` / `claimantConfirmToken` 各自留自己的编号，
  不再共用一个位置。`findBusinessRow` 的 `confirm` 分支按 `claimId` 定向读那一行，
  三个候选字段逐个比对。这样后续操作不会覆盖前笔结果。

**二、`absent` 必须是稳定结论**（`writes.ts`）

下 `absent` 前除了复读回执与占位，**再回查一次业务表**：读完业务表为空之后，
那一笔仍可能正好落库（且两个记账写入都失败时只剩业务表）。少了这一步，
「核对期间落库」会被报成「确定没写」。

**三、暂时无法判断时留一条可继续核对的恢复路径**（`writes.ts`）

`abandonedCertain: false` 记的是**放弃那一刻**的事实（那次读失败），不是永久结论。
读恢复后，`checkWrite` 会重新回查业务表：确认为空就报 `absent`（同一编号可重试），
查得到就报 `committed`。占位仍然保留，所以「能接手」与「报确定没写」的判据依旧分开：
接手更宽（还要复查回执与业务表），报 `absent` 更严（要求确认过没写）。

**四、确认入口先校验参与方与目标**（`claims.ts`）

`handoverGate` 提到 `beginWrite` **之前**：帖子在 → 申请在 → 申请属于这条帖 →
调用者是双方 → 帖子未删除。不通过直接返回，**一次记账写入都不发生**，编号也不被占用。

用「数写入调用」而不是「事后检查残留」来断言：占位是先加后删的，最终库里一样是空的，
可它确实写过。只有把写调用本身数出来，才能说「一次都没发生」。

## 3. 统一取消与最终确认的仲裁

### 3.1 缺陷（起点实测）

| # | 缺陷 | 起点行为 |
| --- | --- | --- |
| 1 | 结案事实成立但帖子还没跟上时，取消赢了 | `settlementOf` 只看 `post.status === 'resolved'`，于是「双方确认都已落库、帖子还停在 verifying」被判成 `free` → 取消直接成功，取消掉一个已经成立的结案 |
| 2 | 对账读申请短暂失败后仍继续取消 | `reconcileSettlement` 读失败什么都不做（正确），但 `cancelClaim` 只看重读到的状态是 `accepted` 就放行 → 帖子仍写着 `resolved + resolvedClaimId = 本条`，取消让它指向一条已取消的申请 |

### 3.2 修法（`claims.ts`）

- **判据改成结案事实**：`cancelClaim` 进入时先判 `claim.status === 'accepted' && settledInFact(claim)`
  （双方确认时间都在）。成立就调用新增的 `completeSettlementFromClaim` 把落库的事实补完到
  帖子上，然后明确返回 `conflict`。与领域文档 §2.2「结案事实成立 → 取消返回冲突」一致。
- **对账读失败不再等于「结案不成立」**：`reconcileSettlement` 返回 `boolean`，
  读结案申请失败时返回 `false`；`cancelClaim` 拿到 `false` 直接报 `internal` 让用户重试，
  而不是拿一次读失败去推翻结案。
- **幂等分支也要收尾**：`attemptConfirm` 的「申请已 completed」分支原来只核对
  「帖子是否承认本申请」，现在每次都重跑 `releaseSlot` + `closeOtherClaims`。
  这两步幂等，所以「赢家已完成但响应丢失」的重试能把同帖其它 `accepted` 收成终态，
  不会让两个人各自以为还能交接。

新增的 `completeSettlementFromClaim` 与 `reconcileSettlement` 的分支 1 是同一件事的两个方向：
前者从**申请**出发（申请 accepted 且双方都确认），后者从**帖子**出发（帖子已 resolved）。

## 4. 服务端明确表达「结果未知」，页面保留原操作并可核对

### 4.1 缺陷（起点实测）

| # | 缺陷 | 起点行为 |
| --- | --- | --- |
| 1 | 两条审核响应逆序时旧响应覆盖新结果 | 审核没有序号，先发的「要求补充」后回来会把已落位的「通过」改写成 `needs_more_info`，卡片与弹窗与库里相反 |
| 2 | 发布待核实时点「存草稿」另起一次写入 | `saveDraft` 不检查 `failure === 'pending'`，一点就发出第二次写入并冲掉待核对编号 → 原来那一次从此无法核对 |
| 3 | 「服务端处理中」被当成「未提交」 | 服务端用 `conflict` 同时表达「写入前拒绝」与「还在处理」两种含义，页面把后者也渲染成「未提交 · 需修改」，用户改完直接重交，正好撞上还在跑的那一次 |

### 4.2 修法

**服务端**（`writes.ts` / `claims.ts` / `posts.ts`）：

- 新增 `unknownFailure(failureClass, message)`：凡是不确定的失败，`data.state` 显式写
  `unknown`；确定的拒绝不写这个字段。页面据此分流，不需要解析文案。
- 覆盖五处「未知」：发布/补充的占位冲突、审核的占位冲突、确认的占位冲突、
  补充的条件更新未命中、确认重试用尽。

**页面**：

| 文件 | 改动 |
| --- | --- |
| `services/lost-found/index.ts` | 新增 `isUnknownFailure()`：只认 `data.state === 'unknown'`，不看 `failureClass`。三处写路径共用一份判据，避免各自漂移 |
| `claim/index.ts` | 提交、审核、确认三条路径都按未知分流（`failure: 'pending'` + `retryLocked: true` + 保留原编号与输入）；新增 `reviewSeq`，只有最新那次的回包能改写页面状态 |
| `publish/index.ts` | `saveDraft` 在 `failure === 'pending'` 时拒绝并提示「先点刷新核对结果」；提交与存草稿都按未知分流 |
| `mine/index.ts` | 卡片确认按未知分流，保留编号并锁住 |

`reviewSeq` 在**发出时**递增、回包时比对：审核是这一页唯一能连点两次的写操作，
回包顺序不保证与发出顺序一致，没有序号时旧响应会覆盖新结果。

## 5. 实际验证命令与结果

全部在本工作树 `F:\VibeCoding\wx-match\.agents\worktrees\codex-lost-found-controlled-experience` 上执行。

| 命令 | 结果 |
| --- | --- |
| `npm run verify:lost-found-phase2` | **25 项全通过**（新增 3 项：操作记录 6、取消仲裁 6、页面保留原操作 8） |
| `npm test` | **1319 项全通过**，0 失败（起点 1299，本轮 +20） |
| `npm run docs:check` | 244 个 Markdown、1659 个本地引用、**0 个错误** |
| `git diff --check` | 退出码 0（仅两条 LF→CRLF 提示，非空白错误） |
| `npm run typecheck` | 退出码 0（含 `cloudfunctions/tsconfig.json`） |

`verify:lost-found-phase2` 本轮新增的三步：

```
PASS  阶段二收口 · 操作记录按操作者绑定（6 项）  tests=6 pass=6 fail=0
PASS  阶段二收口 · 取消与最终确认仲裁（6 项）  tests=6 pass=6 fail=0
PASS  阶段二收口 · 页面保留原操作并可核对（8 项）  tests=8 pass=8 fail=0
```

复跑方式：任一干净检出上 `npm run build && node --test tests/lost-found-phase2-write-record.test.cjs`
（另两份同法），或一次跑完 `npm run verify:lost-found-phase2`。

## 6. 旧用例调整（前提过时，不是放宽断言）

`tests/lost-found-phase2-write-durability.test.cjs` 的「占位后读回执超时：不写业务表,
结果保持 unknown,不报「确定没写」」原本只断言 `unknown`。本轮给「无法确认的占位」
补了恢复路径（第 2.2 节第三条），读恢复后同一编号会收敛成 `absent`。

改成三步断言，比原来更严：**读不通时**报 `unknown`（不得解锁）→ **读恢复后**报
`absent`（才允许重试）→ 重试真的只生效一次。改动的是「什么条件下该报什么」，
不是把断言放松。

## 7. 与起点 `5f8056f` 的差异

| 项 | 起点 | 现在 |
| --- | --- | --- |
| 编辑的核对 | `writeKind` 判成 `create` → 永远 `unknown` | 按 `lastWriteKind` 判，已提交可核对 |
| 双方确认的记录 | 共用一个 `lastWriteToken`，后确认覆盖前一笔 | `ownerConfirmToken` / `claimantConfirmToken` 各自留痕 |
| `absent` 的稳定结论 | 只复读回执与占位 | 再回查一次业务表，核对期间落库不会被报成没写 |
| 无法确认的占位 | 永久 `unknown`，只能等 15 分钟残骸窗口 | 读恢复后收敛为 `absent`，同一编号可重试 |
| 确认入口顺序 | 先占位后校验，被拒请求留下痕迹并占用编号 | 先校验（只读），不通过时零记账写入 |
| 取消的判据 | 只看帖子写法是否 `resolved` | 结案事实（双方确认都在）成立即拒绝取消并补完结案 |
| 对账读失败 | 与「结案不成立」走同一条路 | 返回 `false`，取消入口据此报 `internal` 让用户重试 |
| 赢家重试的收尾 | 幂等分支不收尾同帖其它申请 | 每次重跑 `closeOtherClaims`，其它申请收成终态 |
| 服务端表达未知 | `conflict` 一词两义 | 不确定的失败带 `data.state: 'unknown'` |
| 审核响应逆序 | 旧响应覆盖新结果 | `reviewSeq` 只让最新回包生效 |
| 发布待核实时存草稿 | 另起一次写入并冲掉待核对编号 | 拒绝并提示先核对 |

## 8. 未覆盖项与待验

- **真实云函数**：未部署、未回读线上版本；全部结论来自内存 db 桩与页面桩。
  `LOST_FOUND_ENABLED` / `LOST_FOUND_ALLOWLIST` 需云端配置，属阶段 3。
- **双账号 / 真机**：未执行，无设备记录。属阶段 3。
- **集合权限**：`lost_found_write_intents` / `lost_found_write_receipts` /
  `lost_found_claim_slots` 三个集合的云端权限规则仍未配置（与 §11.8、§12.7、§13.7 同一批）。
- **新增业务字段**：`ownerConfirmToken` / `claimantConfirmToken` 是本轮新增。
  历史数据没有它们，老数据的确认仍可靠回执与占位核对，只是走不到「业务表兜底」那条路。
  迁移策略属阶段 3。
- **`STALE_INTENT_MS`**：仍按「一次云函数调用 + 冷启动余量」估的 15 分钟，
  缺少线上分布支撑，属阶段 3 的运维参数。
- **`reconcileSettlement` 的调用点**：仍只在确认与取消两个入口，`completeSettlementFromClaim`
  也只在取消入口被调用。其它入口（审核、关闭、删除）撞见不一致的历史数据时靠读路径降级兜住显示，
  不主动修库。是否扩到全部入口，属阶段 3 的运维策略问题。
- **审核序号的作用域**：`reviewSeq` 是页内序号，只挡同页并发。跨页（详情页与交接页同时操作
  同一条申请）由服务端条件更新兜住，未在页面层验证。

## 9. 请 Codex 本轮重点复验

1. **确认记录的双字段是否真的互不覆盖**：`claims.ts` 的 `ownerConfirmToken` /
   `claimantConfirmToken` 写入点（`attemptConfirm` 的两处）与 `writes.ts` 的
   `findBusinessRow` 的 `confirm` 分支。请确认「A 确认 → B 确认 → A 再核对」
   这条链上，A 的编号始终读得到；同时确认「同一方重复确认」不会把编号重复写到两个字段。
2. **取消的结案事实判据与「假事实」的边界**：`cancelClaim` 现在分三段
   （事实成立 → 补完并拒绝；帖子声称结案但事实不全 → 对账后按结果分流；两者都不是 → 正常取消）。
   请确认第一段不会把「只有一方确认、帖子已 resolved」误判成事实成立——
   那需要走第二段（取消可以赢 + 帖子退出结案），与领域文档 §2.2 的表述一致。
3. **`absent` 的两次业务表回查**：`checkWrite` 现在在复读回执前后各回查一次业务表。
   请确认这两次回查不会把「业务表读失败」当成「业务表为空」——
   每次回查的 `error` 都直接返回 `unknown`，但值得独立确认一遍。

## 10. 第三轮（起点 `e7cf34a`）：四元组绑定、取消仲裁与真实未知态

### 10.1 做法与红绿证据

同样先写能在起点稳定失败的回归，再改实现。三份新文件，**共 28 项**：

| 用例文件 | 项数 | 起点 `e7cf34a` | 本提交 |
| --- | --- | --- | --- |
| `tests/lost-found-phase2-binding-closeout.test.cjs` | 16 | 14 红 / 2 绿 | 16 绿 |
| `tests/lost-found-phase2-replay-closeout.test.cjs` | 5 | 5 红 | 5 绿 |
| `tests/lost-found-phase2-unknown-response.test.cjs` | 7 | 6 红 / 1 绿 | 7 绿 |
| 合计 | 28 | **25 红 / 3 绿** | 28 绿 |

起点红绿在隔离工作树实测（`git worktree add --detach` 到 `e7cf34a`，链接同一份
`node_modules`，`npm run build` 后逐份跑）：

```
=== binding
✖ 确认回查按操作者绑定：A 确认后,别的账号拿同一串编号问不出 committed
✖ 确认回查按操作者绑定：认领人用同一串编号确认仍能正常落库并结案
✖ 确认回查不得拿 lastWriteToken 当证据：审核编号问 confirm 必须返 absent
✖ 审核回查按帖主绑定：非帖主拿同一串编号问不出 committed
✖ 记账复核：回执缺必填字段时不得当成自己的已提交结果
✖ 记账复核：占位缺必填字段时同样不得当成自己的写入
✖ 记账复核：别人的回执落在我的键上时,不当作重放
✖ 核对期间落库后另一笔覆盖业务行编号：仍必须报 committed
✖ 越权编辑零记账：非帖主带编号编辑不写任何记账
✖ 越权审核零记账：非帖主带编号审核不写任何记账
✖ 回滚写失败：单方确认残留 resolved 时取消返 internal,且不产出指向已取消申请的结案
✔ 对账读申请失败（非双确认短路）：取消返 internal,帖子与申请都不动
✖ 结案补完失败：取消返 internal,不得把「补完失败」静默忽略
✖ 审核取消旁路：双方确认都已落库时,reviewClaim(cancelled) 必须被拒并把结案补完
✖ 审核取消旁路：假事实（单方确认 + 帖子已 resolved）下与 cancelClaim 同规
✔ 审核取消仍然是正常路径：待核验的申请可以由帖主取消
ℹ tests 16  ℹ pass 2  ℹ fail 14

=== replay
✖ 故障桩：where.update 上的 lose-response 必须真的写进库,再把响应换成异常
✖ 故障桩：doc.update 上的 lose-response 同样先落库再抛错
✖ 响应丢失带编号重试：首次结果未知,重试后 otherClaim 收成 cancelled 且槽位清零
✖ 响应丢失带编号重试：重放分支也要收尾,不能只回 ok
✖ 重放分支要把未补完的结案补齐：业务行里认出的重放同样要结算
ℹ tests 5  ℹ pass 0  ℹ fail 5

=== unknown
✖ 真实发布回读超时：响应带 unknown 未知态,不再判成「确定没写」
✖ 真实发布回读超时：驱动发布页进入待核实并保留编号与输入
✖ 真实发布回读超时：待核实期间再点存草稿仍被拒,且编号不被冲掉
✖ 真实入口内部异常：申请已落库后帖子推进抛错,响应必须带 unknown 未知态
✖ 真实入口内部异常：驱动交接页提交进入待核实并保留快照与输入
✔ 真实入口内部异常：我的认领卡片确认按未知处理并保留卡片快照
✖ 发布页 pending 态必须渲染 {{error}}：核对说明与存草稿提示都看得见
ℹ tests 7  ℹ pass 1  ℹ fail 6
```

三条在起点就绿的是**故意保留**的既有能力，与红的成对，防止为修一处而放松另一处：
「对账读申请失败已有 `internal` 短路」（对应第 10.2 节第 4 条的边界收严）、
「待核验申请可以由帖主取消」（对应「不要为堵旁路把正常审核取消也堵死」）、
「我的认领卡片已按未知处理」（对应新增的入口 `failInternal` 未知态不得破坏既有卡片路径）。

### 10.2 缺陷与修法（起点实测）

| # | 缺陷 | 起点行为 | 修法 |
| --- | --- | --- | --- |
| 1 | `confirm` 业务回查不绑定操作者 | 三个 token 字段混比 → 任何账号拿同一编号都读到 `committed`；一次**审核**的 `lastWriteToken` 也被当确认证据 | 先校验 `postId`，再按调用方身份只匹配己方字段；不再认 `lastWriteToken` |
| 2 | `review` 业务回查不绑定操作者 | 查询只有 `{lastWriteToken, lastWriteKind}`，无归属条件 | 写入时记 `lastWriteActorOpenId`，回查与定位查询都带上它 |
| 3 | 记账文档不做四元组复核 | `beginWrite` / `takeIntent` 凭键取回就信；`recordMatches` 对 `undefined` 放行 | 两处命中都走 `recordMatches`；必填字段改为严格相等，缺字段返回 false |
| 4 | 下 `absent` 前只复读回执与占位 | 核对期间落库 + 后一笔覆盖业务行编号 → 两次业务表回查都空 → 误报 `absent` | 确认占位 `missing` 后、返 `absent` 前**再复读一次回执** |
| 5 | `updatePost` / `reviewClaim` 先占位后校验 | 越权与不存在的请求先写一行占位再被拒 | 权限与存在性校验提前到 `beginWrite` 之前；版本与字段校验仍留在重放分支之后 |
| 6 | `reviewClaim(..., 'cancelled')` 绕过交接仲裁 | `accepted → cancelled` 直接条件更新，不查结案事实、不做对账 | 该分支改走与 `cancelClaim` 共用的 `cancelAcceptedClaim` |
| 7 | `rollbackSettlement` 吞掉失败 | 仍返回「成功」，取消继续把申请改成 `cancelled` | 检查 `stats.updated === 1` 并返回 `boolean`；失败时 `reconcileSettlement` 返回 `false` |
| 8 | `completeSettlementFromClaim` 的返回值没人看 | 补完失败被静默忽略，仍报「不能取消」 | `cancelClaim` 检查返回值，失败报 `internal` |
| 9 | 重放分支不收尾 | 只读一遍申请就回 `ok` | 新增 `finishReplay`：补完结案事实 → 终态一致校验 → 释放槽位 → 收掉其它申请 |
| 10 | 故障桩 `lose-response` 只对 `add` 生效 | 在 `where.update` / `doc.update` 上等同没注入，用例假绿 | 三类写入目标都真的「先落库再抛错」 |
| 11 | 公开表回读超时判成「确定没写」 | `fail('internal', …)` 不带 `data.state` | 改用 `unknownFailure('internal', …)` |
| 12 | 入口 `failInternal` 与 `submitClaim` 的 `CLAIMS.add` 异常不带未知态 | 写路径上的异常被渲染成「未提交 · 需修改」 | 都带 `state: 'unknown'`；`CLAIMS.add` 异常先按自己编号回查 |
| 13 | 发布页 `pending` 区块不渲染 `{{error}}` | 服务端说明与「存草稿被拒」的提示都看不见 | `wx:if="{{failure === 'pending'}}"` 区块内加 `{{error}}` |

**第 12 条的分支判断**（本轮要求第 5 条给的两种口径里选了前者）：入口内部异常一律带
`state: 'unknown'`。理由是数据层「先写业务表、再补记账」——异常逃到入口时业务行可能已经生效，
「确定没写」这个结论在这一层拿不到证据。页面侧的 `isUnknownFailure` 本来只认
`data.state === 'unknown'`，所以这一改不需要页面改判据。

### 10.3 与起点 `e7cf34a` 的差异

| 项 | 起点 | 现在 |
| --- | --- | --- |
| `confirm` 回查的操作者维度 | 三个 token 混比，任何人问都命中 | 按身份只匹配己方字段，`lastWriteToken` 不算证据 |
| `review` 回查的操作者维度 | 查询无归属条件 | `lastWriteActorOpenId` 参与写入与回查 |
| 记账文档的四元组复核 | 凭键取回就信；缺字段放行 | 命中即复核；必填字段严格相等 |
| `absent` 的最终确认 | 复读回执 → 查占位 → 回查业务表 | 再复读一次回执（覆盖「后一笔更新覆盖业务行编号」） |
| 越权请求的记账 | 先占位再被拒 | 先校验，零记账写入、不占编号 |
| 审核取消 `accepted → cancelled` | 绕过结案事实与对账 | 与 `cancelClaim` 共用 `cancelAcceptedClaim` |
| `rollbackSettlement` | `void`，吞异常 | 返回 `boolean`，失败让对账报 `false` |
| 取消对账后的二次确认 | 只重读申请状态 | 还确认帖子不再 `resolved + resolvedClaimId = 本条` |
| 重放分支 | 只回 `ok` | `finishReplay` 补齐结案、释放槽位、收掉其它申请 |
| 故障桩 `lose-response` | 只有 `add` 生效 | `add` / `doc.update` / `where.update` / `where.remove` 全部生效 |
| `createPost` 回读超时 | `internal` + 空 `data` | `internal` + `data.state: 'unknown'` |
| 入口内部异常 | `internal` + 空 `data` | `internal` + `data.state: 'unknown'` |
| 发布页 `pending` 区块 | 不渲染 `{{error}}` | 渲染 `{{error}}` |

### 10.4 本轮验证结果

| 命令 | 结果 |
| --- | --- |
| `npm run verify:lost-found-phase2` | **28 项全通过**（本轮新增 3 步：16 / 5 / 7 项） |
| `npm test` | **1347 项全通过**，0 失败（起点 1319，本轮 +28） |
| `npm run docs:check` | 245 个 Markdown、1665 个本地引用、**0 个错误** |
| `npm run typecheck` | 退出码 0（含 `cloudfunctions/tsconfig.json`） |
| `git diff --check` | 退出码 0（仅 LF→CRLF 提示，非空白错误） |

### 10.5 第三轮未覆盖项与待验

- 本轮仍是**内存 db 桩 + 页面桩**：真实云函数未部署、未回读线上版本；双账号与真机仍属阶段 3。
- `lastWriteActorOpenId` 是本轮新增的业务字段。历史数据没有它，老数据的审核核对仍可靠回执与占位，
  只是走不到「业务表兜底」那条路。迁移策略属阶段 3。
- `reviewClaim → cancelAcceptedClaim` 的仲裁与 `cancelClaim` 共用同一函数，但**两条入口的页面路径**
  （交接页「取消这条申请」按钮 vs 取消接口）未在页面层各写一遍用例；服务端已同源。
  本轮要求第 2 条提到「推荐同时在服务端拦截并将页面取消按钮切到 `cancelClaim`」——
  服务端拦截已做，页面按钮本轮**未切换**（仍走 `reviewClaim`），因为服务端已同源等价。
  若复审要求页面也统一入口，属下一轮的小改动。
- `cancelClaim` 新增的「对账后帖子仍指向本条 → `internal`」分支只由构造态用例覆盖，
  真实并发下要在两次读之间插入一次写入才会触发，未做这样的交错用例。

### 10.6 请复审本轮重点复验

1. **`confirm` 的身份分支**：`writes.ts` 的 `findBusinessRow` `confirm` 分支按 `claimantOpenId`
   分流，帖主一侧优先读申请行上的 `ownerOpenId`、缺失时回查帖子。请确认这条回查不会在
   「申请行缺帖主字段 + 帖子读失败」时把 `error` 误当 `missing`（现在返回的是 `error`）。
2. **`recordMatches` 改严之后的历史数据**：缺 `ownerOpenId` 或 `clientToken` 的回执现在一律不认。
   请确认这不会让「已经落库、但记账行是旧格式」的操作永远停在 `absent`——
   现在业务表那条路仍然独立生效（`findBusinessRow`），答案应仍是 `committed`。
3. **`finishReplay` 的动作顺序**：先 `completeSettlementFromClaim` 再 `reconcileSettlement`，
   两者都幂等。请确认「帖子由另一条申请结案」时它会返回 `conflict` 而不是 `ok`。
4. **`cancelAcceptedClaim` 与 `cancelClaim` 是否真的同源**：`reviewClaim` 的 `cancelled` 分支调用的
   就是 `cancelClaim` 的同一段逻辑，但入口参数（`claim` 快照）取自 `reviewClaim` 的读。
   请确认两者在「读申请之后、条件更新之前被别人改动」时不会给出不一致的结论。

## 11. 第四轮：重放不假成功、取消记账与三态读帖

### 11.1 做法与红绿证据

同样先写能在起点稳定失败的回归，再改实现。四份新文件，**共 18 项**：

| 用例文件 | 项数 | 起点 | 本提交 |
| --- | --- | --- | --- |
| `tests/lost-found-phase2-replay-conflict.test.cjs` | 4 | 2 红 / 2 绿 | 4 绿 |
| `tests/lost-found-phase2-review-cancel-ledger.test.cjs` | 6 | 4 红 / 2 绿 | 6 绿 |
| `tests/lost-found-phase2-post-read-strict.test.cjs` | 4 | 3 红 / 1 绿 | 4 绿 |
| `tests/lost-found-phase2-check-ledger-shortcut.test.cjs` | 4 | 3 红 / 1 绿 | 4 绿 |
| 合计 | 18 | **12 红 / 6 绿** | 18 绿 |

起点的红绿不是推断，而是**把对应实现临时回退成上一轮写法**后逐份实测：本轮没有独立的起点提交，
第三轮工作树的实现就是本轮起点，所以按「逐处回退 + 重跑该文件」取证。

```
=== 回退 finishReplay（重放分支回到「未结案即 ok」）
✖ 重放不得假成功：帖子已由另一条申请结案时,输家带原编号重试返 conflict 且收成 cancelled
✖ 重放不得写永久成功：双方已确认而帖子仍写不进去时,返 ok:false 而不是成功
✔ 重放不得跨过关闭：双方已确认后帖子被 closePost,带原编号重试返 conflict
✔ 重放不得跨过删除：双方已确认后帖子被删,带原编号重试返 conflict
ℹ tests 4  ℹ pass 2  ℹ fail 2

=== 回退 reviewClaim 取消分支 + cancelClaimAfterReconcile 记账 + 三处三态读帖
（两份文件合计 10 项）
✖ 审核取消记账：accepted → cancelled 落库后,同编号核对必须返 committed
✖ 审核取消记账：同编号重试返 ok:true duplicate:true,不重复写库
✖ 审核取消记账：条件更新没命中时按「结果未知」回答,不得报成功
✖ 页面取消：取消落库后响应丢失,核对必须返 committed 并收敛解锁
✖ 页面取消：核对确认已落库后,同编号重试被识别为重放而不是 conflict
✖ 取消不吞读失败：认领人调 cancelClaim 时读帖失败,返 internal 且不得放行取消
✖ 取消不吞读失败：发布者 reviewClaim(cancelled) 时读帖失败,返 internal 且申请仍 accepted
✖ 取消吞读失败：对账后帖子被写回 resolved 且二次读帖失败,返 internal
✔ 对照：读恢复后,假事实下的取消仍能赢并把帖子退出结案
✔ 页面绑定：取消已通过申请走的是 review + data-to-status=cancelled
ℹ 合计 tests 10  ℹ pass 2  ℹ fail 8

=== 回退 checkWrite 的四处短路与 takeIntent 的展开
✖ 记账短路：真实已落库的帖子 + 回执缺 ownerOpenId,checkWrite 仍须返 committed
✖ 记账短路：占位缺字段时同样继续查业务表,不得直接 absent
✖ abandoned 分支：核对途中并发接手提交并落回执 + T2 覆盖业务行编号,仍须返 committed
✔ 对照：回执缺字段且业务表确实没有这一笔时,仍报 absent
ℹ tests 4  ℹ pass 1  ℹ fail 3
```

六条在起点就绿的是**故意保留的既有能力**，与红的成对，防止为修一处而放松另一处：

- 「帖子被 `closePost` 后重放返 `conflict`」与「帖子被删后重放返 `conflict`」：
  第三轮的 `handoverGate` / `settleClaimConsistency` 已挡住这两条，本轮不得把它们改坏；
- 「读恢复后假事实下的取消仍能赢」：收严读帖不能让正常取消路径被堵死；
- 「取消按钮的绑定形状」：按钮确实走 `review` + `data-to-status=cancelled`；
- 「脏回执但业务表确实没这一笔仍报 absent」：不短路不等于永远不报 `absent`。

### 11.2 缺陷与修法

| # | 缺陷 | 起点行为 | 修法 |
| --- | --- | --- | --- |
| 1 | `finishReplay` 丢掉补完与对账的返回值 | 只要申请不是 `completed` 就回 `ok({ duplicate: true })` | 检查两个返回值；双方已确认且补完失败时 `unknownFailure` |
| 2 | 重放不分辨「本条是否赢家」 | 帖子由另一条申请结案时仍回 `ok` | `closeLosingClaim` + `releaseSlot` 后返 `conflict` |
| 3 | 重放不检查 `deleted` / `closed` | 读帖虽非空，但从不看这两个字段 | 两者都返 `conflict` |
| 4 | 重放只认「非 completed」 | 申请已 `cancelled`、或帖子 `resolved` 但不由本条结案时也回 `ok` | 只有「单方确认重放 + 帖子活跃」或「已收尾赢家」才 `ok` |
| 5 | 审核取消不写记账 | `cancelAcceptedClaim` 后直接 `release()` | 业务行写 `lastWriteToken` / `lastWriteKind` / `lastWriteActorOpenId` + `completeWrite`；未命中走 `abandonWrite` 并报未知 |
| 6 | 取消仲裁吞读失败 | 两态 `readPost`，读失败得到的 `null` 被 `settlementOf` 当成「没结案」 | 新增 `readPostStrict`，五处调用点遇 `error` 返 `internal`（或 `false`） |
| 7 | 二次确认被读失败跳过 | `postAfter !== null` 为假时整段检查不执行 | 三态读，`error` 直接 `internal` |
| 8 | `checkWrite` 记账不匹配即 `absent` | 脏回执 / 脏占位让已落库的写入报「确定没写」 | 视作「对本调用方无效」，继续回查业务表 |
| 9 | `abandoned` 分支中途返 `absent` | 跳过末尾 `RECEIPTS` 复读 | 继续走到末尾复读再下结论 |
| 10 | `takeIntent` 展开未校验的 `intentNow.value` | 把脏占位字段冒充成本次凭据 | 按调用方四元组显式构造摘要 |

### 11.3 旧用例的前提更新（不是放宽断言）

`tests/lost-found-phase2-write-interleave.test.cjs` 的两条「回执被篡改」用例原来断言 `absent`。
第 8 条改严后，脏回执不再短路，而业务表里那条帖子**确实存在**，正确答案是 `committed`。

现在改成三步断言，比原来更严：**答案必须来自业务表**（`data.postId` 等于真实发布的那条）→
**不得采信脏回执的摘要**（`postIdResult` 与业务表一致）→ 覆盖「账号对不上」与「编号对不上」两种篡改。
改的是「什么条件下该报什么」，不是把断言放松。

### 11.4 本轮验证结果

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 退出码 0（含 `cloudfunctions/tsconfig.json`） |
| `npm run verify:lost-found-phase2` | **32 项全通过**（本轮新增 4 步：4 / 6 / 4 / 4 项） |
| `npm test` | **1365 项全通过**，0 失败（起点 1347，本轮 +18） |
| `npm run docs:check` | 245 个 Markdown、1667 个本地引用、**0 个错误** |
| `git diff --check 5f8056f9c80b3ec71d75b79135ded53557a914c5..HEAD` | 退出码 0（仅 LF→CRLF 提示，非空白错误） |

### 11.5 第四轮未覆盖项与待验

- 仍是**内存 db 桩 + 页面桩**：真实云函数未部署、未回读线上版本；双账号与真机属阶段 3。
- `finishReplay` 的「输家」分支用 `closeLosingClaim`（按 `version` 的条件更新）。若输家在同一瞬间
  被别的请求改过版本，这次收成会命中 0 行；此时返 `conflict` 仍成立，但申请会停在 `accepted`，
  要靠 `closeOtherClaims` 的下一次调用收尾。未做该交错的用例。
- 审核取消与 `cancelClaim` 共用 `cancelClaimAfterReconcile`，页面侧仍只走 `reviewClaim`；
  本轮按复审要求把记账补全，**入口未切换**。
- `readPostStrict` 已在五个写路径调用点生效；`advancePost` 与只读路径仍用两态 `readPost`
  （读失败与不存在同解，对只读与「读不到就不推进」无害）。

### 11.6 请复审本轮重点复验

1. **`finishReplay` 的四段判定顺序**：删除/关闭 → 他人结案 → 补完与对账 → 未结案分流。
   请确认「双方已确认但补完失败」一定落在 `unknownFailure`，不会漏到 `ok`。
2. **`cancelClaimAfterReconcile` 的两种收尾**：成功 `completeWrite`、条件更新未命中 `abandonWrite`。
   请确认没有第三条路径会在不确定的状态下 `abortWrite`。
3. **`readPostStrict` 的 `error` 分布**：五处调用点是否都在 `error` 时返回 `internal`（或 `false`），
   特别是 `reconcileSettlement` 与 `handoverGate`。
4. **`checkWrite` 不短路之后的 `absent` 仍稳定**：请在「脏回执 + 业务表为空」下确认仍报 `absent`，
   且末尾复读不会被跳过。

## 12. 第五轮（起点 `cfbcd07`）：重放回执时序、对账后重读与入口错误降级（最终收口）

本轮仍是阶段二收口，**不部署云函数、不改阶段三配置、不新增页面、不动设计稿**。
独立审查复跑出 4 项具体缺陷，逐条先红后绿。

### 12.1 做法与红绿证据

起点是独立提交 `cfbcd0715a5e075155573619918a275986c11821`，因此红绿**不靠回退推测**：
把实现改动 `git stash` 掉、只留新用例，在起点构建产物上实测红；恢复实现后实测绿。

```
=== 红：起点 cfbcd07（实现已 stash,只留新用例）
node --test tests/lost-found-phase2-closeout-round5.test.cjs
ℹ tests 17   ℹ pass 0   ℹ fail 17

✖ 重放回执时序：finishReplay 返 unknownFailure 时不得留下该编号的永久回执
    AssertionError: finishReplay 没有成功,不得写下永久回执——那会让页面不再提供核对入口
✖ 重放回执时序：finishReplay 返 conflict（帖子已关）时不得留下该编号的永久回执
    AssertionError: 冲突是确定结论,更不该写下「这次确认已收尾」的回执
✖ beginWrite 的 deferCommit：业务表命中时不得提前落回执,收尾交给成功的重放
    AssertionError: deferCommit 下 beginWrite 不得落回执
✖ 陈旧快照：单方确认 + 假 resolved 被对账退回 verifying 后,重放应报成功
    AssertionError: 对账已把假 resolved 退回可流转态,单方确认重放不该报冲突: conflict
✖ 陈旧快照：并发间帖子被关闭后,单方确认重放不得报成功
    AssertionError: 帖子在并发间被关闭,重放不得按旧快照报成功
✖ 陈旧快照：并发间帖子被另一条申请结案后,单方确认重放不得报成功
    AssertionError: 帖子已由另一条申请结案,重放不得报成功
✖ 三态重读：末尾读申请瞬时失败时报未知,而不是确定性的 not_found
✖ 并发第二方确认：对账后读到双方确认都在时,应补完结算并报成功
    AssertionError: 双方确认都已落库,重放必须把结案补完而不是报「这次确认没有生效」
✖ 结算一致性：补写 resolvedClaimId 命中 0 行时必须报未知,不能返 consistent: true
✖ 结算一致性：补写 resolvedClaimId 抛错时必须报未知,不能报「已由另一条申请结案」
    AssertionError: 一次写失败不能被说成业务结论,实际 conflict
✖ 结算一致性：把帖子推到 resolved 时读失败必须报未知,不能报「已由另一条申请结案」
✖ attemptConfirm 入口读申请失败时重试,不得误报 not_found 并清掉占位
    AssertionError: 一次瞬时读失败不该让确认失败: conflict 这次确认还在进行中
✖ attemptConfirm 写入确认时间戳之后读失败时报未知,不得走 done + not_found + abortWrite
    AssertionError: 时间戳已经写进库,读失败不能让这次确认以 not_found 收场: not_found 申请不存在
✖ reviewClaim 入口读申请失败时报未知,不得误报 not_found   （实际 not_found）
✖ reviewClaim 入口读帖失败时报未知,不得误报 forbidden     （实际 forbidden）
✖ cancelClaim 对账后重读申请失败时报未知,不得误报「申请状态已变化」   （实际 conflict）
✖ cancelAcceptedClaim 对账后重读申请失败时报未知,不得误报「申请状态已变化」 （实际 conflict）

=== 绿：恢复实现后同一份文件
ℹ tests 17   ℹ pass 17   ℹ fail 0
```

第 4 项（回执被篡改用例的自证力）是**断言强度**问题，不是行为缺陷，所以另做反证：
把 `checkWrite` 的 `recordMatches` 短路临时改成 `if (true)`（即采信脏回执），
新增的三条断言立刻在 `post-spoofed` 上变红——证明它们真的能识别「答案来自脏回执」。

```
=== 反证：临时让 checkWrite 采信脏回执
✖ 四元组核对：回执内容被改成别的账号时不认
    AssertionError: 不得把脏回执里的结果摘要当成本次发布的结果
    actual: 'post-spoofed'   expected: 'post-1795792607766-a5ydb24b'
✖ 四元组核对：回执里的操作编号对不上时不认
    actual: 'post-spoofed'   expected: 'post-1795792607766-oz9feknc'
ℹ tests 20   ℹ pass 18   ℹ fail 2
（恢复实现后：tests 20   pass 20   fail 0）
```

### 12.2 缺陷与修法

| # | 缺陷 | 起点行为 | 修法 |
| --- | --- | --- | --- |
| 1 | 重放分支在 `finishReplay` 之前就落永久回执 | `confirmHandover` 先 `backfillReceipt`（`claims.ts:947-950`）；`beginWrite` 业务表命中即 `completeWrite`（`writes.ts:502-519`） | 新增 `BeginOptions.deferCommit`；`confirmHandover` 先跑 `finishReplay`，`ok === true` 才 `settleIntent` + 回执 + `releaseIntent`，否则 `abandonWrite` |
| 2 | `finishReplay` 用对账前的陈旧 post 快照 | `claims.ts:1084` 的 `postStillActive` 读的是 `claims.ts:1025` 的旧 post：假 resolved 被退回后误报 conflict，并发关闭后假成功 | 改为对账后 `readPostStrict` 重读，判据取 `deleted !== true && status !== 'closed' && status !== 'resolved'` |
| 3 | 对账后两态读 `readClaim` | `claims.ts:1067` 瞬时读失败吞成 `null` → 确定性 `fail('not_found')` | 改 `readClaimStrict`，`error` 返 `unknownFailure('internal', …)` |
| 4 | 并发第二方确认不补结算 | `fresh = accepted + settledInFact` 且对账返 `true` 时直接 `conflict`「这次确认没有生效」 | 重读到该态时补跑 `completeSettlementFromClaim` + 三态重读；仍未 completed 时按最新 post 区分 conflict 与 unknown |
| 5 | 对账后才出现的「他人结案」不收尾 | 只按进门快照判输赢，输家停在 `accepted` | 重读后发现 `resolved` 且 `resolvedClaimId` 是别人时，`closeLosingClaim` + `releaseSlot` 再返 `conflict` |
| 6 | `settleClaimConsistency` 不校验 `stats.updated` | `claims.ts:1386-1389` 命中 0 行仍返 `consistent: true` | 校验 `updated === 1`；失败与写异常标 `transient: true` |
| 7 | `ensurePostResolved` 用两态读 | 读失败与不存在同解，被说成「帖子已由另一条申请结案」 | 改 `readPostStrict`，`error` 返 `false`（调用方按 `transient` 报 `internal`） |
| 8 | `attemptConfirm` 入口两态读 | `claims.ts:1165` 读失败报 `not_found`，外层 `abortWrite` 删占位 | 改 `readClaimStrict`，`error` 返 `{ kind: 'retry' }` |
| 9 | 写确认时间戳之后两态读 | `claims.ts:1248` 读失败走 `done + not_found`，占位被删 | 改 `readClaimStrict`，`error` 返 `{ kind: 'retry' }` |
| 10 | `reviewClaim` 入口两态读 | 读申请失败报 `not_found`，读帖失败报 `forbidden` | 两处都改三态读，`error` 返 `fail('internal', …)` |
| 11 | `cancelClaim` / `cancelAcceptedClaim` 对账后两态读 | 读失败命中断言分支，报 `conflict`「申请状态已变化」 | 改 `readClaimStrict`；`cancelAcceptedClaim` 里「确定未写」时才 `abortWrite` |
| 12 | 回执被篡改用例自证不足 | 只改 `ownerOpenId` / `clientToken`，没改 `postIdResult` / `status`，无法证明答案来自业务表 | 两条用例同时篡改 `postIdResult = 'post-spoofed'`、`status = 'closed'`，断言 `state === 'committed'`、`postId === created.data.postId`、`!== 'post-spoofed'`、`status === 'open'` |

### 12.3 一个实现细节上的取舍（回执写成什么）

`deferCommit` 命中业务行时，`beginWrite` 给出的摘要里 `status` 是**业务行当时**的状态
（结案之前可能是 `accepted`）。重放成功之后补写回执时不能照抄它，否则回执会写
「已提交、状态 accepted」——页面据此判不出结案。所以收尾用
`{ ...intent, postId, claimId, status: 'confirmed', settled: true }` 显式构造。
这一条是先被用例抓到（`expected 'confirmed' / actual 'accepted'`）才补的，不是先写对。

### 12.4 本轮验证结果

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 退出码 0（含 `cloudfunctions/tsconfig.json`） |
| `npm run verify:lost-found-phase2` | **33 项全通过**（本轮新增 1 步：17 项；起点 32 步） |
| `npm test` | **1382 项全通过**，0 失败（起点 1365，本轮 +17） |
| `npm run docs:check` | 245 个 Markdown、1668 个本地引用、**0 个错误** |
| `git diff --check cfbcd0715a5e075155573619918a275986c11821..HEAD` | 退出码 0 |
| `git status --short` | 提交后为空（工作树干净） |

### 12.5 第五轮未覆盖项与待验

- 仍是**内存 db 桩 + 页面桩**：云端未部署、未回读线上版本；双账号与真机属阶段 3。
- `test('陈旧快照：并发间…')` 与 `test('并发第二方确认…')` 用故障桩的 `hook` 在
  `finishReplay` 首次读帖之后改写库内状态来制造交错。它证明的是「按最新快照判定」这一
  性质，不覆盖「两笔请求在真实时钟下同时落地」的每一种交织。
- `closeLosingClaim` 仍按 `version` 做条件更新：输家在同一瞬间被别的请求改过版本时会命中
  0 行，本次仍返 `conflict`（结论对），申请靠在后续 `closeOtherClaims` 收尾。
- `readClaim`（两态）仍保留给只读路径与 `submitClaim` / `reviewClaim` 的重放摘要投影；
  写路径的判定点已全部换成三态读或已显式校验返回值的 `settleClaimConsistency`。

### 12.6 请复审本轮重点复验

1. **回执时序**：`confirmHandover` 的 replay 分支是否只在 `finishReplay` 返回 `ok: true`
   之后写回执；`ok: false` 时占位是否只 `abandonWrite`（不删、不落回执）。
2. **`deferCommit` 的边界**：除 `confirm` 外没有别的调用点传它；不传时 `beginWrite`
   行为与第四轮完全一致（命中业务行即 `completeWrite`）。
3. **对账后重读的四个出口**：`readClaimStrict` / `readPostStrict` 的 `error` 是否都落在
   `unknownFailure('internal', …)`；`missing` 是否仍是 `not_found`。
4. **`transient` 的传播**：`settleClaimConsistency` 的两个调用点（`finishReplay`、
   `attemptConfirm` 的 completed 分支）是否都按 `transient` 报未知，而不是「已由另一条
   申请结案」。

## 13. 第六轮（起点 `a8739cf`）：半结案态的两处口径修复

本轮仍是阶段二收口，**不进入阶段三、不部署、不改阶段三配置、不动设计稿**。
起点是独立提交 `a8739cf9903e2419beabd76fdefacdaae63c3482`，红绿因此不靠回退推测：
在**真正的起点检出**（`git worktree add --detach … a8739cf`，只把两份新用例与
`lost-found-page-harness.cjs` 的 `renderTexts` 辅助拷进去）上构建后实测红；主工作树
（本提交）实测绿。两次测量用的是同一份用例文件与同一个 `node --test` 命令。

### 13.1 已修的两处（本轮实际完成的改动）

| # | 阻断项 | 起点行为 | 修法 |
| --- | --- | --- | --- |
| B-1 | 半结案态下 `checkWrite` 报 `committed`,页面「收尾并释放锁」把 `clientToken` 与 `pendingWrite` 清掉,结案永不落地 | `writes.ts` 的 `committedResponse` 无条件回 `committed`,不带任何结案信息；三处页面（交接页 / 我的认领卡片 / 发布页）一律按「已收尾」处理 | 确认类 `committed` 带出只读快照 `data.settlement`（`known` / `claimStatus` / `postStatus` / `resolvedClaimId` / `bothConfirmed` / `closedOut`）；页面按 `bothConfirmed && !closedOut` 判半结案,保留编号与锁并将 `failure` 留在 `pending`、`settlementPending` 置真,按设计 25 屏失败态 A 显示「结案还没完成」并保留核对入口；新增「补完结案」按钮,用**原编号**重放 `confirmHandover` |
| B-1 附带 | 「取消一条已通过申请」被拒时页面渲染成「未提交 · 需修改」 | `cancelClaim` / `cancelAcceptedClaim` 在「双方确认都在」分支里先 `completeSettlementFromClaim`（**已写库**）再 `fail('conflict', …)`,响应不带任何标记；页面无法与「写入前被拒」区分 | 两处响应加 `data.settledByServer: true`；页面新增第三副面孔 `failure: 'settled'`（「已按最新状态处理」）,不套用「未提交 · 需修改」；「写入前被拒」路径不带该标记,口径不变 |
| B-2 | 半结案态两侧都显示「待对方确认」,而 timeline 已显示双方均已确认 | `claim/index.wxml` 的药丸按三支判据,`handoverAction` 只看本侧 | 药丸补第四支 `ownerConfirmedAt !== null && claimantConfirmedAt !== null` → 「双方都已确认 · 结案未完成」；补充只读说明；`mine/index.wxml` 卡片文案同口径补第四支 |

**收敛不靠核对。** `checkWrite` 是只读路径,本轮一次写库都没加进去——有专门的用例
（`核对本身不写库,库内状态逐条不变`）对整库做指纹比对。半结案只能靠带原编号重放
`confirmHandover` 收敛:服务端按四元组判成重放,只补帖子 `resolved` / 申请 `completed` /
槽位释放,不重复记账。`cancelAcceptedClaim` 原有的 4 次内层重试
（`CONFIRM_ATTEMPTS`）未改动。

### 13.2 先红后绿：实测输出

两份新用例,**共 15 项**。起点上 **7 红 / 8 绿**,本提交上 **15 绿**。
8 项在起点就绿的是**故意保留的对照**,防止为修一处而改坏 22/23 屏或把「写入前被拒」
也一并吞掉。

```
=== 红：起点 a8739cf（独立 worktree 检出 + 新用例，起点实现原样）
$ node --test tests/lost-found-phase2-half-close-check.test.cjs tests/lost-found-phase2-handover-pill-states.test.cjs
✖ 半结案态核对：committed 的同时带出申请/帖子状态与是否已收尾
✖ 半结案态收敛：带原编号重放一次即到 completed/resolved/槽位释放
✖ 页面：半结案态核对后必须保留原编号与锁,并给出结案未完成的核对入口
✖ 取消被拒并已写库：响应带 settledByServer,页面不套用「未提交 · 需修改」
✖ 取消页面口径：已按结案处理的拒绝不得渲染成「未提交 · 需修改」
✖ 半结案态：两侧都不许再显示「待对方确认」,且与时间轴不矛盾
✖ 半结案态：第四态不得复用「待双方确认」或 23 屏的两个单方文案
ℹ tests 15
ℹ pass 8
ℹ fail 7

=== 绿：本提交主工作树，同一批次文件
ℹ tests 15
ℹ pass 15
ℹ fail 0
```

起点就绿的 8 项（对照,不是新能力）：

- `核对本身不写库,库内状态逐条不变`：起点本来就不写库,这条是**防回归**的护栏;
- `页面对照：真收尾时正常释放锁、清编号并显示已结案`（验收第 4 条：真结案路径不回退）;
- `取消被拒未写库：不经对账的确定拒绝不带 settledByServer`（写入前被拒口径不变）;
- `取消页面口径对照：写入前被拒仍是「未提交 · 需修改」并解锁`;
- `22 屏对照：双方均未确认时显示「待双方确认」`;
- `23 屏对照 · 仅自己已确认`、`仅对方已确认`、`帖主侧仅对方已确认`（三态判据不许放宽）。

红的三条核心失败原文（起点）：

```
✖ 半结案态核对：committed 的同时带出申请/帖子状态与是否已收尾
    AssertionError: 确认类 committed 必须同时带出结案快照,否则页面分不清「已落库」与「已收尾」
✖ 页面：半结案态核对后必须保留原编号与锁,并给出结案未完成的核对入口
    AssertionError: 结案未收尾时编号必须保留,否则再也无法补完
✖ 半结案态：两侧都不许再显示「待对方确认」,且与时间轴不矛盾
    渲染结果里同时出现「待对方确认」与「发布者已确认交付 / 认领人已确认接收」
```

### 13.3 旧用例的前提更新（不是放宽断言）

`tests/lost-found-phase2-page-recovery.test.cjs` 的三条「核对已提交后释放锁」用例
原来 stub 成 `data: { state: 'committed' }`（无快照）。第六轮起真实服务端一定会带
`settlement`,于是给这三处 stub 补上 `SETTLED_SINGLE_SIDE`（`bothConfirmed: false,
closedOut: false`——单方确认的正常态）。

**这比原来更严**:它们现在同时证明「单方确认的正常态必须照旧释放锁」——即
「不能把每一次正常确认都当成半结案」。判据也据此收窄成
`bothConfirmed && !closedOut` 才算半结案,而不是「`closedOut` 为假就算」。

### 13.4 本轮验证结果

| 命令 | 结果 |
| --- | --- |
| 新用例在起点 `a8739cf` 检出（独立 worktree） | **7 红 / 8 绿**,共 15 项 |
| 新用例在本提交 | **15 全绿** |
| `npm run typecheck` | 退出码 0（含 `cloudfunctions/tsconfig.json`） |
| `npm run verify:lost-found-phase2` | **35 项全通过**（步数 33 → 35,新增 9 项 + 6 项两步） |
| `npm test` | **1397 项全通过**,0 失败（起点 1382,本轮 +15） |
| `npm run docs:check` | 245 个 Markdown、1668 个本地引用、**0 个错误** |
| `git diff --check a8739cf…HEAD` | 退出码 0 |
| `git status --short` | 提交后为空 |

半结案态的三条验收判据逐条复跑（均为本地内存桩实测,非云端）：

1. `checkWrite` 可区分收尾与否：`data.settlement.closedOut` 半结案时 `false`、
   带原编号重放后 `true`,同一条用例前后两断言;
2. 页面核对后仍持有原编号：`clientToken` 与 `pendingWrite.clientToken` 都等于原编号,
   `retryLocked` 仍为 `true`;
3. 带原编号重放一次即 `claim=completed` / `post=resolved` / `resolvedClaimId=本条` /
   槽位行数为 0。

### 13.5 仍是内存桩 + 页面桩：真实云与双账号真机待验

**本轮所有结论都来自 `tests/lost-found-db-stub.cjs`（内存 db 桩）与
`tests/lost-found-page-harness.cjs`（vm 页面桩）,没有一条是云上验证过的。**
具体未覆盖项：

- 云函数**未部署**,未回读线上版本；`data.settlement` 是新增响应字段,线上旧版本不会返回,
  页面在旧后端上会走「快照缺失 → 按未收尾处理」分支（保守但会让每次确认都要多点一次核对），
  部署顺序必须是**先后端后前端**；
- `checkWrite` 每多带一份快照就多两次读（申请 + 帖子）。真实云数据库的读延迟、并发争用
  与冷启动都未测；两次读任一失败时快照为 `known: false`,页面按未收尾处理——这条路径
  只有内存桩覆盖,没有真实网络抖动下的验证;
- 双账号并发确认（两个真实微信身份同时点）未测。本轮用「让帖子那一步条件更新持续落空」
  确定性造出半结案态,它证明的是**判据正确**,不覆盖真实时钟下的每一种交错;
- 真机渲染未验：`pill` 新增文案的换行、`btn-disabled` 外观、`replayConfirm` 按钮在
  半结案态的点击热区都只在 WXML 渲染断言层面验证过;
- 「补完结案」按钮的真实对手感（重放成功后的 toast 与重读落位）未在真机上走过一遍。

### 13.6 请复审本轮重点复验

1. **`settlementUnfinished` 的判据是否够严**：`bothConfirmed === true && closedOut !== true`
   才算半结案。请确认「双方确认都在、帖子被退回 verifying」这种半途失败一定落在这里,
   而「单方确认 + 帖子活跃」一定不落在这里（否则每次正常确认都要多点一次核对）。
2. **`known: false` 的一律按未收尾**：读失败时不删编号、不放锁。请确认这个保守方向对
   ——反方向（当已收尾）会删掉编号,而结案可能真的没落地,那个错误不可恢复。
3. **`checkWrite` 仍然只读**：`settlementSnapshotOf` 只做 `doc().get()`,没有任何写调用。
4. **`settledByServer` 的两个出口**：`cancelClaim` 与 `cancelAcceptedClaim` 的
   「双方确认都在」分支都带了这个标记；其余拒绝路径（`forbidden`、`internal`、
   `conflict` 的其它分支）都不带。请确认没有第三条路径在「写了库」之后不带标记。

## 14. 第七轮（起点 `d893b4d`）：半结案跨重进恢复、核对六态与取消对账后的返回

本轮仍是阶段二收口，**不进入阶段三、不部署、不改阶段三配置**。界面文案与入口按
[设计 23 屏态 ④′ / 27 屏态 C③ / 25 屏失败态 C](../../design/lost-found/README.md)
先改设计图、渲染 390px 与 320px PNG，再改实现。

起点是独立提交 `d893b4d66deaeaf0f4f37f81991484781cf2933b`，红绿因此不靠回退推测：
在**真正的起点检出**（`git worktree add --detach … d893b4d`，只把本轮新用例拷进去）上
构建后实测红；主工作树（本提交）实测绿。两次测量用的是同一份用例文件与同一个 `node --test` 命令。

### 14.1 修的三处（本轮实际完成的改动）

| # | 阻断项 | 起点行为 | 修法 |
| --- | --- | --- | --- |
| R-1 | **半结案态退出重进即无法补完。**「补完结案」按钮在，点了没反应 | 编号只活在页面内存（`clientToken` / `pendingWrite`）。退出重进后两者都空，`replayConfirm` 读到空编号直接 `return undefined`——**一次服务端调用都不发**。实测：重进后 `clientToken=''`、`replayConfirm()` 返回 `undefined`、库内 `claim=accepted` / `post=verifying` 不变 | 新增只读接口 `listPendingRecoveries`：按**本侧**从业务行认回四元组（操作类型 `confirm` / 编号 / 帖子 / 申请）。认领人取 `claimantConfirmToken`，帖主取 `ownerConfirmToken`（归属回查帖子 `ownerOpenId`）。交接页 `restorePending` 与「我的认领」页 `restoreRecoveries` 把它绑进待核对快照；`replayConfirm` 只认快照、不读 `myClaim`（焦点漂移会把补完写到另一条申请上，第二轮用例实测两条时间戳都被写） |
| R-2 | **落败申请不收尾。** 输家被收成 `cancelled`，槽位却留着 | `attemptConfirm` 的「帖子已由另一条申请结案」分支只调 `closeLosingClaim`，`finishReplay` 的同名分支还调了 `releaseSlot`；响应也不带任何标记，页面渲染成「未提交 · 需修改」 | 三处落败出口（`status !== 'accepted'` 且帖子已 resolved、`alreadyResolvedBy` 是别人、抢名额失败）统一为「收终态 + `releaseSlot` + `settledByServer`」；确认页新增 `isSettledByServer` 分支走「已按最新状态处理」 |
| R-3 | **取消对账后的返回丢标记。** 库已经变了，响应却说不出 | `cancelClaim` 的结案补完分支读帖失败时返回 `conflict` 但不带 `settledByServer`；`cancelAcceptedClaim` 的对账分支读申请失败时返回 `internal` 且不带任何状态变更标记（实测 `data: {}`） | 前者补 `settledByServer: true`（与另两处同口径）；后者带 `data.reconciled: true` + `state: 'unknown'`，文案写明「这次取消没有提交，原帖结案状态已按最新事实对齐」。页面把 `isReconciled` 排在 `isUnknownFailure` **之前**（服务端同时给了 `state: 'unknown'`，先命中未知分支会把「帖子已对齐」这件确定事实吞掉） |

**可观察的收尾缺口。** `closeOtherClaims` 改为返回「没收掉的申请编号」，`pendingCloseout` 只在非空时出现在成功响应里；`attemptConfirm` 结案分支与 `finishReplay` 重放分支都带出。这样「帖子已结案、另一条申请还显示已通过」这个缺口是**可断言、可复验**的，而不是被吞掉——下次带原编号重放会再收一遍（幂等）。

**收敛仍然只有两条路。** `checkWrite` 是只读路径，`listPendingRecoveries` 也是只读；本轮一次写库都没加进核对路径（有整库指纹比对的用例守着）。半结案只能靠带**原编号**重放 `confirmHandover` 收敛：服务端按四元组判成重放，只补帖子 `resolved` / 申请 `completed` / 槽位释放 / 同帖收尾，不重复记账。

### 14.2 先红后绿：实测输出

一份新用例，**17 项**。起点上 **10 红 / 7 绿**，本提交上 **17 绿**。
7 项在起点就绿的是**故意保留的对照**，防止为修一处而改坏既有口径。

```
=== 红：起点 d893b4d（独立 worktree 检出 + 新用例，起点实现原样）
$ node --test tests/lost-found-phase2-recovery-binding.test.cjs
✖ 恢复绑定：半结案态给出本侧的原操作类型、编号、帖子与申请
✖ 恢复绑定：单方确认的正常态不产生恢复项（否则每次确认都要多点一次核对）
✖ 恢复绑定：认领人重进（无页面记忆）点「补完结案」即完成收尾
✖ 恢复绑定：帖主重进（多条申请）点「补完结案」写的是原来那一条
✖ 恢复绑定：核对与恢复清单都是只读路径,库内状态逐条不变
✔ 核对六态 · 单方已确认：committed 但不构成半结案,页面照旧释放锁
✔ 核对六态 · 快照未知：保留原编号与锁,并准确提示判不出来
✔ 核对六态 · 快照读失败时页面按「判决不出」处理,不删编号不放锁
✔ 核对六态 · 可补完的半结案：committed 同时报「未收尾」,页面保留编号与锁
✖ 核对六态 · 本条结案完成：closedOut 为真,页面清编号、释放锁
✔ 核对六态 · 帖子已关闭：确认被拒,核对报「确定没写」并解除锁
✖ 核对六态 · 由另一条申请结案：落败申请收终态、槽位释放、响应带已写库标记
✔ 收尾缺口 · 结案后槽位删除失败：结案仍成立,带原编号重放能补释放
✖ 收尾缺口 · 同帖其他申请收尾失败：结案成立,响应暴露待收项,重放能收掉
✖ 取消对账后 · 直接取消：结案已补完但读帖失败,响应必须说明已写库
✖ 取消对账后 · 审核取消：假结案已回退但读申请失败,响应必须说明状态已变更
✔ 取消对账后 · 写入前确定拒绝：不带任何标记,页面仍是「未提交 · 需修改」
ℹ tests 17
ℹ pass 7
ℹ fail 10

=== 绿：本提交主工作树，同一份文件
ℹ tests 17
ℹ pass 17
ℹ fail 0
```

起点就绿的 7 项（对照，不是新能力）：

- `核对六态 · 单方已确认`：第六轮收窄过的判据，`bothConfirmed: false` 必须照旧释放锁；
- `核对六态 · 快照未知` 与 `快照读失败时页面按「判决不出」处理`：`unknown` + 保持锁的既有口径；
- `核对六态 · 可补完的半结案`：第六轮已修；
- `核对六态 · 帖子已关闭`：`absent` 解锁的既有口径；
- `收尾缺口 · 结案后槽位删除失败`：幂等重放本来就会补释放；
- `取消对账后 · 写入前确定拒绝`：不带标记、仍是「未提交 · 需修改」。

红的三条核心失败原文（起点）：

```
✖ 恢复绑定：认领人重进（无页面记忆）点「补完结案」即完成收尾
    AssertionError: 重进后必须从服务端认回原编号  actual: ''  expected: 'claimant-token-reentry'
✖ 核对六态 · 由另一条申请结案：落败申请收终态、槽位释放、响应带已写库标记
    AssertionError: 这次拒绝同时把本条申请收成了终态(写库了),响应必须表态  actual: undefined  expected: true
✖ 取消对账后 · 审核取消：假结案已回退但读申请失败,响应必须说明状态已变更
    AssertionError: 结果未知必须显式表态,页面据此保持锁定  actual: undefined  expected: 'unknown'
```

### 14.3 旧用例的调整（不是放宽断言）

- `tests/lost-found-phase2-page-unknown.test.cjs` 的「审核响应逆序」用例：本轮新增的
  `restorePending` 在该用例的服务桩里没有 `pendingRecovery`,调用抛错后把错误文案写进页面,
  撞上原有的「旧响应不得写入错误文案」断言。**修法不是放宽断言,而是让恢复步骤在缺接口时
  安静跳过**——恢复清单属于增强入口,读失败不该覆盖同页另一次操作刚给出的结论。
- 本文件的「快照未知」用例原本只让第 1 次读申请失败,那一次是**业务表回查**（不是快照读）,
  于是 `checkWrite` 正确地报 `unknown`。断言据此拆成两项:一项守「读失败只能报 unknown」,
  一项（新增）只让快照那次读失败,守 `committed` + `settlement.known === false`。

### 14.4 本轮验证结果

| 命令 | 结果 |
| --- | --- |
| 新用例在起点 `d893b4d` 检出（独立 worktree） | **10 红 / 7 绿**,共 17 项 |
| 新用例在本提交 | **17 全绿** |
| `npm run typecheck` | 退出码 0（含 `cloudfunctions/tsconfig.json`） |
| `npm run verify:lost-found-phase2` | **36 项全通过**（步数 35 → 36,新增 17 项一步） |
| `npm test` | **1414 项全通过**,0 失败（起点 1397,本轮 +17） |
| `npm run docs:check` | 245 个 Markdown、1669 个本地引用、**0 个错误** |
| `git diff --check d893b4d..HEAD` | 退出码 0 |
| `git status --short` | 提交后为空 |

三条本轮验收判据逐条复跑（均为本地内存桩实测,非云端）：

1. **A、B 各自重进后都能完成收尾**：认领人重进后 `clientToken` 为原编号、
   `pendingWrite` 四元组与实际操作一致；`replayConfirm` 一次即 `claim=completed` / `post=resolved` /
   `resolvedClaimId=本条` / 槽位 0 行。帖主在「同帖两条已通过申请」下重进,绑定的仍是半结案那条,
   另一条被收成 `cancelled`；
2. **每次恢复都绑定原操作类型、编号、帖子、申请**：`listPendingRecoveries` 返回的
   `kind / clientToken / postId / claimId` 四项齐全,两侧编号互不相同（`owner-token-half` ≠
   `claimant-token-bind`）,非当事人拿到空清单；
3. **页面换焦点时保持原操作绑定**：把 `myClaim` 切到另一条申请后 `replayConfirm`,
   结案仍落在原申请上。

### 14.5 仍是内存桩 + 页面桩：真实云与双账号真机待验

**本轮所有结论都来自 `tests/lost-found-db-stub.cjs`（内存 db 桩）与
`tests/lost-found-page-harness.cjs`（vm 页面桩）,没有一条是云上验证过的。**
具体未覆盖项：

- 云函数**未部署**,未回读线上版本。`listPendingRecoveries` 是新增 action,
  `data.settledByServer` / `data.reconciled` / `data.pendingCloseout` 是新增/扩展字段,
  线上旧版本都不会返回:页面把缺失当「没有恢复项」「写入前被拒」处理（保守,但半结案入口不出现）。
  部署顺序必须是**先后端后前端**；
- `listPendingRecoveries` 的代价是「按账号查申请 + 按账号查帖子 + 逐帖反查申请」,
  真实云的 `where` 未建索引时可能慢。本轮只用内存桩,没有读延迟、并发争用与冷启动数据；
- 双账号并发确认（两个真实微信身份同时点）未测。本轮用「让帖子那一步条件更新持续落空」
  确定性造出半结案态,它证明的是**判据与恢复路径正确**,不覆盖真实时钟下的每一种交错；
- 真机渲染未验：23 屏态 ④′ 的琥珀卡片、27 屏态 C③ 的 `mini-btn` 两个按钮并排、
  320px 下的换行都只在 WXML 渲染断言与 PNG 层面验证过；
- 「补完结案」在真机上重放成功后的 toast 与重读落位未走过一遍。

### 14.6 请复审本轮重点复验

1. **`listPendingRecoveries` 的判据是否够严**：只有 `accepted` + `settledInFact` + 帖子未
   `resolved`/`closed` + 本侧有编号 才出项。请确认单方确认（`settledInFact` 假）与
   已结案（帖子 `resolved`）都不会长出「补完」入口。
2. **恢复是否可能变成「另一次操作」**：四元组里 `clientToken` 取自**本侧**字段
   （`claimantConfirmToken` / `ownerConfirmToken`），`replayConfirm` 只认 `pendingWrite`,
   不读 `myClaim`。请确认换焦点、多申请、两侧同时重进都不会把补完写到别的申请上。
3. **`settledByServer` 的三个出口**：`status !== 'accepted'` 且帖子已 resolved、
   `alreadyResolvedBy` 是别人、抢名额失败。其余拒绝（`forbidden`、`internal`、
   帖子已关闭、`resolvedClaimId` 空）都不带。请确认没有第四条路径在「写了库」之后不带标记。
4. **`reconciled` 与 `state: 'unknown'` 同时出现**：页面必须让 `isReconciled` 先命中,
   否则「原帖结案状态已对齐」会被渲染成「网络中断」。请确认这个优先级在
   `doReview` 与 `confirm` 两处都成立（`confirm` 不走 `reconciled`，取消只在 `doReview`）。

## 15. 第八轮（起点 `e81ee62`，本轮最终收口）：真实入口的半结案恢复、重放落败收敛与取消对账的返回

本轮仍是阶段二收口，**不进入阶段三、不部署云函数、不改阶段三配置、不新增页面、不新增云函数 action**。
七轮复审确认 `e81ee62` 的设计图、`typecheck`、`verify:lost-found-phase2`（36/36）、
`npm test`（1414/1414）、`docs:check` 全部通过，但检出 4 处改动面内的真实缺陷（3 项阻断 +
1 项对称遗漏）与 2 项顺带一致性小修。本节逐条记录修法与实测。

起点是独立提交 `e81ee624b845560fb082d6ee6e22d2a6fc429b01`，红绿因此不靠回退推测：
在**真正的起点检出**（`git worktree add --detach … e81ee62`，只把本轮新用例拷进去）上
构建后实测红；主工作树（本提交）实测绿。两次测量用的是同一份用例文件与同一个 `node --test` 命令。

### 15.1 修的四处与两处顺带一致性

| # | 阻断项 | 起点行为 | 修法 |
| --- | --- | --- | --- |
| F-1 | **帖主从真实入口重进时半结案恢复漏绑。** 页面渲染出「补完结案」，点了不发请求 | `mine/index.wxml:77` 的「处理申请」与 `detail/index.ts:182` 的 `goClaim` 都只传 `postId` + `role=owner`，**不传 `claimId`**。`loadClaimsForOwner()` 不写 `data.claimId`，且多条已通过申请时取列表第一条（`createdAt` 倒序，未必是半结案那条）。`restorePending()` 用 `item.claimId === this.data.claimId` 过滤必然落空，`replayConfirm()` 读到空编号直接 `return undefined`——实测重进后 `claimId=''`、`clientToken=''`，库内 `claim=accepted` / `post=verifying` 一点没动 | `loadClaimsForOwner()` 新增 `pickOwnerClaim()`，按 **URL 显式 `claimId` → 双方已确认的半结案 `accepted` → 其余 `accepted`/`completed`** 选主申请，并在 `data.claimId === ''` 时回填；`loadMyClaim()` 在 URL 带 `claimId` 时优先匹配该条。`restorePending()` 改为：`claimId !== ''` 时按 `claimId + postId` 精确匹配，`claimId === ''` 时按 `postId + 本侧（`owner`/`claimant`）`匹配，并把 `clientToken` / `pendingWrite` / `claimId` 一并绑上；若 `myClaim` 未指向该条则同步焦点（药丸与时间轴依赖它），但 `replayConfirm` 仍**只认 `pendingWrite`**，换焦点不会把补完写到别的申请上 |
| F-2 | **`listPendingRecoveries` 漏判「帖子已 resolved 由本条结案、申请仍 accepted」。** 退出重进无法恢复 | `attemptConfirm` 先写帖子 `resolved + resolvedClaimId=本条`、再写申请 `completed`；第二步失败时 `settlementSnapshotOf` 判 `closedOut: false`，而 `claims.ts:1743` 的 `postStatus === 'closed' \|\| postStatus === 'resolved'` 把这一态直接跳过。同一函数 L1735 认领人侧用两态 `readPost` 吞掉读错误，返回**空清单**而不是 `internal` | L1735 改用 `readPostStrict`，遇 `state === 'error'` 返回 `fail('internal', '暂时无法读取待补完的确认，请稍后重试')`；L1743 起只跳过 `postStatus === 'closed'` 与「`postStatus === 'resolved'` 且 `resolvedBy !== claim.claimId`」。`claim.status !== 'accepted'` 已在前面过滤，所以已完全收尾的记录不会混进来 |
| F-3 | **`finishReplay` 两处落败出口漏带 `settledByServer`，页面因此死锁。** | 两处落败分支已执行 `closeLosingClaim` + `releaseSlot` 写库，响应却不带标记；`replayConfirm()` 对所有 `!result.ok` 无条件保留 `failure:'pending'` / `settlementPending:true` / `retryLocked:true` 且不 `refresh()`——帖子已被他人结案或已关闭时页面**永久停在「结案未完成」**；`replayFromCard()` 对确定性拒绝不刷新，卡片上残留过期的「补完结案」 | `finishReplay` 两处（进门即见他人结案、对账之后才发现他人结案）都补 `settledByServer: true`；`replayConfirm()` 按三种回答分流——`isUnknownFailure` 或 `catch` 保持锁定与原编号，`isSettledByServer` 清编号与快照并置 `failure:'settled'` + 解锁 + `refresh()`，其余确定性拒绝（帖子已关闭/已删除）清编号与快照并置 `failure:'rejected'` + 解锁 + 保留可读原因 + `refresh()`；`replayFromCard()` 对非 `isUnknownFailure` 的确定性拒绝调 `loadClaims({ keepActionError: true })` |
| F-4 | **`cancelClaim` 对账后读失败缺 `reconciled` + `state: 'unknown'`。** | `cancelClaim` L766–L780 的两个读失败出口返回不带标记的 `internal`，与 `cancelAcceptedClaim` L875–L896 不一致：对账**已经改了帖**，页面却说不出这件事 | 两处对齐：都带 `reconciled: true` + `state: 'unknown'`，文案写明「这次取消没有提交。原帖的结案状态已按最新事实对齐（可能已退出结案、也可能已补完结案），请刷新后重试」；读帖那一处仍带 `claim` 视图 |
| S-1 | 顺带一致性：`attemptConfirm` 的 `status === 'completed'` 幂等分支把 `closeOtherClaims` 的返回值丢了 | 结案当下与重放都带 `pendingCloseout`，只有幂等分支不带——同一个缺口在第三条路径上不可见 | 用 `withPendingCloseout(...)` 带出，与 `finishReplay:1244`、`attemptConfirm:1505` 三者同口径 |
| S-2 | 顺带一致性：`restoreRecoveries().catch()` 覆盖已有 `actionError` | `.catch` 无条件写 `transportMessage(error)`，把列表读取已有的结论冲成一句网络错误（与 L112 的空串保护不一致） | `.catch` 与 L112 同口径：`actionError` 为空时才写入 |

**设计图差异已按「补按钮」这一支收口（二选一已选定，不留暗账）。**
设计 27 屏态 C③ 的卡片画了两个按钮：「补完结案」与「刷新核对结果」，而起点实现只有前者。
本轮选**第一支：在卡片上真的补一个只读 `checkWrite` 的「刷新核对结果」按钮**，而不是说明沿用
「查看详情」+ 页首待核实条。理由：卡片在半结案态下本来就是「用户要决定要不要补」的地方，
把核对入口挪到详情页会多一次导航，而核对是判断「该不该补」的唯一只读手段。
实现细节：
- 两个按钮包在**同一个 `block wx:elif`** 里（不是并列两个 `wx:elif`——条件链命中第一个分支后就停，
  并列写会让第二个按钮永远不渲染）；
- 新增 `mine/index.ts` 的 `checkRecovery()`：按 `recoveryOf[claimId]` 的原编号走 `checkWrite`，
  `committed + 未收尾` 提示「点补完结案可以收尾」、`absent` 提示「没有写入，可回交接页重新确认」、
  `unknown` 保持编号并提示稍后再核对、真收尾则重读让卡片落位；
- 有整库指纹比对的用例守着「核对一次写库都没有」（`tests/lost-found-phase2-final-closeout.test.cjs`
  的「我的认领 · 半结案卡片的「刷新核对结果」只读,不改库」）。

**页面上多了一处保留分支，不是放宽断言。** `claim/index.ts` 的 `refresh()` 原本只在
`failure === 'pending' | 'settled'` 时保留 `actionError`。F-3 让确定性拒绝也走
`failure:'rejected'` + `refresh()`，而 `rejected` 的文案模板是「未提交 · 需修改：{{actionError}}」——
重读把它清掉就只剩一个空冒号。所以 `keepActionError` 增加 `'rejected'`，与「服务端刚给出的解释
不该被自己触发的重读冲掉」这条既有理由一致。

### 15.2 先红后绿：实测输出

一份新用例 `tests/lost-found-phase2-final-closeout.test.cjs`，**17 项**。
起点上 **14 红 / 3 绿**，本提交上 **17 绿**。3 项在起点就绿的是**故意保留的对照**，
防止为修一处而把既有口径改坏（尤其「他人结案仍不给补完入口」与「结果未知仍保持锁定」这两条
最容易被顺手放宽）。

```
=== 红：起点 e81ee62（独立 worktree 检出 + 本轮新用例，起点实现原样）
$ node --test tests/lost-found-phase2-final-closeout.test.cjs
✖ 真实入口重进 · 单申请：不带 claimId 也要认回原编号并能补完结案
✖ 真实入口重进 · 多申请：焦点必须落在半结案那条,补完也写在那一条上
✖ 恢复清单 · 帖子已 resolved 由本条结案、申请仍 accepted 时必须仍可补完
✔ 恢复清单 · 帖子已由他人结案时仍不给补完入口（对照,不得放宽成一律可恢复）
✖ 恢复清单 · 认领人侧读帖失败必须报 internal,不得返回空清单
✖ 重放落败 · 进门即见他人结案：收尾写库,响应必须带 settledByServer
✖ 重放落败 · 对账之后才发现他人结案：同一套收尾,同样带 settledByServer
✖ 页面重放落败 · settledByServer：清编号与快照、解锁、走「已按最新状态处理」并刷新
✖ 页面重放落败 · 帖子已关闭（确定性 conflict）：解锁清编号,并给出可读原因
✔ 页面重放落败 · 结果未知（unknownFailure）：编号与锁一律保留
✖ 我的认领 · 卡片重放落败后刷新列表，去掉过期的「补完结案」
✖ 我的认领 · 半结案卡片的「刷新核对结果」只读,不改库
✖ 取消对账后 · 读申请失败：响应必须带 reconciled 与 state=unknown
✖ 取消对账后 · 读帖失败：同样带 reconciled 与 state=unknown
✖ 幂等分支 · 申请已 completed 时重试：收尾缺口必须如实带出 pendingCloseout
✖ 我的认领 · 恢复清单抛错不得覆盖已有错误条（与列表读取失败同一口径）
✔ 我的认领 · 恢复清单读取失败时,空错误条才写入提示
ℹ tests 17
ℹ pass 3
ℹ fail 14

=== 绿：本提交主工作树，同一份文件
$ node --test tests/lost-found-phase2-final-closeout.test.cjs
ℹ tests 17
ℹ pass 17
ℹ fail 0
```

起点就绿的 3 项（对照，不是新能力）：

- `恢复清单 · 帖子已由他人结案时仍不给补完入口`：F-2 收窄跳过条件时**没有**顺手放宽成
  「一律可恢复」，这一项守着它；
- `页面重放落败 · 结果未知（unknownFailure）`：F-3 新增确定性拒绝分支时**没有**把未知分支
  一起解锁，这一项守着它；
- `我的认领 · 恢复清单读取失败时,空错误条才写入提示`：S-2 只加「不覆盖非空」，
  空串时仍要写入提示，这一项守着它。

红的四条核心失败原文（起点，均为实测输出）：

```
✖ 真实入口重进 · 单申请：不带 claimId 也要认回原编号并能补完结案
    重进后必须把焦点落到半结案那条申请上  actual: ''  expected: 'claim-…'
✖ 恢复清单 · 帖子已 resolved 由本条结案、申请仍 accepted 时必须仍可补完
    帖子已由本条结案、申请还没收尾——这一态必须出现在可恢复清单里,否则重进无法补完
✖ 重放落败 · 进门即见他人结案：收尾写库,响应必须带 settledByServer
    这一支已经 closeLosingClaim + releaseSlot 写库了,响应必须表态  actual: undefined  expected: true
✖ 取消对账后 · 读申请失败：响应必须带 reconciled 与 state=unknown
    结果未知必须显式表态,页面据此保持锁定  actual: undefined  expected: 'unknown'
```

### 15.3 用例本身被修正的两处（不是放宽断言）

先红阶段有 3 项一开始红在**测试写法**上，不是实现上；这三处已在提交前改对，记录如下：

1. **页面桩没接真实服务端**：`replayConfirm` 的三项用例最初用返回固定 `{ok:false, data:{settledByServer:true}}`
   的桩，而 `refresh()` 会用真库重读把 `failure` 冲掉，于是断言测的其实是桩。改为
   **在真库上造出真实落败**（赢家结案 + 输家补齐本侧确认 → 带编号重放必然落败且服务端自己收终态），
   `confirmHandover` 直接接 `claims.confirmHandover`。
2. **`onLoad` 自己已经读过一次**：mine 卡片用例在 `onLoad` 后再 `loadClaims()` 并计数，
   首屏那次读把计数推到了 2，前置条件断言拿到 `undefined`。改为先 `await page.refresh()`
   读完首屏，再清零计数。
3. **`data.claimId` 的回填位置**：`restorePending` 第一版写成两个一模一样的 `if/else` 分支
   （都是 `patch.claimId = item.claimId`）——等价于无条件回填，但读起来像有条件。已合并为
   `patch` 字面量里的一个字段。

### 15.4 本轮验证结果

| 命令 | 结果 |
| --- | --- |
| 新用例在起点 `e81ee62` 检出（独立 worktree） | **14 红 / 3 绿**,共 17 项 |
| 新用例在本提交 | **17 全绿** |
| `npm run typecheck` | 退出码 0（含 `cloudfunctions/tsconfig.json`） |
| `npm run verify:lost-found-phase2` | **37 项全通过**（步数 36 → 37,新增 17 项一步） |
| `npm test` | **1431 项全通过**,0 失败（起点 1414,本轮 +17） |
| `npm run docs:check` | 245 个 Markdown、1672 个本地引用、**0 个错误** |
| `git diff --check e81ee62..HEAD` | 退出码 0 |
| `git status --short` | 提交后为空 |

四条本轮验收判据逐条复跑（均为本地内存桩实测,非云端）：

1. **不带 `claimId` 的帖主重进能认回原编号**：单申请与多申请两种情形下 `data.claimId` 都等于
   半结案那条、`clientToken` 等于本侧原编号、`pendingWrite` 四元组与实际操作一致；
   点一次 `replayConfirm` 即 `claim=completed` / `post=resolved` / `resolvedClaimId=本条` / 槽位 0 行。
   多申请时同帖另一条被收成 `cancelled`,焦点被刻意切到另一条后补完仍落在原申请上；
2. **「帖子已 resolved 由本条结案、申请仍 accepted」可被认回**：`listPendingRecoveries` 给出该项,
   带原编号重放后 `claim=completed` 且槽位释放；**他人结案的同形数据仍不给入口**（对照项）；
   认领人侧读帖失败返回 `failureClass='internal'` 而非 `ok([])`，读恢复后同一项又出现；
3. **落败不再死锁**：`finishReplay` 两处落败响应都带 `settledByServer: true`；
   页面拿到该标记后清编号与快照、`settlementPending=false`、`retryLocked=false`、走
   `failure:'settled'` 并重读，渲染里不再出现「结案还没完成」与 `replayConfirm` 按钮；
   帖子已关闭时走 `failure:'rejected'` 且保留可读原因；`unknownFailure` 时编号与锁全部保留；
   卡片侧确定性落败后重读列表，`replayFromCard` 按钮消失；
4. **取消对账后的返回补齐**：`cancelClaim` 的两个读失败出口都带 `reconciled: true` +
   `state: 'unknown'`，且**不带** `settledByServer`（取消本身没落库），帖子确实已退回
   `verifying` 且 `resolvedClaimId` 清空、申请仍 `accepted`。

### 15.5 仍是内存桩 + 页面桩：真实云与双账号真机待验

**本轮所有结论都来自 `tests/lost-found-db-stub.cjs`（内存 db 桩）与
`tests/lost-found-page-harness.cjs`（vm 页面桩）,没有一条是云上验证过的。** 具体未覆盖项：

- 云函数**未部署**,未回读线上版本。本轮**没有新增 action**，只在既有
  `listPendingRecoveries` 的返回集合、`confirmHandover` 的 `data.settledByServer`、
  `cancelClaim` 的 `data.reconciled` / `state` 上做补齐,但仍是「线上旧版本不会返回」的字段:
  部署顺序必须**先后端后前端**；
- F-2 把可恢复集合从「帖子必须还不是 `resolved`」放宽到「`resolved` 但由本条结案」。
  这会让 `listPendingRecoveries` 对**每一条 `accepted + 双方已确认`** 的申请都走一次读帖,
  真实云未建索引时的读放大没有测量；
- 双账号并发确认（两个真实微信身份同时点）未测。本轮仍用「让某一步条件更新持续落空」
  确定性造出两种半结案形态（帖子未跟上 / 申请未跟上），证明的是**判据与恢复路径正确**，
  不覆盖真实时钟下的每一种交错；
- 真机渲染未验：27 屏态 C③ 现在是**两个 `mini-btn` 并排**（主按钮 + 次按钮），320px 下的换行、
  点击热区、`mini-ghost` 的对比度都只在 WXML 渲染断言与 PNG 层面验证过；
- 「处理申请」从真实入口（`mine/index.wxml`）点击到重进补完的**整条真机链路**没有走过一遍——
  本轮是分别断言「入口不传 `claimId`」与「不传 `claimId` 也能认回」两段。

### 15.6 请复审本轮重点复验

1. **`pickOwnerClaim` 的优先级是否够稳**：显式 `claimId` → 半结案 → 其余。请确认
   「多条已通过、半结案不是最新那条」时不会把焦点落到错的申请上；也请确认
   「URL 带 `claimId` 但该条已不是 `accepted`」时退回半结案/其余分支而不会空手。
2. **`restorePending` 的无编号匹配会不会认错**：`claimId === ''` 时按
   `postId + 本侧` 匹配，取清单第一项。请确认同一帖子同一侧**最多只有一条**可补完项
   （`claim.status === 'accepted'` + `settledInFact` + 本侧有编号，同帖同侧只可能有一条活跃申请——
   槽位唯一性守着）；若这条前提被打破，这里需要改成显式冲突处理。
3. **F-2 的跳过条件是否过宽**：现在只跳过 `closed` 与「`resolved` 且 `resolvedBy` 不是本条」。
   请确认 `resolvedBy === ''`（帖子 `resolved` 但没记结案申请）不会被误当成可补完——
   这一态由 `reconcileSettlement` 的 `rollbackSettlement` 处理，给入口会不会让用户点出一个
   「补完也补不上」的按钮。
4. **F-3 的三分法是否有漏网**：`isUnknownFailure` → 锁定；`isSettledByServer` → `settled`；
   其余 → `rejected`。请确认「帖子已删除」（`not_found`）走 `rejected` 是对的，
   以及 `catch`（传输失败）确实留在锁定分支。
5. **卡片上真的补了按钮**：设计 27 屏态 C③ 的两个按钮现在都在实现里，`checkRecovery` 只调
   `checkWrite`、一次写库都没有（有整库指纹用例）。请确认这个选择比「沿用查看详情 + 页首待核实条」
   更符合设计意图，且两个按钮并排在 320px 下可读。

## 16. 第九轮（起点 `0de28ee`）：两处措辞收口，不动状态机

承接第八轮复审，本轮只修**两处措辞**，都是「说的话与库内事实相反」这一类，
**不改写入路径、不改状态机、不新增 action、不新增页面**。仍属阶段二收口，不进入阶段三。

### 16.1 修的两处

| # | 问题 | 修法 |
| --- | --- | --- |
| W-1 | **重放的确定性拒绝被渲染成「未提交 · 需修改」。** 补完结案这条路径**没有输入框可改**、也没有「重新提交」这一步，却复用了提交核验 / 审核的 `rejected` 面孔，用户会去找一个不存在的入口 | `claim/index.ts` 单列 `failure: 'stale'` 一态，`index.wxml` 新增对应分支，文案「未提交 · 状态已变化：」+「这次补完没有写入，也不需要改内容。帖子已按最新状态重读，请以页面显示为准。」`rejected` 保留给真有内容可改的两条路径（提交核验、审核）；`refresh()` 的 `keepActionError` 同步加上 `'stale'`，否则重读会把原因冲成空冒号 |
| W-2 | **「这条申请没有结案,帖子已由另一条申请结案」与库内状态相反。** 该消息出现在 `attemptConfirm` 的幂等分支与 `finishReplay` 末尾，两处前置条件都是 `fresh.status === 'completed'`——**申请已经结案**，真实情形是「帖子没记下它」（`settleClaimConsistency` 试过补齐但补不上：帖子已 `suspended`/`closed`，或版本被别人改过） | 两处（`finishReplay:1255` 附近、`attemptConfirm:1361` 附近）统一改为「这条申请已结案，但帖子没记下它，请刷新后重试」 |

### 16.2 一处判断被实测推翻（记录以免重犯）

复审时曾怀疑这两处出口「写了库却没表态」，打算补 `reconciled: true`。实测
（单方确认 + 帖子 `suspended` 且 `resolvedClaimId` 为空）表明：走到这两条出口时本轮
**一次也没写成功**——`settleClaimConsistency` 的补齐冲突、`reconcileSettlement` 对不活跃帖子
无对象可写。加 `settledByServer` 或 `reconciled` 会把一次**确定没写库**的拒绝说成「库已变」，
比原措辞更假。因此**不加任何「已写库」标志**，只修措辞。

`finishReplay` 中 `!singleSideConfirmed || !postStillActive` 那一支同样保持无标志：
它在单线程流程里走不到（帖子已关闭/已删除在进门时就被上面那张脸挡住），只有并发窗口
——进门快照还活跃、对账后重读才发现帖子已被关闭——才会落到这里；那时对账对已关闭的帖子
也没有可写对象，所以「这次确认没有生效」是对的。

### 16.3 本轮验证结果

| 检查 | 结果 |
| --- | --- |
| 新用例在起点 `0de28ee` 检出（源码 stash 掉、只留新用例） | **2 红 / 16 绿**，共 18 项——两项新断言在未修复代码上确实为红 |
| 同一文件在本提交 | **18 项全通过**，0 失败 |
| `npm run verify:lost-found-phase2` | **37 项全通过**（步数与项数不变，第 37 步名从「17 项」更正为「18 项」） |
| `npm test` | **1432 项全通过**，0 失败（第八轮 1431，本轮 +1 条用例、另 1 条既有用例按新语义更新） |
| `npm run typecheck` | 退出码 0 |
| `npm run docs:check` | 0 错误 |
| `git diff --check` | 退出码 0 |

**脚本名与实际运行数对齐。** `scripts/verify-lost-found-phase2.cjs` 第 37 步此前写「（17 项）」，
而该文件实际是 18 项，本轮一并更正为「（18 项）」——这不是改动计数，是让门禁上印的数字与
`node --test` 的 `ℹ tests 18` 一致。

### 16.4 仍是内存桩 + 页面桩：真实云与双账号真机待验

与第八轮同：`stale` 是页面新增的 `failure` 取值，**旧版小程序包不会产生它**，兼容方向安全；
但所有结论仍只来自 `tests/lost-found-db-stub.cjs` 与 `tests/lost-found-page-harness.cjs`。
云函数未部署、真机未走查、双账号并发未测，这些一并留给阶段三的受控体验手册。
阶段二终版即本节所在提交，冻结 SHA 见 `docs/status.md` 顶部与阶段三证据目录。
