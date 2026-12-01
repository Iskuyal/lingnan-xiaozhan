# 失物招领真云 R4 权限核对与 01–04 屏 AI 界面走查记录（2026-12-01）

执行脚本：`scripts/verify-lost-found-cloud-closeout.cjs`
运行环境：微信开发者工具模拟器（iPhone 12/13 Pro，SDK 3.17.2，真云环境 `cloudbase-d2gjtbbwu3575cd7b`，`realDevice: false`）
原始产物：`artifacts/verify/lost-found-closeout-20261201.json` 与 `artifacts/verify/lost-found-closeout-20261201/`（已 gitignore）

## 结论速览

| 核对项 | 证明边界 | 结果 | 判定 |
| --- | --- | --- | --- |
| R4 八个 `lost_found_*` 集合客户端直读/直写 | **真实云数据库**（无 mock） | 8/8 读拒绝（`-502003`）、8/8 写拒绝（`-502003`），缺集合 0、越权洞 0 | ✅ 通过 |
| `lost-found` 云函数受控门禁与列表/发布实时态 | **真实云函数**（无 mock） | 当前测试账号已开放（列表页与发布页均 `gateBlocked=false`、`error=""`） | ✅ 通过 |
| 04 屏 校园 AI 可信与成本看板 | **真实 `ai` 云函数 `transparency` 只读接口**（0 模型费用） | `2026-12`、`¥0.03 / ¥50.00`、`120` 次调用、`Fail-Closed`，无个人数据 | ✅ 通过 |
| 01–03 屏 AI 界面（拍照起草/课表回溯、AI 匹配/降级、可信证据条） | 原生模拟器页面 + 受控夹具渲染（明确区分于真机） | 原生模拟器截图全出，结构与双态文案完整 | ✅ 模拟器视觉通过 |
| 01–04 屏 320px 窄屏横向溢出校验 | 实际渲染树 WXML + WXSS 经 Chrome 320px 渲染校验 | `render-mockups.mjs --width 320 --check-overflow` 退出码 0，4/4 零横向溢出 | ✅ 通过 |

---

## 1. R4 真实云 8 个集合客户端拒访实测

在小程序端直接调用 `wx.cloud.database().collection(name)` 逐一执行 `.limit(1).get()` 与 `.add(...)`（不经云函数管理端）：

| # | 集合名 | 客户端直读 | 客户端直写 | 判定 |
| --- | --- | --- | --- | --- |
| 1 | `lost_found_posts` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ✅ 拒绝 |
| 2 | `lost_found_post_private` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ✅ 拒绝 |
| 3 | `lost_found_claims` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ✅ 拒绝 |
| 4 | `lost_found_claim_slots` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ✅ 拒绝 |
| 5 | `lost_found_matches` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ✅ 拒绝 |
| 6 | `lost_found_audit_events` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ✅ 拒绝 |
| 7 | `lost_found_write_intents` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ✅ 拒绝 |
| 8 | `lost_found_write_receipts` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ❌ `-502003 DATABASE_PERMISSION_DENIED` | ✅ 拒绝 |

结果：全部 8 个集合均已存在且严格拒绝客户端直读直写，符合阶段三手册 [R4 集合安全规则](../lost-found-controlled-experience-phase3/README.md) 要求。

---

## 2. `lost-found` 云函数与 04 屏实时态

1. **受控入口实测**：小程序端直调 `lost-found` 云函数未返回 `forbidden`（裸 `{ action: 'listPosts' }` 因缺分页参数按预期返回 `invalid_request`「分页参数非法」）；直接打开 `/pages/lost-found/index` 与 `/pages/lost-found/publish/index` 均正常加载（`gateBlocked=false`、`error=""`），未记录任何真实 OpenID。
2. **04 屏实时看板（`/pages/campus/ai-trust/index`）**：真实读取 `ai` 云函数 `transparency` 只读动作，上屏 `2026-12`、`¥0.03 / ¥50.00`、`120 次`、`Fail-Closed`，0 模型费用，无个人数据或密钥泄露。

---

## 3. 01–04 屏 AI 界面走查与 320px 窄屏溢出校验

在原生模拟器中捕获 04 屏实时态及 01–03 屏受控夹具态的实际 WXML 渲染树与当前 WXSS，并运行 `node scripts/render-mockups.mjs artifacts/verify/lost-found-closeout-20261201/narrow-320 --width 320 --height 568 --scale 1 --check-overflow`：

- `01-lost-found-publish-ai.html` → `320×2334 @1x`（0 溢出）：AI 拍照脱敏起草卡、敏感提醒、私密核验特征建议与本机课表轨迹胶囊完整展示；
- `02-lost-found-detail-ai.html` → `320×1462 @1x`（0 溢出）：AI 优选匹配卡与规则召回降级双态及「AI 只排序与解释，不裁定归属」声明完整展示；
- `03-department-trust-bar.html` → `320×2535 @1x`（0 溢出）：已核验展开态与未检测琥珀提醒态双态完整展示；
- `04-ai-trust.html` → `320×1589 @1x`（0 溢出）：真实云端聚合看板完整展示。

---

## 4. 仍保留的诚实边界

- 本次全部端上页面检查均在微信开发者工具模拟器完成（`realDevice: false`），不冒充真机；
- 01–03 屏截图为原生模拟器页面注入受控夹具态（04 屏为真实云端只读接口），未在云端写入测试帖子或消耗额外 AI 额度；
- 多微信号双账号真机并发交接与三角色（A/B/C）真机受控体验仍为受限未验。
