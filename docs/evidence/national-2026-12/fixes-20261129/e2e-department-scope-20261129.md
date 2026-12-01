# 部门限定检索的端到端探针（2026-11-29，主代理实跑）

## 这是什么

[fix-plan-20261129.md](../fix-plan-20261129.md) 第 4 条决定要求「部门检索按 departmentId 限定，语料无该部门时 fail('invalid_request')」。
这条决定跨三处改动：服务端 `cloudfunctions/ai/{rag,index}.ts` 的检索过滤、客户端 `miniprogram/services/ai.ts` 的事件组装、
页面 `miniprogram/pages/departments/{qa,index,detail/index}.ts` 的传参。

单元测试分别覆盖了三处，但**没有任何一个测试同时经过「页面组事件 → 云函数 → 检索 → citations」这条完整链路**。
本文件记录一次主代理实跑的端到端探针，用来证明这三处接线之后行为真的变了。

## 探针

环境：`tests/ai-harness.cjs` 的 `createHarness`（真实 `dist/cloudfunctions/ai` 产物 + 内存云开发桩 + HTTP 桩）。
问题固定为 `有没有总结大会之类的最新动态`——这句话在五个部门语料里都能命中，所以它能同时暴露「限定生效」和「限定失效」两种情况。
内容安全桩返回 `errCode 0`（通过），HTTP 桩返回固定的 `finish_reason: 'stop'` 回答，所以 `truncated` 应当为 false。

| 事件里的 departmentId | ok | stage | citations 条数 | citations 覆盖的部门 | HTTP 调用次数 |
| --- | --- | --- | --- | --- | --- |
| 不带该字段 | true | `` | 3 | young-volunteers / student-youth-league / student-union | 1 |
| `'student-union'` | true | `` | 1 | student-union | 1 |
| `'not-a-real-department'` | false（invalid_request） | `` | 0 | — | **0** |

原始输出：

```json
{"departmentId":null,"ok":true,"stage":"","truncated":false,"httpCalls":1,"citationDepts":["young-volunteers","student-youth-league","student-union"],"n":3,"timings":["preflightMs","safetyNetworkMs","accountingMs","inputSafetyMs","modelNetworkMs","modelMs","outputSafetyMs"]}
{"departmentId":"student-union","ok":true,"stage":"","truncated":false,"httpCalls":1,"citationDepts":["student-union"],"n":1,"timings":["preflightMs","safetyNetworkMs","accountingMs","inputSafetyMs","modelNetworkMs","modelMs","outputSafetyMs"]}
{"departmentId":"not-a-real-department","ok":false,"stage":"","truncated":false,"httpCalls":0,"citationDepts":[],"n":0,"timings":["preflightMs"]}
```

## 这组数字说明什么

1. **限定真的生效**：同一句话从不带字段的 3 个部门混排收敛到指定的 1 个部门。旧实现下三行 citations 一样（单例索引 + 只 flatten 的 `documentsOf`）。
2. **未知部门 fail-closed，且拒绝发生在模型调用之前**：`httpCalls: 0`、`timings` 只有 `preflightMs`。这不是「先花钱再报错」。
3. **不带字段仍是旧口径**：老调用方（未升级的页面、脚本）不会因为这次改动变成只能查一个部门。

## 这不是什么

- 不是首评结果：没有真实模型参与，HTTP 桩返回固定字符串。真实 AI 指标仍待凭证，见 [blocked-20261129.md](../blocked-20261129.md)。
- 不是产品路径验证：探针直接构造事件，没经过 `Page()` 的 `sendQuestion`。页面那一层的传参由
  `tests/ai-department-wiring.test.cjs` 覆盖（用 `vm.runInNewContext` 装载真实页面的 `dist` 产物，断言云调用的 `data.departmentId`）。
- `invalid_request` 的 `stage` 是空串，这是有意的：stage 只标技术阶段（配额/内容安全/模型/出处/预算…），
  「这个问题不该问」属于用户输入语义，没有对应阶段，硬塞一个会把排查方向指错。
