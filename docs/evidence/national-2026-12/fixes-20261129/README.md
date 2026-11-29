# 阶段2 定向修复的红态留档（2026-11-29）

来源契约：[fix-plan-20261129.md](../fix-plan-20261129.md) 第 42 行要求「每类缺陷先有失败的复现测试，保留红态输出到本目录 `fixes-20261129/red-*.txt`，再改代码到绿」。

## 这些文件是什么

四份 `red-*.txt` 记录的是**改动之前**测试的真实失败断言，逐条写明 actual / expected。
它们是「先红后绿」里的那个红，不是任何 AI 质量证据，也不是首评结果——
真实模型调用本轮仍未执行，原因见 [blocked-20261129.md](../blocked-20261129.md)。

## 证据强度必须分清

| 文件 | 红态由谁实跑 | 主代理是否独立复跑 |
| --- | --- | --- |
| red-truncation.txt | 服务端修复子代理（改动前单跑） | 否——记录时源码已改绿，主代理只核验了绿的终态 |
| red-failure-stage.txt | 服务端修复子代理两批（首轮 5 条 / 审查后 5 条） | 否，同上 |
| red-department-scope.txt | 服务端修复子代理 | 否，同上 |
| red-default-scope.txt | 测试期望更新子代理 | 否，同上 |
| red-client.txt | 客户端实现子代理 | 否，同上 |

主代理独立复跑的是**终态**：`npx tsc --noEmit`（根 + cloudfunctions）exit 0、`npm test` 1085/1085 pass / 0 fail、
`npm run docs:check` 253 篇 / 1675 引用 / 0 错误、`npm run check:national:static` 六项计数与 `静态预检通过。`
见 [status.md 本轮记录](../../../status.md)。

如实说明这一点，是因为「红态由并行子代理在同一窗口内实跑、主代理未回滚源码复现」——
如果你要的是可独立复核的红态，需要回滚到改动前提交重跑一次；本轮没有这样做，也不声称做过。

## 为什么不再回滚复现

改动前的源码已经不在工作区：四个契约字段（`truncated` / `stage` / `assumedYear` / `assumedRegion`）
与部门限定是**跨 12 个文件**的同一批改动，回滚复现会与当前并行工作冲突。
下一次触发若要更强的红态证据，正确做法是从 `origin/main` 新建一次性 worktree、只回滚源码不动测试，在那里复跑。

## 端到端探针（不是红态，但与红态同目录）

[red-department-scope.txt](red-department-scope.txt) 只能证明检索函数在单元层的旧行为，
证明不了「页面 → 云函数 → 检索 → citations」这条链路接线之后真的变了。
主代理另跑了一次端到端探针：同一句能命中五个部门语料的问题，不带 `departmentId` 返回 3 个部门混排、
带 `'student-union'` 收敛到 1 个部门、带不存在的部门 id 则在 **HTTP 调用 0 次**时以 `invalid_request` 拒绝。
原始输出与边界说明见 [e2e-department-scope-20261129.md](e2e-department-scope-20261129.md)。

该探针用的是 HTTP 桩与内容安全桩，**不是真实模型调用**，不能计入首评指标。

