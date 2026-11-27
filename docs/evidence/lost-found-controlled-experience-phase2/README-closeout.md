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
