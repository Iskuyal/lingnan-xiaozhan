# 岭南小栈 RC1 复审与交付演练 · 2026-12-18

最新候选源码及三档全页验证见[收尾记录](closeout/README.md)。

## 后续增量

[历史 14 题复核](department-agent-review.md) · [脱敏正文](department-display-extract.json) · [守卫离线重放](department-guard-replay.md) · [第二轮评测](round2-runbook.md) · [演练包重建](rebuild.md)

## 首次复审存档

唯一候选源码为 [8fbb9a71d60af76ad85f949a5bb8f27a822ab3e6](https://github.com/Iskuyal/lingnan-xiaozhan/commit/8fbb9a71d60af76ad85f949a5bb8f27a822ab3e6)。[GitHub CI](https://github.com/Iskuyal/lingnan-xiaozhan/actions/runs/50229455189) 已通过。完整校验见 [validation.json](validation.json)。该版本位于集成分支，尚未合入 main。

## Standards

初审基线 5b303bf 到 db808b2。1 项标准偏差为队友操作高度不足，2 项判断为计划合并会抹掉新打卡、备份与业务容量定义重复。最严重的是旧备份覆盖打卡。修正操作区至至少 44px，计划模块合并双方打卡，容量复用业务常量。独立复审这 3 项通过。旧数据没有取消时间，合并不能区分取消与未打卡，同计划按已完成记录并集处理。

## Spec

初审 4 项退修。随手记读写异常可能清掉其他课的记录，非法目标可能覆盖有效记录，部分作息可能误报下课，课表加载失败可能分享错误邀请。最严重的是本机数据丢失。首次复审仍发现作息读取失败落回第 1 周，补回归并处理首载、刷新与重试后，独立复审原 4 项通过。修复前测试已复现，修复后 1791 项通过，无失败、无跳过。复审范围不等于负责人验收。

## 验证范围

- 固定响应驱动原生课表页，验证取消、确认与不可用降级。12 页原生渲染树与 WXSS 在 Chrome 以 320 / 390 像素复排通过。未执行真机和真实模型复评。
- 12 月 18 日云端用量只读回查、预算登记与严格预检通过。[第二轮用量说明](../national-2026-12-round2-20261130/README.md) 保留原失败记录。执行前仍需复核额度与部署状态。
- 本地目录 `submission-output/national-rc1-20261218/` 保存 01–08 演练包、PDF 源稿生成脚本、源代码分包、渲染检查图及日志。根目录只含八项，七项摘要、CRC 与源码清单核验通过。409 项源码清单包括生成的说明文件。子包在独立目录重新安装、类型检查和构建通过。完整测试只在完整仓库执行。
- 03 原样沿用 11 月 17 日确认的视频，未进行内容审查。需用真机实录替换后更新 07 和外包散列。未发布体验版、上传网盘或提交赛事。

## 原生模拟器截图

[首页](home.png) · [空档](timetable-tools.png) · [课表导入](timetable-import.png) · [学习](study.png) · [校园](campus.png) · [用量](campus-ai-trust.png) · [失物起草](lost-found-publish.png) · [升学](advancement.png) · [答辩](defense.png) · [校历](calendar.png)
