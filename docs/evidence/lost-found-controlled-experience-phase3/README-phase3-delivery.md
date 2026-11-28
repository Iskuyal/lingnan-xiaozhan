# 失物招领受控体验 · 阶段 3 交付记录

日期：2026-11-27。分支 `codex-lost-found-controlled-experience`（隔离工作树，不合入 `main`）。

- 阶段二终版（本阶段起点）：`94a1a5e8789ddfafc5a725cc2a6897534aff336e`
- 运行与验收手册：[README.md](README.md)（环境变量、8 集合安全规则与索引、三角色走查表、清理与回退）

本文件只记**本阶段实跑了什么、结果是什么、哪一条不算证据**。手册写怎么做，这里写做了什么。

---

## 1. 本阶段改了什么

| 改动 | 文件 | 为什么 |
| --- | --- | --- |
| 补函数级锁文件 | `cloudfunctions/lost-found/package-lock.json`（新增，104 个传递依赖） | 此前该函数是四个云函数里唯一没有锁文件的，`wx-server-sdk` 的传递依赖无约束 |
| 补 `overrides` | `cloudfunctions/lost-found/package.json` | 不加时 `npm audit` 报 6 个通告（1 moderate / 5 high）；加后 0 漏洞，与 ai / timetable / newsSync 同口径 |
| 新增阶段三离线门禁 | `scripts/verify-lost-found-phase3.cjs`（新增） | 把手册里靠人眼看的门禁项变成断言；同时把「必须真云才能定」的项显式打印为 `BLOCKED`，不许伪装通过 |
| 注册 npm 脚本 | `package.json` → `verify:lost-found-phase3` | 与既有 `verify:*` 一致，CI 与复审可直接跑 |
| 新增阶段三手册 | `docs/evidence/lost-found-controlled-experience-phase3/README.md` | 计划第 3 阶段要求的运行与验收手册 |
| 新增本记录 | `docs/evidence/lost-found-controlled-experience-phase3/README-phase3-delivery.md` | 阶段交付格式要求的实跑结果与环境/桩/真实云区分 |

**没有改业务代码。** 阶段三的交付面是配置、依赖锁定与可执行门禁；
`cloudfunctions/lost-found/*.ts` 与 `miniprogram/pages/lost-found/**` 在本阶段一行未动。

---

## 2. 实跑命令与结果

全部在本机执行（Windows，Node v24.16.0，npm 11.17.0），分支
`codex-lost-found-controlled-experience`。

| 命令 | 结果 | 退出码 |
| --- | --- | --- |
| `npm run typecheck` | 两份 tsconfig 均通过，无输出 | 0 |
| `npm run build` | 小程序构建至 `dist/`；ai 语料 5 组组织 / 升学 4 份 25 段 / 答辩 2 份 3050 字 | 0 |
| `npm run verify:lost-found-phase2` | **37 项全通过** | 0 |
| `npm ci --ignore-scripts --prefix dist/cloudfunctions/lost-found` | `added 104 packages`，`found 0 vulnerabilities` | 0 |
| `npm run verify:lost-found-phase3` | **离线通过 23 项 · 失败 0 项 · 待真云/真机验证 10 项** | 0 |
| `npm test` | **1432 项全通过**，0 失败 | 0 |
| `npm run eval:lost-found -- recall` | 正例 Recall@1/3/5 = **3/3**；相似干扰召回 1 条、排在正例之前 0 条；无候选 1/1 正确；明确负样本漏入 **0/2**；样本入库触发限额 **0** 次；限额复核：同账号第 11 条被拒 | 0 |
| `npm run docs:check` | 247 个 Markdown，1682 个本地引用，**0 个错误** | 0 |
| `npm audit --prefix dist/cloudfunctions/lost-found --audit-level=low` | `found 0 vulnerabilities` | 0 |
| `git diff --check 94a1a5e..HEAD` | 无空白错误 | 0 |
| `git status --short` | 仅本阶段文件（见第 6 节） | — |

> **顺序说明（踩过一次，记下来）。** `npm test` 内部先 `npm run build`，而 build 会清空 `dist`
> 并连带删掉 `dist/cloudfunctions/lost-found/node_modules`。所以上表的顺序是**有意排的**：
> build → phase2 → `npm ci` → phase3 门禁 → 再跑 `npm test`。
> 如果先跑 `npm test`，`G8-E` 会退回 `BLOCKED`（第 2.2 节 G8 的 5 项只有 4 项 PASS）。
> 脚本已把补救命令写进 `G8-E` 的 `BLOCKED` 说明里。

### 2.1 函数级依赖审计明细

```
锁文件条目:      104(另加根条目,lockfileVersion 3)
wx-server-sdk:   4.0.2
axios:           0.34.0
qs:              6.16.1
lodash.set:      4.1.0(别名 set-value)
lodash.unset:    4.18.0
锁与磁盘一致性:  104/104 一致,0 缺失,0 版本不符
原生 .node:      无(binding.gyp 亦无)
audit:           found 0 vulnerabilities
```

不加 `overrides` 时的对照实测：`audited 101 packages` / `6 vulnerabilities (1 moderate, 5 high)`。
这说明锁文件与 `overrides` 两者缺一不可——只锁不定版本照样把旧依赖锁进去。

### 2.2 阶段三离线门禁的 23 项

| 组 | 项 | 断言 |
| --- | --- | --- |
| G1 | 3 项（A/B/C） | 开关关闭时，各 18 个 action + 1 个拼错 action 全部 `forbidden` 且 `data` 为空 |
| G2 | 2 项 | 开关打开但 C 未受邀 → 只读动作全拒且无数据；A 受邀 → 正常进入（防「全拒」假绿） |
| G3 | 2 项 | `event` 里塞 `__gate`/`enabled`/`allowlist` 无法开闸；`LOST_FOUND_ENABLED` 的 8 个非 true 取值一律按关闭 |
| G4 | 2 项 | 代码实际引用 8 个集合，与手册逐项一致；小程序端无任何集合名字面量 |
| G5 | 5 项 | 五个页面深链直达 → `gateBlocked=true`、`error` 为空、有返回入口、无写操作文案 |
| G6 | 1 项 | 主路径 8 步（A 发布 → B 检索 → B 认领 → A 要补充 → B 重进补交 → A 通过 → 单方确认仍 accepted → 双方确认三者一致） |
| G7 | 3 项 | C 读申请列表被拒且无数据；B 不能自审；同编号重复确认幂等 |
| G8 | 5 项 | `wx-server-sdk` 固定 4.0.2；锁文件 104 条；`overrides` 四函数同口径；部署产物含闸门读取；无原生 `.node` |

---

## 3. 证据分层：哪些是桩、哪些是真实环境

| 层次 | 本轮是否有证据 | 说明 |
| --- | --- | --- |
| 内存 db 桩（`tests/lost-found-db-stub.cjs`） | **有** | G1/G2/G3/G6/G7 全部跑在内存桩上；`_id` 重复会抛错，与真实云同语义 |
| vm 页面桩（`tests/lost-found-page-harness.cjs`） | **有** | G5 用真实编译产物 `dist/pages/**/index.js` + 真实 WXML 渲染文本 |
| 构建产物 | **有** | G8-D 直接读 `dist/cloudfunctions/lost-found/index.js`，确认闸门环境变量名存在 |
| 依赖与审计 | **有** | 锁文件、`npm ci`、`npm audit`、原生模块扫描，均在 `dist` 上做 |
| 微信开发者工具**模拟器** | **无** | 本机未安装开发者工具（常见三个路径均不存在），无 CLI、无模拟器 |
| 真实云函数 | **无** | 未部署；无隔离环境 ID；无 CLI 令牌 |
| 真实集合与安全规则 | **无** | 8 个集合未在云端创建；规则未配置 |
| 双账号真实身份 | **无** | A/B/C 三个测试 OpenID 未提供 |
| 真机 | **无** | 无设备，无微信版本记录 |

**一句话**：本轮把阶段二的桩证据升级成了**可重跑的门禁**，但没有一条升级成真实云或真机证据。

---

## 4. 未覆盖项（与 `BLOCKED` 的 10 项一一对应）

| ID | 未覆盖项 | 影响 | 前置 |
| --- | --- | --- | --- |
| R1 | 云函数部署与版本回读 | 不知道线上跑的是哪一版 | 环境 ID + CLI 令牌 |
| R2 | 8 集合安全规则 | **客户端直读直写是否真的被拒，目前只有代码侧证据** | 控制台权限 |
| R3 | 索引生效与读放大 | 样本过百时列表/候选会静默丢数据（见手册 4.2） | 控制台 |
| R4 | 客户端直读/直写拒绝 | 同上 R2 | 开发者工具/真机 |
| R5 | A/B 主路径真实身份 | 离线桩证明状态机，不证明真实 OpenID 链路 | A/B OpenID + 设备 |
| R6 | C 越权拒绝真实身份 | 离线证明的是名单归一化逻辑 | C OpenID |
| R7 | 并发确认 | 离线只有确定性交错，无真实时钟 | 两台真机 |
| R8 | 弱网/断网核对 | 离线只有故障注入 | 真机可切网络 |
| R9 | 样本清理残余为 0 | 无真实数据可清 | 云数据库 |
| R10 | 关闭开关后真实复测 | 离线证明判定逻辑，不等于线上生效 | 云端变量 + 真机 |

---

## 5. 与旧实现的差异

- **部署形态未变**：仍是「云函数 + 文档数据库」，仍只有一个 `lost-found` 函数、18 个 action。
  本阶段没有新增 action、没有新增页面、没有新增集合。
- **依赖形态变了**：从「无锁文件、靠远端安装」变成「函数级锁文件 + overrides + 随包上传」，
  与另外三个函数统一。这是本阶段唯一会影响线上运行时的改动。
- **验证形态变了**：从「读代码确认」变成「跑 `verify:lost-found-phase3`」，
  23 项可重跑，10 项显式 `BLOCKED`。

---

## 6. 本阶段文件清单与工作区状态

见 `docs/status.md` 顶部条目与提交说明。主工作区 `F:\VibeCoding\wx-match` 的赛事材料与未提交改动
**未触碰**（`git status` 与阶段开始时一致）。

---

## 7. 是否建议进入下一阶段

**建议：先把 R1–R10 中依赖负责人的资源补齐，再判定受控体验是否可交付。**
离线部分已无可再推的项：门禁 23 项、全量 1432 项、专项 37 项、规则评测四类指标全绿。

不建议在缺 A/B 双账号与真机的情况下宣称「受控体验已完成」——
计划第 3 阶段的进入条件原文是「A/B 两个独立微信账号完成主路径，C 复核越权拒绝；
验证入口关闭后直接访问仍受控」，这三条都需要真实身份。

---

## 8. 请 Codex 本轮重点复验的三处

1. **`scripts/verify-lost-found-phase3.cjs` 的 `BLOCKED` 是否诚实。**
   重点看 `realEnvironmentItems()`：10 项是否都**真的**需要外部资源，
   有没有哪一项其实本机能验却被写成 `BLOCKED`（例如 R4 的「客户端直读拒绝」——
   脚本里只断言了「小程序端无集合名字面量」`G4-B`，没有断言平台权限，这是有意的，
   请确认这个边界划得对，而不是拿代码侧证据冒充平台证据）。

2. **G6 主路径的判据是否够严。**
   第 7 步断言「A 单方确认后申请仍 `accepted`」，第 8 步断言三者（`claim.status` /
   `post.status` / `post.resolvedClaimId`）一致。请确认：
   这 8 步有没有漏掉计划要求的「B 从自己的丢失帖候选找到它」这一段——
   脚本里第 2 步只走了 `listPosts` 的拾获列表，**候选路径由 `eval:lost-found` 覆盖，不在 G6 内**，
   这个拆分是否可接受，还是应该在 G6 里补一条 `listMatches` 断言。

3. **`overrides` 加进 `cloudfunctions/lost-found/package.json` 的副作用。**
   另外三个函数都有这组 `overrides`，但 `lost-found` 是**新**加的。请确认：
   `lodash.set → npm:set-value@4.1.0` 这个别名替换对 `wx-server-sdk@4.0.2` 的运行时行为没有影响
   （锁文件里 `node_modules/lodash.set` 的 `name` 字段已是 `set-value`，
   `version` 4.1.0）；以及 104 条依赖是否与 `ai` 函数的锁文件同源可比。
