# 国赛全量规划与数据自主增强设计图（2026-12-24 · 定稿）

- **状态**：定稿（2026-12-24 负责人确认放入国赛版本全量制作）
- **定位**：纯客户端零云函数改动、零付费 AI 调用的 8 项高价值能力集成，严守 Liquid Glass 双层秩序、深色模式 AA 对比度、`.u2-lite` 流畅降级、`prefers-reduced-transparency` 实体回退、`>= 12px` 字号与 `400/600/700` 三档字重。

## 画面清单（390px 静态源图，已校验 320px / 390px 零横向溢出）

| 编号 | 画面 | 对应页面与核心功能 | 渲染产物 |
| --- | --- | --- | --- |
| 01 | [01-学习效率看板与习惯打卡.html](01-学习效率看板与习惯打卡.html) | `pages/study/dashboard`：日报/周报/月报效率看板、月度热力图、连续天数、环比、本机规则复盘引擎与自定义习惯打卡/补签 | [PNG](png/01-学习效率看板与习惯打卡.png) |
| 02 | [02-跨课程作业总览与四象限.html](02-跨课程作业总览与四象限.html) | `pages/study/tasks`：跨课程随手记作业、目标日与考场卡统一截止清单、四象限紧急重要分拣与快速新增 | [PNG](png/02-跨课程作业总览与四象限.png) |
| 03 | [03-轻量课堂笔记与首页全文检索.html](03-轻量课堂笔记与首页全文检索.html) | `pages/study/notes`（课程笔记、置顶/分类/搜索、一键转课程作业待办）与 `pages/home` 首页零云调用本机全文检索 | [PNG](png/03-轻量课堂笔记与首页全文检索.png) |
| 04 | [04-回收站可读导出与AI隐私控制.html](04-回收站可读导出与AI隐私控制.html) | `pages/campus/data-hub`（30 天软删除回收站 + Markdown/纯文本可读学习导出）、`pages/campus` 可选口令加密备份与 `pages/campus/ai-trust` 本机 AI 隐私总开关与上下文范围开关 | [PNG](png/04-回收站可读导出与AI隐私控制.png) |

## 数据与安全边界

1. **新增 6 个本机存储键**：`course-class-notes/v1`（课堂笔记）、`study-habits/v1`（习惯打卡与补签）、`todo-quadrants/v1`（四象限映射）、`ai-privacy-prefs/v1`（AI 隐私总开关与上下文开关）、`local-recycle-bin/v1`（30 天软删除回收站，不参与跨机迁移备份）、`timetable-search-cache/v1`（只读课程全文检索缓存，不参与迁移备份）。
2. **向后兼容冻结契约**：`goal-days/v1`、`study-plan/v1`（ADR-0005）、`exam-cards/v1`、`ln_timetable_course_notes_v1` 既有结构零破坏；明文 v1 JSON 备份完全向后兼容，新增口令加密封套采用 PBKDF2-HMAC-SHA256 + SHA-256 CTR + HMAC-SHA256 认证加密。
3. **零云函数漂移**：`cloudfunctions/**` 零变更，所有 AI 隐私拦截均在客户端发起云调用前完成，关闭总开关后严格保持 0 次云调用。
