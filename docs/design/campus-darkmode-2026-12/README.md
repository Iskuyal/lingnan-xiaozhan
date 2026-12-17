# 设计说明：深色模式适配、本机数据备份与广清双校区/考试周体验

状态：**已于 2026-12-17 经负责人确认定稿，并按全部四项推荐方案完成 Phase 2 纯客户端 TDD 实现**。
分支：`feat/campus-darkmode-backup`（基于 `origin/main@5b303bf`）。

> 说明：按并行文件归属约定，本轮不直接修改 `docs/design/README.md` 与 `docs/status.md`，待合入 `main` 时由负责人统一登记。

## 一、评审画面清单（01–03）

| 编号 | 画面 | 覆盖范围 | 渲染产物 |
| --- | --- | --- | --- |
| 01 | [深色模式核心组件对比](01-深色模式核心组件对比.html) | 浅色基线、深色暗面磨砂、深色 + 省电流畅模式 `.u2-lite` 与 AA 对比度色板 | [PNG](png/01-深色模式核心组件对比.png) |
| 02 | [校园页双校区黄页与备份抽屉](02-校园页双校区黄页与备份抽屉.html) | `pages/campus/index` 双校区切换、公开服务黄页、偏好开关与备份恢复底抽屉 | [PNG](png/02-校园页双校区黄页与备份抽屉.png) |
| 03 | [考试周考场速记卡与考证清单](03-考试周考场速记卡与考证清单.html) | `pages/goals/index` 考场速记卡置顶/排序与 `pages/calendar/index` 高频考证关注清单 | [PNG](png/03-考试周考场速记卡与考证清单.png) |

## 二、深色模式 WCAG 2.1 AA 对比度核算

| 令牌 | 浅色值 | 深色值 | 对比背景 | 实测对比度 | 判定 |
| --- | --- | --- | --- | --- | --- |
| `--text` | `#1d1d1f` | `#f5f5f7` | `--surface` `#16161a` / `--canvas` `#0b0b0e` | 16.57:1 / 18.05:1 | 通过 |
| `--text-2` | `#6e6e73` | `#a1a1aa` | `--surface` / `--canvas` / `--surface-alt` | 7.04:1 / 7.67:1 / 6.40:1 | 通过 |
| `--text-3` | `#6e6e73` | `#9898a2` | `--surface` / `--canvas` | 6.31:1 / 6.88:1 | 通过 |
| `--brand` | `#c41c23` | `#ff6b70` | `--surface` / `--brand-soft` `#331518` | 6.52:1 / 6.02:1 | 通过 |
| 主钮白字 | `#ffffff` | `#ffffff` | 深红主钮 `#d6262d` | 5.03:1 | 通过 |
| `--ai` | `#7a5600` | `#f0b840` | `--surface` / `--ai-soft` `#2c2310` | 10.00:1 / 8.59:1 | 通过 |
| `--success` | `#146b5e` | `#38c7ad` | `--surface` / `--success-soft` `#102924` | 8.54:1 / 7.28:1 | 通过 |
| `--warn` | `#8c4600` | `#f59e42` | `--surface` / `--warn-soft` `#2e1d0c` | 8.47:1 / 7.59:1 | 通过 |
| `--icon-muted` | `#86868b` | `#8e8e98` | `--surface` / `--canvas` | 5.56:1 / 6.06:1 | 通过 |

## 三、源码盘点：真实本机 Storage Key 清单

经全量扫描 `miniprogram/**/*.ts`，仓库现有 7 个本机存储键，本轮新增 3 个：

- **纳入备份白名单（既有 4 项）**：`goal-days/v1`（目标日）、`study-plan/v1`（学习计划）、`study-focus/v1`（专注记录）、`defense-history/v1`（答辩复盘历史）。
- **纳入备份白名单（本轮新增 3 项）**：`exam-cards/v1`（考试周考场速记卡）、`campus-pref/v1`（所选校区偏好）、`ui-lite-mode/v1`（省电流畅模式偏好）。
- **明确排除（3 项，不迁移）**：`lingnan/ui-timetable-intent/v1`（5 分钟一次性跨 tab 导航纸条）、`timetable-demo-mode/v1`（临时示例课表开关）、`departments-qa-dismissed`（一次性提示条关闭标记）。云端课表不在本机存储内，不触碰。

## 四、广清双校区公开来源核查（2026-12-17 实测官网 HTTP 200）

- `https://lnc.edu.cn/xyjj/lxwm` 与 `https://lnc.edu.cn/`：
  - 广州校区办公室：地址「广州天河东圃大观中路492号（邮编 510663）」，电话 `020-22305733`。
  - 清远校区办公室：地址「清远市清城区东城街道大学东路8号（邮编 511510）」，电话 `0763-3918528`。
  - 招生热线电话：广州 `020-22305555`（联系我们页与首页）、清远 `0763-3918555`（首页页脚）。
  - 纪委办公电话：`0763-3918909`，邮箱 `lnjw@lnedugroup.com`（首页页脚）。
- 官网公开职能入口（均实测 HTTP 200，页面未刊载固定电话与开放时间，均标注「待核实 / 以学校最新通知为准」）：岭南图书馆 `https://lib.lnc.edu.cn/`、教务处 `https://lnc.edu.cn/jwc`、学生工作部 `https://lnc.edu.cn/xsc`、保卫工作部 `https://lnc.edu.cn/bw`、统一门户 `https://portals.lnc.edu.cn/`。
- 未核实留空项：校车班次、医务室、食堂与宿管值班时间暂未在官网公开页查到，不录入虚构条目，在黄页底部诚实提示。

## 五、已确认拍板结论（2026-12-17 负责人确认）

1. **`app.json` 与 `theme.json` 占位符冲突**：既有门禁 `tests/apple-craft-ui.test.cjs:80-81` 锁定 `app.json` 窗口色为 `#f5f5f7`，`tests/ui-v2-a-tabbar.test.cjs:54-55` 锁定底栏色为 `#6b5d57` / `#c41c23`（两个测试文件均不在本轮可改清单内）。推荐方案：按任务约定仅在 `app.json` 末尾追加 `"darkmode": true` 与 `"themeLocation": "theme.json"`，完整提供 `miniprogram/theme.json` 的 `light/dark` 键值；将 `app.json` 内字面色替换为 `@变量` 并放宽上述两处测试留到集成阶段由负责人统一切换（待确认）。
2. **深色令牌落位规避正则覆盖**：`tests/wxss.test.cjs:109-113` 与 `tests/apple-craft-ui.test.cjs:42-49` 均全量正则扫描 `miniprogram/app.wxss` 的 `--token: value;` 且后写覆盖前写。推荐方案：保持 `app.wxss` 仅存浅色令牌，将 `@media (prefers-color-scheme: dark)` 与 `.u2-lite` 覆写写在全局 `@import` 的 `miniprogram/styles/ui.wxss` 中（搭配 `!important` 确保覆盖 `app.wxss` 的 `page` 声明），同时在 `app.wxss` 仅补齐新增玻璃类的透明度降级选择器。
3. **省电流畅模式 `.u2-lite` 跨页绑定范围**：受文件归属限制，本轮在 `pages/campus/**`、`pages/goals/**`、`pages/calendar/**` 根容器绑定 `.u2-lite`；`pages/home`、`pages/timetable`、`pages/study` 的一行 class 绑定留待合入时由负责人补齐。
4. **备份是否包含偏好键**：推荐在 `backup.ts` 白名单中同时纳入 5 项业务数据（含 `exam-cards/v1`）与 2 项偏好（`campus-pref/v1`、`ui-lite-mode/v1`），预览区分别展示计数。

## 六、渲染与溢出校验命令

```bash
node scripts/render-mockups.mjs docs/design/campus-darkmode-2026-12 --width 320 --check-overflow
node scripts/render-mockups.mjs docs/design/campus-darkmode-2026-12 --width 390 --check-overflow
```
