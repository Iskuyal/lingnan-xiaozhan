# 失物招领受控体验 · 阶段 1 记录（基线与设计）

日期：2026-11-26。分支 `codex-lost-found-controlled-experience`，基线 `main@ef39d5e0c1fadc6f79b99fca4fba3300b45648cf`。
范围依据[受控体验计划](../../planning/lost-found-controlled-experience-2026-11-26.md)，规则来源追溯
[旧实施框架](../../planning/lost-found-framework.md)与[领域文档](../../domain/lost-found.md)。

本阶段只交设计与阶段记录，不改业务代码。**未进入阶段 2**：等 Codex 审图结论与负责人继续指令。

## 1. 本阶段目标与验收条目

目标：把受控范围固化成可评审的界面与可复现的缺陷清单，让阶段 2 只做「按图实现 + 修已复现缺陷」。

| 计划验收条目 | 本阶段落点 |
| --- | --- |
| 复跑基线，整理缺口和测试入口 | 本文第 2、3 节 |
| 复用旧稿，补校园入口、文本发布、我的认领、核验与交接关键状态的 HTML/PNG | `docs/design/lost-found/` 新增 13–20 屏 |
| PNG 覆盖 390px 和 320px | `png-390/`、`png-320/` |
| 能走读 A/B/C 的主路径、空态、错误、驳回与等待 | 13–20 屏逐屏标注角色与状态 |
| Codex 确认实施范围后进入阶段 2 | 待审 |

## 2. 基线与环境

| 项 | 值 |
| --- | --- |
| 仓库 | `F:\VibeCoding\wx-match` |
| 原工作区分支 / SHA | `main` / `ef39d5e0c1fadc6f79b99fca4fba3300b45648cf` |
| 原工作区状态 | 有未提交改动：赛事材料（`docs/competition/**` 的 md/docx/pdf 与 `scripts/build-competition-*.py`、`tests/submission_package_test.py`）与 `docs/planning/lost-found-controlled-experience-2026-11-26.md`（已 `A` 暂存）、`docs/tasks/lost-found-controlled-experience-prompt.md`（已 `A` 暂存）；另有未跟踪的 `.firecrawl/`、三份赛事 PDF/DOCX。**本轮未改动、未提交、未清理这些文件。** |
| 隔离工作树 | `F:\VibeCoding\wx-match\.agents\worktrees\codex-lost-found-controlled-experience` |
| 分支 | `codex-lost-found-controlled-experience`（从 `ef39d5e` 创建） |
| 依赖 | `npm ci` 装 174 包（工作树独立 `node_modules`，未复用原工作区） |
| 运行时 | Node `v24.16.0`（满足 `engines.node >= 22`） |

工作树放在 `.agents/worktrees/`，被 `.agents/worktrees/.gitignore` 忽略，原工作区 `git status` 未因此多出条目。
本阶段验收方法：**静态审阅 + 内存数据库桩复现 + 设计图评审**，不连云、不写远端集合、不部署。

## 3. 基线命令与结果（原样）

按顺序执行，退出码为实测值。

```
$ npm run typecheck
> tsc --noEmit && tsc --noEmit -p cloudfunctions/tsconfig.json
EXIT=0

$ npm run build
> node scripts/build.mjs
部门动态语料已注入 ai 云函数（5 个组织，核查日期 2026-09-18）
升学语料已注入 ai 云函数（4 份材料、25 个段落、版本 adv-corpus-71b5cec1700d）
答辩练习材料已注入 ai 云函数（2 份、3050 字，正文逐字取自 G0 冻结件）
微信小程序已构建至 dist/
EXIT=0

$ node --test tests/lost-found-entry.test.cjs
tests 1 | pass 1 | fail 0    EXIT=0

$ node --test tests/lost-found-flow.test.cjs
tests 14 | pass 14 | fail 0   EXIT=0

$ node --test tests/lost-found-validate-state-security.test.cjs
tests 16 | pass 16 | fail 0   EXIT=0

$ npm run eval:lost-found -- recall
失败:评测集入库失败:今天发布已达上限(10 条)(丢了东西)
EXIT=1

$ npm run docs:check
文档检查：240 个 Markdown，1633 个本地引用，0 个错误。
EXIT=0
```

三个专项文件合计 **31 项全过**（1 + 14 + 16），与计划第「31 项专项测试通过」一致。
与计划记载的**唯一差异**是 `eval:lost-found -- recall`：计划记「在样本入库时失败」，本轮复现同一失败，
根因见 D4。

## 4. 问题清单（已定位到文件与行）

复现脚本：`.scratch/repro-phase1-issues.cjs`（未入库，`gitignored`）。它加载 `dist/cloudfunctions/lost-found/*.js`
与 `tests/lost-found-db-stub.cjs`，用内存 db 跑真实数据层函数。18 项检查中 **13 项复现缺陷**，5 项符合期望。

```
$ node .scratch/repro-phase1-issues.cjs
== 汇总：18 项检查，13 项复现 ==
```

### D1 · 认领人重新进入无稳定入口、看不到自己的申请状态（阻断阶段 2 主路径）

| 检查 | 结果 |
| --- | --- |
| D1-1 服务层无「读本人认领」导出 | 复现：`Object.keys(services/lost-found)` 中无 `getMyClaims` 类函数 |
| D1-2 「我的」页只调 `getMyPosts` | 复现：`miniprogram/pages/lost-found/mine/index.ts:26` 只 `getMyPosts()` |
| D1-3 云函数 15 个 action 无认领人视角查询 | 复现：`cloudfunctions/lost-found/index.ts:35-71` 无对应 case |
| D1-4 认领页只在帖主视角加载申请 | 复现：`miniprogram/pages/lost-found/claim/index.ts:62` `if (post.isOwner === true) this.loadClaims()` |

定位：

- `cloudfunctions/lost-found/index.ts:54-55` — `listClaimsForPost` 只服务帖主；缺 `getMyClaims`。
- `cloudfunctions/lost-found/claims.ts:215-222` — `listClaimsForPost` 首行即 `post.ownerOpenId !== openid → forbidden`，认领人无从读取自己的记录。
- `miniprogram/pages/lost-found/mine/index.ts:4,26` — 只有 `getMyPosts`，无认领页签的数据来源。
- `miniprogram/pages/lost-found/claim/index.ts:62` — 认领人重进认领页只看到空白表单，看不到「待核验 / 需补充 / 待对方确认」。

后果：B 退出后无法回到自己那条申请；「需补充」的要求、对方是否已确认、确认按钮都无处可去。这正是计划
第 9 行记的「认领人端缺少稳定的『我的认领』入口及返回后查看状态的链路」。

### D2 · 草稿详情的非作者可见性（隐私 + 与列表口径矛盾）

定位：`cloudfunctions/lost-found/posts.ts:214-231`（`getPost` 不判 `status`），对照 `posts.ts:250-266`
（`listPosts` 用 `isPostActive` 过滤，草稿被排除）。

| 检查 | 结果 |
| --- | --- |
| D2-1 旁观账号凭 postId 直达读他人草稿 | **复现**：`{ok:true, status:"draft", title:"草稿：水杯"}` |
| D2-3 列表不可见 / 详情可直达 | **复现**：`{listedDraft:false, detailReadable:true}` |
| D2-4 陌生人写操作被拒 | 符合期望：`{claim:"conflict", close:"forbidden", delete:"forbidden"}` |
| D2-5 作者读自己草稿拿到私密特征 | 符合期望：`{ok:true, isOwner:true, hasTraits:true}` |

后果：草稿正文（含未完成表述、可能的私人细节）对任何拿到 postId 的账号可读。`postId` 可来自
`getMyPosts`、候选、审计或历史分享，不能作为访问凭据。写操作侧已正确拒绝，缺的是读侧。

### D3 · 竞态与部分写入（并发交接、重复申请、两步写入）

定位与结果：

| 检查 | 结果 | 定位 |
| --- | --- | --- |
| D3-0 顺序确认对照组 | 符合期望：单方 `accepted` + `ownerConfirmedAt` 有值、`claimantConfirmedAt` 为 null；双方后 `completed` / 帖子 `resolved` | `claims.ts:175-213` |
| D3-1 双方**同时**确认 | **复现**：`{claimStatus:"accepted", postStatus:"verifying"}`，期望 `completed` / `resolved` | `claims.ts:182-213` |
| D3-3 乐观锁 version | **复现**：并发后 `version:2`（期望 3），说明 `version` 只递增、从不作为写入条件 | `claims.ts:210-211` |
| D3-5 同一认领人并发提交 | **复现**：`{activeClaims:2}`，违反领域 T4「同帖同人仅一条活跃申请」 | `claims.ts:83-97` |
| D3-6 私密表写入失败 | **复现**：`{publicRows:1, privateRows:0}`，公开表残留孤儿帖 | `posts.ts:119-120` |
| D3-7 孤儿帖是否已可见 | **复现**：`{visibleInList:true}` | `posts.ts:260-261` |

机制（D3-1）：`confirmHandover` 是「读 → 判断 → 改 → 写」，两端请求都读到 `accepted` 且对方确认时间为
`null`，各自只把自己那一半写入 `patch`，后写者覆盖先写者；两边都没看到「双方都已确认」，因此谁都不结案。
用户可见后果：A、B 都点了确认，界面仍显示「待对方确认」，必须有人再点一次（D3-4 证实第三次点击才结案）。
计划第 27 行要求「并发完成应使申请和帖子得到一致的完成状态」，当前不满足。

机制（D3-6）：`createPost` 先写 `lost_found_posts` 再写 `lost_found_post_private`，无事务、无补偿。
第二步抛错时公开帖已存在并已进列表；该帖没有私密特征，认领比对将永远命中不到特征（`claims.ts:101-109` 落到
`traitsMatched=false`），且用户重试会再建一条。

### D4 · 规则评测被生产发布限额挡住（无可用指标）

定位：`scripts/eval-lost-found.cjs:104` 用固定账号 `'eval-owner'` 入库全部样本；`posts.ts:70,87-89`
对同一 `ownerOpenId` 施加 `DAILY_POST_LIMIT = 10`。

| 检查 | 结果 |
| --- | --- |
| D4-1 单账号连续入库首个失败点 | **复现**：第 11 条 `{failureClass:"conflict", message:"今天发布已达上限(10 条)"}` |

后果：`eval-set.json` 的成对样本 + 干扰样本 + 负样本远超 10 条，脚本在 `seed()` 里 `throw`，`recall` 指标
全部缺失（与计划第 11 行一致）。三条候选修法（阶段 2 定，需负责人拍板）：

1. 评测样本按「每个案例独立账号」入库（`eval-owner-<caseId>`），保住生产限额不变——**推荐**，最贴近真实召回路径；
2. 评测走 `ruleRecall` 的纯函数形态（不经 `createPost`），代价是绕开了一层输入校验；
3. 为评测放开发布限额，代价是取消了一条生产约束。

计划要求「保留生产业务发布限额和真实召回路径」，因此方案 1 与要求一致，2、3 都削弱其中一项。

### D5 · 关闭原因未过联系方式校验（附带发现）

定位：`posts.ts:192-212`（`closePost` 的 `reason` 只 `slice(0,100)`），对照 `posts.ts:157` 与
`validate.ts:88`（`createPost` / `updatePost` 的 `description` 走 `hasContactToken`）。

| 检查 | 结果 |
| --- | --- |
| D5-1 关闭原因写手机号 | **复现**：`{closeOk:true, closeReasonPublic:"已找回，联系 13800138000"}`，且 `closeReason` 在 `publicView`（`posts.ts:54`）里对所有人可见 |

后果：绕过 T2（联系方式泄露）的旁路——先发干净描述，再把手机号写进关闭原因，公开详情即可见。

## 5. 范围建议

### 建议纳入阶段 2（阻断主路径或已复现）

| 编号 | 项 | 理由 |
| --- | --- | --- |
| D1 | 新增认领人视角查询（`getMyClaims`）+「我的认领」页签 | 计划主路径「认领 → 重进查状态 → 双方交接」缺它就走不通 |
| D2 | `getPost` 拒绝非作者读草稿 | 隐私；且与 `listPosts` 口径矛盾 |
| D3-1/3-3 | 交接确认改条件更新（`version` 匹配才写） | 计划明确要求并发一致完成态 |
| D3-5 | 同帖同人活跃申请唯一化（幂等键/条件写） | 领域 T4 |
| D3-6/3-7 | 两步写入改「先私密后公开」或失败补偿删除 | 半成品帖会进公开列表 |
| D4 | 评测样本按案例独立账号 | 否则拿不到基线指标，阶段 2 无法验收「规则评测」 |
| D5 | `closePost` 的 `reason` 过 `hasContactToken` | 一行修复，堵 T2 旁路 |

### 建议留到后续（本轮不做）

- 图片上传（`04` 屏的审核失败路径本轮不实现，发布页明确标注后置）。
- AI 重排（`07`/`08` 屏的模型不可用降级保留为设计，实现仍走规则召回；`matches.ts:72` 的 `modelVersion` 保持空）。
- 公开校内试点、私聊、订阅通知、校方值班点。
- `reportPost` 只写审计不落集合（`index.ts:62-66`），举报无处理队列——不影响 A/B/C 主路径，按计划归后续。
- `listPosts` 全表读后再内存过滤分页（`posts.ts:260-266`），当前样本量下可用，量级上升后需下推到查询。

## 6. 验证入口（阶段 2/3 用）

| 层 | 入口 | 覆盖 |
| --- | --- | --- |
| 云函数 action | `cloudfunctions/lost-found/index.ts` `main(event)`，用 `tests/lost-found-db-stub.cjs` 注入内存 db | 每个 action 的权限、状态迁移、并发与失败分支 |
| 页面行为 | `miniprogram/pages/lost-found/{index,publish,detail,claim,mine}`，用现有 mock `wx` 的测试约定 | 两次点击、重进后状态、空态与失败重试渲染 |
| 真机双账号 | 微信开发者工具真机预览，A/B 两个测试账号，C 旁观账号 | 受控配置开关、越权拒绝、交接确认、样本清理 |
| 规则评测 | `npm run eval:lost-found -- recall` | 相似干扰、无候选、明确负样本漏入 |
| 既有回归 | `npm run verify:wechat`、`npm test` | 「今天/课表/学习/校园」导航与资讯原路径；首页无失物招领快捷入口 |

## 7. 设计评审件

新增 8 屏（13–20），复用 01–12 旧稿与既有令牌/版式。样式增量放 `_mockup-2.css`，不改 `_mockup.css`
既有选择器，旧 PNG 未重渲染。

| 屏 | 文件 | 覆盖 |
| --- | --- | --- |
| 13 | `13-校园入口-受控配置.html` | 校园入口开/关、关闭态直达页 |
| 14 | `14-列表与筛选-文本首版.html` | 页头「我的」、三段筛选、文本卡片、状态徽标 |
| 15 | `15-发布-文本两段与重试.html` | 公开/核验两段、图片后置、半途失败重试、服务端拒绝 |
| 16 | `16-我的认领-重进查状态.html` | 需补充/待对方确认/已完成/已拒绝、空态、失败重试（D1 修法） |
| 17 | `17-认领核验-发布者处理.html` | 多申请、要求补充、旁观者直达被拒 |
| 18 | `18-交接-单方待确认与双方结案.html` | 单方待确认、已结案、并发结案期望、失败重试、已关闭终态（D3 修法） |
| 19 | `19-我的发布-个人状态与终态.html` | 六种状态、空态、非作者直达的期望表现（D2 修法） |
| 20 | `20-认领提交-三账号走读.html` | B 提交、提交后出口、C 旁观详情、受控关闭终态 |

渲染命令（按指令先用一种尺寸单存、再渲另一种）：

```bash
# 390px：实现依据
node scripts/render-mockups.mjs docs/design/lost-found --only 13,14,15,16,17,18,19,20 --width 390
# → 复制到 docs/design/lost-found/png-390/

# 320px：窄屏主操作可用性（脚本同时校验宽度与横向溢出）
node scripts/render-mockups.mjs docs/design/lost-found --only 13,14,15,16,17,18,19,20 --width 320 --check-overflow
# → 复制到 docs/design/lost-found/png-320/
```

两轮实测均 `EXIT=0`，宽度校验通过、无横向溢出：

```
ok 13-校园入口-受控配置.html → png/13-校园入口-受控配置.png (390×1407 @2x)
ok 14-列表与筛选-文本首版.html → png/14-列表与筛选-文本首版.png (390×876 @2x)
ok 15-发布-文本两段与重试.html → png/15-发布-文本两段与重试.png (390×1908 @2x)
ok 16-我的认领-重进查状态.html → png/16-我的认领-重进查状态.png (390×1451 @2x)
ok 17-认领核验-发布者处理.html → png/17-认领核验-发布者处理.png (390×1343 @2x)
ok 18-交接-单方待确认与双方结案.html → png/18-交接-单方待确认与双方结案.png (390×1537 @2x)
ok 19-我的发布-个人状态与终态.html → png/19-我的发布-个人状态与终态.png (390×1702 @2x)
ok 20-认领提交-三账号走读.html → png/20-认领提交-三账号走读.png (390×1571 @2x)

（320px 同 8 屏，高度 1421/932/1980/1527/1363/1573/1739/1646，--check-overflow 通过）
```

样张位置：

- `docs/design/lost-found/png-390/13..20-*.png` — 390px，实现抄这里的数字（评审以此为准）。
- `docs/design/lost-found/png-320/13..20-*.png` — 320px，窄屏可用性。
- `docs/design/lost-found/png/` — 脚本最后一次渲染的尺寸（当前 320px），因脚本按同名写入，故另存两份。

已自查图面：13/16/18 三屏逐张看过，18 屏 B 段时间线曾按「认领人在前」排错，已按时间顺序改正并重渲两尺寸。
320px 下 A/B/C 段的「返回我的发布」「重新确认」「返回校园」等主操作均在首屏内可点击。

## 8. 未覆盖项与待验

- **真实云函数**：未部署、未回读线上版本；所有云函数结论来自内存 db 桩。
- **双账号 / 真机**：未执行，无设备记录。计划阶段 3 才要求。
- **受控配置**：仓库当前**没有任何开关实现**（`miniprogram` 与 `cloudfunctions` 中搜不到 feature flag / allowlist）。
  13 屏画的是期望形态，实现属阶段 2。
- **设计图的交互盲区**：下滑手势、加载动画、无障碍朗读不在静态图范围，按 `product/spec.md` 与既有验收脚本处理。
- **规则评测指标**：D4 修复前无法给出 `Recall@1/3/5`、干扰误排与负样本漏入数字。

## 9. 与旧实现的差异

| 项 | 旧稿（01–12） | 本轮（13–20） |
| --- | --- | --- |
| 认领人回状态 | 11 屏有「我的认领」页签，但未画从列表进入的路径，也未画「需补充」的补充动作 | 14 屏页头常驻「我的」+ 16 屏完整状态集与补充按钮 |
| 入口 | 未画校园页入口 | 13 屏按校园页磁贴区增加，关闭态画到直达页 |
| 发布 | 03/04 屏含图片与审核失败 | 15 屏文本两段，图片标为后置 |
| 交接 | 12 屏左图右文，单方/双方状态混在一屏 | 18 屏拆成 A/B/C/D + 终态五段，并发期望单独成段 |
| 样式 | `_mockup.css` 固定 `.mock{width:390px}` | `_mockup-2.css` 覆盖为 `width:100%;max-width:390px`，支持 320px |

## 10. 是否建议进入阶段 2

**建议进入，但先改一处范围**：把 D1（认领人查询链路）视为阶段 2 的第一交付项，因为计划要求
「认领 → 重进查状态 → 审核/补充 → 双方交接」依次可走查，缺 D1 时第二段无法走。D2/D3/D4/D5 已复现，
按「先写失败复现测试、再最小实现」执行即可。

## 11. 请 Codex 重点复验

1. **18 屏的并发段与 D3-1 的对应关系**：图 C 段声明「双方几乎同时确认 → 已结案」，而当前实现会停在
   `accepted`/`verifying`。请独立确认这不是图面夸大，而是可复现缺陷（`.scratch/repro-phase1-issues.cjs` 的 D3-1/D3-4）。
2. **16 屏的信息边界**：认领人视角不显示核验回答原文（`claims.ts:43-57` 的 `includeEvidence`），但页面是否仍
   可能通过帖子详情拿到私密特征？请核对 `getPost` 对认领人的投影（当前只对帖主回 `verificationTraits`）。
3. **D4 的修法选择**：我推荐「按案例独立账号」，代价是 `eval-set.json` 的 seed 逻辑改动。请判断这是否算
   「保留真实召回路径」，或应改为纯函数调用 `ruleRecall`。
