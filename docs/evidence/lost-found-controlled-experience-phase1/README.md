# 失物招领受控体验 · 阶段 1 记录（基线与设计，第二次修订）

日期：2026-11-26（第二次修订）。分支 `codex-lost-found-controlled-experience`，基线
`main@ef39d5e0c1fadc6f79b99fca4fba3300b45648cf`。前一版提交为 `4d8d6d4`（第一版）与 `e18cf2e`（第一轮修订），
本文件对应第二次修订提交。范围依据[受控体验计划](../../planning/lost-found-controlled-experience-2026-11-26.md)，
规则来源追溯[旧实施框架](../../planning/lost-found-framework.md)与[领域文档](../../domain/lost-found.md)。

本阶段只交设计、文档与本地验证，不改业务代码。**停留在阶段 1**，等 Codex 复审结论与负责人继续指令。

## 1. 本阶段目标与验收条目

目标：把受控范围固化成可评审的界面与可复现的缺陷清单，让阶段 2 只做「按图实现 + 修已复现缺陷」。
第二次修订集中在三件事上：**B 重进后能不能真的点下去**、**公开信息里还剩多少内部位置**、
**写入失败时刷新与重试的先后**。

| 计划验收条目 | 本阶段落点 |
| --- | --- |
| 复跑基线，整理缺口和测试入口 | 第 2、3 节 |
| 复用旧稿，补校园入口、文本发布、我的认领、核验与交接关键状态的 HTML/PNG | `docs/design/lost-found/` 13–24 屏 |
| PNG 覆盖 390px 和 320px | `png-390/`、`png-320/`（各 12 张） |
| 能走读 A/B/C 的主路径、空态、错误、驳回与等待 | 第 8 节四条走读链 + 每屏 `.act-table` |
| Codex 确认实施范围后进入阶段 2 | 待复审 |

## 2. 基线与环境

| 项 | 值 |
| --- | --- |
| 仓库 | `F:\VibeCoding\wx-match` |
| 原工作区分支 / SHA | `main` / `ef39d5e0c1fadc6f79b99fca4fba3300b45648cf` |
| 原工作区状态 | 赛事材料改动与计划/提示词暂存项未动；本轮仍未提交、未清理 |
| 隔离工作树 | `F:\VibeCoding\wx-match\.agents\worktrees\codex-lost-found-controlled-experience` |
| 分支 / 上一版提交 | `codex-lost-found-controlled-experience` / `e18cf2e` |
| 运行时 | Node `v24.16.0` |

本阶段验收方法：**静态审阅 + 内存数据库桩复现 + 设计图评审 + 逐元素触控实测**，不连云、不写远端集合、不部署。

## 3. 基线命令与结果（原样，退出码为实测值）

```
$ npm run typecheck
> tsc --noEmit && tsc --noEmit -p cloudfunctions/tsconfig.json
EXIT=0

$ npm run build
> node scripts/build.mjs
微信小程序已构建至 dist/
EXIT=0

$ node --test tests/lost-found-entry.test.cjs          → tests 1  | pass 1  | fail 0  EXIT=0
$ node --test tests/lost-found-flow.test.cjs           → tests 14 | pass 14 | fail 0  EXIT=0
$ node --test tests/lost-found-validate-state-security.test.cjs → tests 16 | pass 16 | fail 0  EXIT=0

$ npm run eval:lost-found -- recall
失败:评测集入库失败:今天发布已达上限(10 条)(丢了东西)
EXIT=1

$ node .scratch/repro-stale-snapshot.cjs
两人各自读到的快照:  ownerConfirmedAt=null, claimantConfirmedAt=null
两个请求都返回 ok:   A=true  B=true
双方确认时间都已落库: true
申请最终状态:         accepted（期望 completed）
帖子最终状态:         verifying（期望 resolved）
乐观锁 version:       2（两次写入，期望 3）
EXIT=1

$ npm run docs:check
文档检查：0 个错误
EXIT=0
```

三个专项文件合计 **31 项全过**（1 + 14 + 16）。唯一失败仍是规则评测（D4，修法列阶段 2）。
**D3 的复现证据按要求原样保留**，本轮没有重写其结论。

## 4. 问题清单（已定位到文件与行）

复现脚本 `.scratch/repro-phase1-issues.cjs`（18 项检查，13 项复现）与
`.scratch/repro-stale-snapshot.cjs`（并发机制专项）。两者均加载 `dist/cloudfunctions/lost-found/*.js`
与 `tests/lost-found-db-stub.cjs`，用内存 db 跑真实数据层函数，不连云。

### D1 · 认领人重新进入无稳定入口、看不到自己的申请状态（阻断主路径）

| 检查 | 结果 |
| --- | --- |
| D1-1 服务层无「读本人认领」导出 | 复现：`services/lost-found` 无 `getMyClaims` 类函数 |
| D1-2 「我的」页只调 `getMyPosts` | 复现：`miniprogram/pages/lost-found/mine/index.ts:26` |
| D1-3 云函数 15 个 action 无认领人视角查询 | 复现：`cloudfunctions/lost-found/index.ts:35-71` |
| D1-4 认领页只在帖主视角加载申请 | 复现：`miniprogram/pages/lost-found/claim/index.ts:62` |

定位：`claims.ts:215-222`（`listClaimsForPost` 首行即拒非帖主）、`mine/index.ts:4,26`、`claim/index.ts:62`。
后果：B 退出后无法回到自己的申请，「需补充」要求、对方是否已确认、确认按钮都无处可去。

**第二次修订补上了这条链的可见性缺口**：上一版只画「已通过」一态，看不出 B 此时能不能确认。
现在 24 屏拆成 C①/C②/C③ 三态并明确按钮归属，22 屏逐态标注 A 与 B 的按钮位置，23 屏做 A 侧镜像。
界面修法见设计 20、22、23、24 屏与第 8 节路径四。

### D2 · 草稿详情的非作者可见性

定位：`posts.ts:214-231`（`getPost` 不判 `status`），对照 `posts.ts:250-266`（`listPosts` 用 `isPostActive` 排除草稿）。

| 检查 | 结果 |
| --- | --- |
| D2-1 旁观账号凭 postId 直达读他人草稿 | **复现**：`{ok:true, status:"draft"}` |
| D2-3 列表不可见 / 详情可直达 | **复现**：`{listedDraft:false, detailReadable:true}` |
| D2-4 陌生人写操作被拒 | 符合期望 |
| D2-5 作者读自己草稿拿到私密特征 | 符合期望 |

界面修法见设计 23 屏（草稿仅本人可见）与 24 屏末尾的越权对照。

### D3 · 竞态与部分写入（证据原样保留）

| 检查 | 结果 | 定位 |
| --- | --- | --- |
| D3-0 顺序确认对照组 | 符合期望：单方 `accepted` + 仅自己时间戳；双方后 `completed` / `resolved` | `claims.ts:175-213` |
| D3-1 双方**同时**确认 | **复现**：`{claimStatus:"accepted", postStatus:"verifying"}` | `claims.ts:182-213` |
| D3-3 乐观锁 version | **复现**：并发后 `version:2`（期望 3）——`version` 只递增、从不作写入条件 | `claims.ts:210-211` |
| D3-5 同一认领人并发提交 | **复现**：`{activeClaims:2}`，违反领域 T4 | `claims.ts:83-97` |
| D3-6 私密表写入失败 | **复现**：`{publicRows:1, privateRows:0}`，公开表残留孤儿帖 | `posts.ts:119-120` |
| D3-7 孤儿帖已进公开列表 | **复现**：`{visibleInList:true}` | `posts.ts:260-261` |

#### 4.1 旧快照为什么会跳过结案

上一版只写了「两次读—改—写互相覆盖」，不够准确。实测（`.scratch/repro-stale-snapshot.cjs`）显示
**两个确认时间都成功落库了**，丢掉的不是数据，而是状态推进：

```
两人各自读到的快照:  ownerConfirmedAt=null, claimantConfirmedAt=null
两个请求都返回 ok:   A=true  B=true
双方确认时间都已落库: true
申请最终状态:         accepted（期望 completed）
帖子最终状态:         verifying（期望 resolved）
乐观锁 version:       2（两次写入，期望 3）
```

机制逐行看 `claims.ts`：

1. `claims.ts:182` 读申请 → 两请求都拿到「双方均未确认」的同一份快照。
2. `claims.ts:186-189` 鉴权与状态判断都基于这份快照，两边都认为可以确认。
3. `claims.ts:191-198` 各自只把自己那一半写进 `patch`（A 写 `ownerConfirmedAt`，B 写 `claimantConfirmedAt`），
   同时在自己内存里的 `claim` 对象上补齐——**各自的对象里对方那半仍是 null**。
4. `claims.ts:200` 的 `if (ownerConfirmedAt !== null && claimantConfirmedAt !== null)` 只在**内存对象**上判断，
   而该对象来自第 1 步的旧快照，因此两边都判为「对方还没确认」，都不进入 `completed` 分支。
5. `claims.ts:210-211` 用 `claim.version + 1` 组装 `patch`，但 `update` 无条件执行，
   `version` 没有出现在任何 `where/条件` 里，所以两次写入都成功，`version` 只到 2。

结果：库里两个时间戳都在、`status` 仍是 `accepted`、帖子仍是 `verifying`。用户看到「待对方确认」，
必须有人再点一次——第三次点击重新读到「双方都已确认」的快照，才走完 `completed`/`resolved`。

修法方向（阶段 2 落，需先写失败用例）：把 `status` 推进改成条件更新——以读到的 `version` 为条件，
失败即重读重试；`completed` 判定改为基于**写后重读**的结果，而不是内存里的旧快照。
帖子 `resolved` 与申请 `completed` 必须在同一判定下推进。

#### 4.2 阶段 2 怎样验证部分写入与重试

| 要验证的 | 手段 | 判据 |
| --- | --- | --- |
| 两步写入失败后不留孤儿 | 在 db 桩上让 `lost_found_post_private.add` 抛错，再查两个集合 | 公开表 0 行，或公开行带可识别的未完成标记且不出现在 `listPosts` |
| 孤儿不进公开列表 | 同上之后调用 `listPosts` | 返回里不含该标题 |
| 重试不产生第二条 | 同上之后用同一草稿编号重试 | 失败一次 + 成功一次 = 总量 1 条 |
| 重复确认幂等 | 同一方连点两次 `confirmHandover` | 第二次返回 ok 且不改对方字段、`version` 不再增 |
| 并发确认一致落库 | 两请求读同一旧快照后并发写（`repro-stale-snapshot.cjs` 的手法） | 申请 `completed` 且帖子 `resolved`，`version` 反映两次写入 |
| 并发重复申请 | 同帖同人两请求同时 `submitClaim` | 活跃申请恒为 1 条 |

这些用例先写成失败测试（红），再改实现转绿，对应 AGENTS.md 的「先写复现测试，再修复」。

### D4 · 规则评测被生产发布限额挡住（**本项只更新阶段二判据，阶段一不改**）

定位：`scripts/eval-lost-found.cjs:104` 固定账号 `'eval-owner'`；`posts.ts:70,87-89` 施加 `DAILY_POST_LIMIT = 10`。
实测第 11 条 `{failureClass:"conflict", message:"今天发布已达上限(10 条)"}`，`seed()` 直接 `throw`，指标全缺。
**本项继续列入阶段 2，本阶段不修、不改评测脚本。**

#### 4.3 阶段二的判据（本轮新增，已在内存 db 上验证路径可行）

判据四段，按顺序执行：

1. **按案例隔离样本**：每个案例用独立数据库桩（或独立集合前缀），案例之间不共享帖子集合。
2. **用合成账号通过 `createPost` 入库**：每案例按角色派生独立 openid（如 `synth-<caseId>-source`
   与 `synth-<caseId>-cand`），**走真实发布路径**（含校验、限额、写入两张表），不直接塞库。
3. **以帖主身份走 `listMatches`**：读候选走生产读路径（它内部会调 `ruleRecall` 并落库带版本与失效时间），
   不直接调 `ruleRecall` 纯函数。
4. **保留业务限额**：`DAILY_POST_LIMIT = 10` 与 `DAILY_CLAIM_LIMIT = 10` 都不放宽；评测样本量按
   每账号每日上限组织，超出就分账号或分日，不允许为评测开口子。

报告的三个数：**正例召回**（expected 是否进 top-1/3/5）、**相似干扰**（distractor 被召回数 / 总数）、
**无候选结果**（该案例候选数是否为 0）。

本轮已用 `.scratch/verify-d4-plan.cjs` 验证过这条路径本身走得通（`limitHit: 0`，6 案例 0 失败，
非帖主调用 `listMatches` 一律 `forbidden`）。**但同一脚本暴露了一个必须写进判据的陷阱**：

```
共享一个 db 时：
  negative-01  候选 1 条  负样本泄漏 0 条
按案例隔离 db 后：
  negative-01  候选 0 条  负样本泄漏 0 条
```

`negative-01` 在那个「1 条候选」里召回的是**别的案例留下的帖子**——它自己的负样本没漏，
但案例层面的读数是脏的。所以「按案例隔离」不是整洁偏好，而是指标正确性的前提：不隔离时
`无候选结果` 这一类会被别的案例的帖子污染成「有候选」。这条写进阶段 2 的验收，
对应 `.scratch/verify-d4-isolated.cjs` 的对照输出。

### D5 · 关闭原因未过联系方式校验（附带发现）

定位：`posts.ts:192-212`（`reason` 只 `slice(0,100)`），对照 `posts.ts:157` 与 `validate.ts:88`。
实测：`{closeOk:true, closeReasonPublic:"已找回，联系 13800138000"}`，且 `closeReason` 在
`publicView`（`posts.ts:54`）里对所有人可见——绕过 T2 的旁路。

## 5. 范围建议

### 纳入阶段 2

| 编号 | 项 | 理由 |
| --- | --- | --- |
| D1 | 新增 `getMyClaims` +「我的认领」页签 + 按 confirm 字段投影按钮 | 计划主路径「认领 → 重进查状态 → 交接」缺它走不通；按钮不能只看 `accepted` |
| D2 | `getPost` 拒绝非作者读草稿 | 隐私；与 `listPosts` 口径矛盾 |
| D3-1/3-3 | 交接确认改条件更新 + 写后重读判定 | 计划要求并发一致的完成态 |
| D3-5 | 同帖同人活跃申请唯一化 | 领域 T4 |
| D3-6/3-7 | 两步写入改「先私密后公开」或失败补偿 | 半成品帖会进公开列表 |
| D4 | 评测按案例隔离 + 合成账号 + `listMatches` 生产路径 | 否则阶段 2 拿不到正确指标（判据见 4.3） |
| D5 | `closePost` 的 `reason` 过 `hasContactToken` | 一行修复，堵 T2 旁路 |

### 留到后续

图片上传（17 屏已标后置）、AI 重排（候选仍走规则召回，`matches.ts:72` 的 `modelVersion` 保持空）、
公开校内试点、私聊、订阅通知、校方值班点、`reportPost` 无处理队列（`index.ts:62-66`）、
`listPosts` 全表读后内存分页（`posts.ts:260-266`）。

## 6. 验证入口

| 层 | 入口 | 覆盖 |
| --- | --- | --- |
| 云函数 action | `cloudfunctions/lost-found/index.ts` `main(event)` + `tests/lost-found-db-stub.cjs` | 权限、状态迁移、并发与失败分支 |
| 页面行为 | `miniprogram/pages/lost-found/{index,publish,detail,claim,mine}` | 两次点击、重进后状态、空态与失败重试 |
| 真机双账号 | 开发者工具真机预览，A/B 两个测试账号，C 旁观 | 受控开关、越权拒绝、交接确认、样本清理 |
| 规则评测 | `npm run eval:lost-found -- recall`（阶段 2 改造后） | 相似干扰、无候选、明确负样本漏入 |
| 既有回归 | `npm run verify:wechat`、`npm test` | 四 tab 导航与资讯原路径；首页无失物招领快捷入口 |

## 7. 设计评审件

12 屏新增（13–24），复用 01–12 旧稿与既有令牌/版式。`_mockup.css` 与 `_mockup-2.css` 未改动，
旧 PNG 未重渲染；第二次修订的增量全在 `_mockup-3.css`。

| 屏 | 文件 | 覆盖 |
| --- | --- | --- |
| 13 | `13-校园入口-受控第三卡片.html` | 完整校园页底稿 + 三态（可见 / 隐藏 / 直达被拒） |
| 14 | `14-拾获列表-筛选与失败.html` | 路径一入口；换行筛选（320px 全类别可见）；空态；读取失败 |
| 15 | `15-丢失帖与文字候选.html` | 路径二入口；丢失列表；有候选 / 无候选 / 候选读取失败 |
| 16 | `16-拾获帖详情-认领入口.html` | 两条路径汇合；C/B/A 三种可见性；已结案 |
| 17 | `17-文本发布-两段与重试.html` | 两段输入；图片后置；结果待核实；未提交需修改 |
| 18 | `18-认领提交-B首次提交.html` | 表单默认留空；已提交出口；重复提交被拒；结果待核实 |
| 19 | `19-申请处理-A要求补充.html` | A 查看申请；填写要求；已发出；结果待核实 |
| 20 | `20-补充核验-B重进并提交.html` | B 重进落点；补充表单默认留空；已提交；结果待核实；校验拒绝（D1 修法） |
| 21 | `21-复核通过-A处理申请.html` | A 复核；通过弹窗；已通过；结果待核实；校验拒绝 |
| 22 | `22-交接确认-四态与重试.html` | 四态 + A/B 按钮位置逐态标注 + 结果待核实 |
| 23 | `23-我的发布-状态全景.html` | A 的返回路径；已通过三态镜像 |
| 24 | `24-我的认领-状态全景.html` | B 的重进路径；已通过 C①/C②/C③；空态；读取失败；越权对照 |

### 渲染命令与结果

```bash
# 390px 主审图
node scripts/render-mockups.mjs docs/design/lost-found --only 13,14,15,16,17,18,19,20,21,22,23,24 --width 390
# → 复制到 png-390/

# 320px 窄屏图（校验宽度 + 横向溢出）
node scripts/render-mockups.mjs docs/design/lost-found --only 13,14,15,16,17,18,19,20,21,22,23,24 --width 320 --check-overflow
# → 复制到 png-320/
```

两轮 `EXIT=0`，宽度校验与溢出检查通过。实际高度（390px / 320px）：

| 屏 | 390px | 320px |
| --- | --- | --- |
| 13 校园页 | 3979 | 4138 |
| 14 拾获列表 | 2331 | 2649 |
| 15 丢失帖与候选 | 2721 | 2923 |
| 16 拾获帖详情 | 2094 | 2270 |
| 17 文本发布 | 2673 | 3072 |
| 18 认领提交 | 2086 | 2320 |
| 19 申请处理 | 2169 | 2299 |
| 20 补充核验 | 2526 | 2652 |
| 21 复核通过 | 1995 | 2106 |
| 22 交接确认 | 2287 | 2534 |
| 23 我的发布 | 2997 | 3223 |
| 24 我的认领 | 3355 | 3656 |

### 触控面与「其他」可见性实测

用 `.scratch/measure-mockups.cjs` 在 CDP 里逐元素量盒高，检查项：
`.btn / .mini-btn / .chip / .nav-action / .seg-item / .tab / .campus-tile / .u2-btn / .u2-text-link /
.tabbar-item / .input / .textarea / .check-row` 的 `width` 与 `height` 都 ≥ 44px，任意 `.chip` 的
`right` 不越过视口、也不被所在行裁切，并单独核对每个「其他」胶囊的可见性与尺寸。

```
$ node .scratch/measure-mockups.cjs --width 320
PASS 13-校园入口-受控第三卡片.html  vw=320 scrollW=320  small=0 clipped=0 其他=[]
PASS 14-拾获列表-筛选与失败.html  vw=320 scrollW=320  small=0 clipped=0 其他=[{"w":50,"h":44,"visible":true,"right":206},{"w":50,"h":44,"visible":true,"right":148}]
PASS 15-丢失帖与文字候选.html  vw=320 scrollW=320  small=0 clipped=0 其他=[{"w":50,"h":44,"visible":true,"right":206}]
PASS 16-拾获帖详情-认领入口.html  vw=320 scrollW=320  small=0 clipped=0 其他=[]
PASS 17-文本发布-两段与重试.html  vw=320 scrollW=320  small=0 clipped=0 其他=[{"w":50,"h":44,"visible":true,"right":66}]
PASS 18-认领提交-B首次提交.html  vw=320 scrollW=320  small=0 clipped=0 其他=[]
PASS 19-申请处理-A要求补充.html  vw=320 scrollW=320  small=0 clipped=0 其他=[]
PASS 20-补充核验-B重进并提交.html  vw=320 scrollW=320  small=0 clipped=0 其他=[]
PASS 21-复核通过-A处理申请.html  vw=320 scrollW=320  small=0 clipped=0 其他=[]
PASS 22-交接确认-四态与重试.html  vw=320 scrollW=320  small=0 clipped=0 其他=[]
PASS 23-我的发布-状态全景.html  vw=320 scrollW=320  small=0 clipped=0 其他=[]
PASS 24-我的认领-状态全景.html  vw=320 scrollW=320  small=0 clipped=0 其他=[]

320px：12 屏，0 屏存在问题
EXIT=0
```

390px 同一脚本同样 `12 屏 / 0 屏存在问题`，`EXIT=0`。

**320px 下「其他」的证据**：14 屏出现两个「其他」胶囊（状态 A 的类别行与状态 B 的类别行），
尺寸均为 50×44，`visible:true`，右边界 206 与 148，都在 320px 视口内；17 屏的「其他」在 66，
同样完整可见。`clipped=0` 表示没有任何胶囊被所在行裁掉。上一版用 `overflow:hidden` 的
`.filter-row`，第五个类别会整块消失——这一项是本轮改动的直接证据。

## 8. 逐状态走读

四条链共用一组样本：蓝色挂绳、三把钥匙（含一把车钥匙）、核验特征「挂绳内侧写着两个字」、
区域「一教」、时间「11-25 · 下午」、交接地点「团队约定的公共见面点」。图中无真实 OpenID、凭据、
证件号、联系方式与精确位置。

**路径一（B 从拾获列表）**：13 状态1 → 14 状态A → 16 状态A → 18 状态A → 18 状态B。
**路径二（B 从本人丢失帖）**：14 切丢失 → 15 状态A → 15 状态B → 15 状态C → 16 状态A → 18 状态A。
**路径三（补充与结案）**：19 状态A → 19 状态B → 19 状态C → 20 状态A → 20 状态B → 20 状态C →
21 状态A → 21 状态C → 22 状态① → 22 状态② → 22 状态③ → 22 状态④。
**路径四（B 重进后找到确认入口，本轮新增）**：13 状态1 → 14 页头「我的」→ **24 状态C①**（「去确认交接」）
→ 22 状态①（B 视角「我已接收」）→ 24 状态C③；另从 **24 状态C②** 直点「我已接收」→ 22 状态④。
末态 24 状态D。

判定规则：C① C② C③ 三态的 claim 状态都是 `accepted`，能做什么由 `claimantConfirmedAt` /
`ownerConfirmedAt` 投影决定，**不能只看 claim 状态**。23 屏是 A 侧镜像（①「去确认交接」、
③「我已交付」、②只读）。

每屏末尾的 `.act-table` 是按钮级对照（可点元素 / 角色 / 入口 / 目标状态），12 屏共 80 条
（13:5、14:6、15:7、16:6、17:8、18:5、19:7、20:7、21:6、22:7、23:9、24:7）。

## 9. 未覆盖项与待验

- **真实云函数**：未部署、未回读线上版本；所有云函数结论来自内存 db 桩。
- **双账号 / 真机**：未执行，无设备记录。按计划属阶段 3。
- **受控配置**：仓库当前无任何开关实现（`miniprogram` 与 `cloudfunctions` 均搜不到 feature flag / allowlist）；
  13 屏是期望形态，实现属阶段 2。
- **交互盲区**：下滑手势、加载动画、无障碍朗读不在静态图范围。
- **规则评测指标**：D4 修复前无法给出正式 `Recall@1/3/5`、干扰误排与负样本漏入；判据已定并验证路径可行。
- **待拍板**：默认页签、区域清单、时段枚举、交接公共见面点候选清单、第三卡片文案。

## 10. 与旧实现的差异

| 项 | 旧稿 01–12 | 第一轮 13–24 | 本版 13–24 |
| --- | --- | --- | --- |
| 校园入口 | 未画 | 只画工具网格 | 完整校园页底稿，只加第三张卡片 |
| B 重进后 | 11 屏有页签，未画返回路径 | 「已通过」一态，看不出能否确认 | C① / C② / C③ 三态，按钮按 confirm 字段投影 |
| 表单默认值 | — | 预填原回答 | 认领与补充表单默认留空（与 `claims.ts:50` 一致） |
| 公开地点 | — | 出现楼层、值班室、服务台代管 | 只到楼宇或片区；交接写团队约定的公共见面点 |
| 写入失败 | — | 刷新与重试混写 | 结果待核实（先刷新）／未提交需修改（直接重交）两类 |
| 320px 类别 | — | `.filter-row` 裁掉「其他」 | 换行容器，五个类别全可见，实测 50×44 |
| 触控 | 未约束 | 按钮与胶囊 ≥44px | 追加输入框、授权控件、底栏与卡片，390/320 各实测 |
| 样式 | 固定 `.mock{width:390px}` | `_mockup-2.css` 自适应 | 追加 `_mockup-3.css`，前两个文件未改 |

## 11. 是否建议进入阶段 2

**建议进入，但把 D1 作为第一交付项**：计划要求「认领 → 重进查状态 → 审核/补充 → 双方交接」依次可走查，
缺 D1 时第二段无法走。D2/D3/D5 已复现，按「先写失败复现测试、再最小实现」执行；D4 在阶段 2 按 4.3 判据处理。

## 12. 请 Codex 重点复验

1. **24 屏 C①/C②/C③ 与 22 屏四态的对应**：三态 claim 都是 `accepted`，按钮归属只由 confirm 字段决定。
   请核对图中每态的按钮与 `claims.ts:191-198` 写入的字段是否一一对上。
2. **13 屏是否真的只加了第三张卡片**：页头、学校卡、资讯、底栏与既有图标是否与
   `miniprogram/pages/campus/index.wxml` 一致，未授权态是否彻底不渲染。
3. **D4 判据与跨案例污染**：请用 `.scratch/verify-d4-plan.cjs` 与 `.scratch/verify-d4-isolated.cjs`
   独立确认「按案例隔离」改变了 `negative-01` 的读数，并判断这是否足以证明隔离是必要前提。
