#!/usr/bin/env node
/**
 * 阶段二关键复验:一条命令跑完，可从任意干净检出复跑。
 *
 * 为什么要一个聚合脚本：阶段二要 Codex 独立复验的东西横跨数据层、页面编排、
 * 评测口径和文档链接；分开记命令，复验的人容易漏掉其中一项，而漏掉的那项
 * 恰好是隐私或并发。这里把每项都跑一遍并逐项打印结论，任何一项失败即非零退出。
 *
 * 用法：
 *   node scripts/verify-lost-found-phase2.cjs          # 全量（会先构建）
 *   node scripts/verify-lost-found-phase2.cjs --fast    # 跳过 typecheck/build，只跑用例
 *
 * 覆盖：
 *  1. typecheck / build（--fast 时跳过）
 *  2. 生产准入与直达页面：tests/lost-found-phase2-gate.test.cjs
 *  3. 受控拒绝态渲染与旧响应：tests/lost-found-phase2-gate-render.test.cjs
 *  4. 受控入口与发布：tests/lost-found-phase2-access.test.cjs
 *  5. 认领与交接：tests/lost-found-phase2-claim.test.cjs
 *  6. 交接与终态一致性：tests/lost-found-phase2-consistency.test.cjs
 *  7. 一帖一条结案申请：tests/lost-found-phase2-unique-close.test.cjs
 *  8. 最后一方确认 vs 取消竞争同一终态：tests/lost-found-phase2-final-settlement.test.cjs
 *  9. 写入占位与回执：tests/lost-found-phase2-write-receipt.test.cjs
 * 10. 同编号交错与回执恢复：tests/lost-found-phase2-write-interleave.test.cjs
 * 11. 写入操作编号：tests/lost-found-phase2-write-token.test.cjs
 * 12. 页面行为：tests/lost-found-phase2-pages.test.cjs
 * 13. 页面事件与筛选：tests/lost-found-phase2-events.test.cjs
 * 14. 审核/交接/卡片确认接入同一核对流程：tests/lost-found-phase2-settlement-pages.test.cjs
 * 15. 写入与核对的四类持久化缺口：tests/lost-found-phase2-write-durability.test.cjs
 * 16. 交接仲裁（先校验后对账）：tests/lost-found-phase2-handover-arbitration.test.cjs
 * 17. 页面恢复（核对入口 / 发送时快照 / 锁释放）：tests/lost-found-phase2-page-recovery.test.cjs
 * 18. 阶段二收口 · 操作记录按操作者绑定：tests/lost-found-phase2-write-record.test.cjs
 * 19. 阶段二收口 · 取消与最终确认的仲裁：tests/lost-found-phase2-cancel-arbitration.test.cjs
 * 20. 阶段二收口 · 页面保留原操作并可核对：tests/lost-found-phase2-page-unknown.test.cjs
 * 21. 阶段二收口（三轮）· 写入回查的四元组绑定与取消边界：tests/lost-found-phase2-binding-closeout.test.cjs
 * 22. 阶段二收口（三轮）· 赢家响应丢失后带编号重试的收尾：tests/lost-found-phase2-replay-closeout.test.cjs
 * 23. 阶段二收口（三轮）· 真实未知态响应驱动页面恢复：tests/lost-found-phase2-unknown-response.test.cjs
 * 24. 阶段二收口（四轮）· 重放不得对未结案一律返回成功：tests/lost-found-phase2-replay-conflict.test.cjs
 * 25. 阶段二收口（四轮）· 审核取消的写入记账闭环：tests/lost-found-phase2-review-cancel-ledger.test.cjs
 * 26. 阶段二收口（四轮）· 取消仲裁的三态读帖：tests/lost-found-phase2-post-read-strict.test.cjs
 * 27. 阶段二收口（四轮）· 核对的记账短路与末尾复读：tests/lost-found-phase2-check-ledger-shortcut.test.cjs
 * 28. 阶段二收口（五轮）· 重放回执时序、对账后三态重读与入口错误降级：tests/lost-found-phase2-closeout-round5.test.cjs
 * 29. 阶段二收口（六轮）· 半结案态下「已落库」与「已收尾」可区分：tests/lost-found-phase2-half-close-check.test.cjs
 * 30. 阶段二收口（六轮）· 交接药丸四态与时间轴一致：tests/lost-found-phase2-handover-pill-states.test.cjs
 * 31. 阶段二收口（七轮）· 半结案跨重进恢复、核对六态与取消对账后的返回：tests/lost-found-phase2-recovery-binding.test.cjs
 * 32. 阶段二收口（八轮·最终）· 真实入口的半结案恢复、重放落败收敛与取消对账的返回：tests/lost-found-phase2-final-closeout.test.cjs
 * 33. 既有失物招领回归：entry / flow / validate-state-security
 * 34. 规则评测与口径回归：eval:lost-found recall + tests/lost-found-eval.test.cjs
 * 35. 文档链接：docs:check
 */
'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const FAST = process.argv.includes('--fast');

const steps = [
  ...(FAST ? [] : [
    { name: 'typecheck', command: ['npm', 'run', 'typecheck'] },
    { name: 'build', command: ['npm', 'run', 'build'] },
  ]),
  { name: '生产准入与直达页面（11 项）', command: ['node', '--test', 'tests/lost-found-phase2-gate.test.cjs'] },
  { name: '受控拒绝态渲染与旧响应（14 项）', command: ['node', '--test', 'tests/lost-found-phase2-gate-render.test.cjs'] },
  { name: '受控入口与发布（20 项）', command: ['node', '--test', 'tests/lost-found-phase2-access.test.cjs'] },
  { name: '认领与交接（18 项）', command: ['node', '--test', 'tests/lost-found-phase2-claim.test.cjs'] },
  { name: '交接与终态一致性（20 项）', command: ['node', '--test', 'tests/lost-found-phase2-consistency.test.cjs'] },
  { name: '一帖一条结案申请（16 项）', command: ['node', '--test', 'tests/lost-found-phase2-unique-close.test.cjs'] },
  { name: '最后一方确认与取消竞争（11 项）', command: ['node', '--test', 'tests/lost-found-phase2-final-settlement.test.cjs'] },
  { name: '写入占位与回执（19 项）', command: ['node', '--test', 'tests/lost-found-phase2-write-receipt.test.cjs'] },
  { name: '同编号交错与回执恢复（20 项）', command: ['node', '--test', 'tests/lost-found-phase2-write-interleave.test.cjs'] },
  { name: '写入操作编号（15 项）', command: ['node', '--test', 'tests/lost-found-phase2-write-token.test.cjs'] },
  { name: '页面行为（23 项）', command: ['node', '--test', 'tests/lost-found-phase2-pages.test.cjs'] },
  { name: '页面事件、筛选与 v2 界面', command: ['node', '--test', 'tests/lost-found-phase2-events.test.cjs', 'tests/lost-found-phase2-ui-v2.test.cjs'] },
  { name: '三处确认接入同一核对流程（17 项）', command: ['node', '--test', 'tests/lost-found-phase2-settlement-pages.test.cjs'] },
  { name: '写入与核对的持久化缺口（11 项）', command: ['node', '--test', 'tests/lost-found-phase2-write-durability.test.cjs'] },
  { name: '交接仲裁：先校验后对账（13 项）', command: ['node', '--test', 'tests/lost-found-phase2-handover-arbitration.test.cjs'] },
  { name: '页面恢复：核对入口与锁（16 项）', command: ['node', '--test', 'tests/lost-found-phase2-page-recovery.test.cjs'] },
  { name: '阶段二收口 · 操作记录按操作者绑定（6 项）', command: ['node', '--test', 'tests/lost-found-phase2-write-record.test.cjs'] },
  { name: '阶段二收口 · 取消与最终确认仲裁（6 项）', command: ['node', '--test', 'tests/lost-found-phase2-cancel-arbitration.test.cjs'] },
  { name: '阶段二收口 · 页面保留原操作并可核对（8 项）', command: ['node', '--test', 'tests/lost-found-phase2-page-unknown.test.cjs'] },
  { name: '阶段二收口（三轮）· 写入回查的四元组绑定与取消边界（16 项）', command: ['node', '--test', 'tests/lost-found-phase2-binding-closeout.test.cjs'] },
  { name: '阶段二收口（三轮）· 赢家响应丢失后带编号重试的收尾（5 项）', command: ['node', '--test', 'tests/lost-found-phase2-replay-closeout.test.cjs'] },
  { name: '阶段二收口（三轮）· 真实未知态响应驱动页面恢复（7 项）', command: ['node', '--test', 'tests/lost-found-phase2-unknown-response.test.cjs'] },
  { name: '阶段二收口（四轮）· 重放不得对未结案一律返回成功（4 项）', command: ['node', '--test', 'tests/lost-found-phase2-replay-conflict.test.cjs'] },
  { name: '阶段二收口（四轮）· 审核取消的写入记账闭环（6 项）', command: ['node', '--test', 'tests/lost-found-phase2-review-cancel-ledger.test.cjs'] },
  { name: '阶段二收口（四轮）· 取消仲裁的三态读帖（4 项）', command: ['node', '--test', 'tests/lost-found-phase2-post-read-strict.test.cjs'] },
  { name: '阶段二收口（四轮）· 核对的记账短路与末尾复读（4 项）', command: ['node', '--test', 'tests/lost-found-phase2-check-ledger-shortcut.test.cjs'] },
  { name: '阶段二收口（五轮）· 重放回执时序与对账后三态重读（17 项）', command: ['node', '--test', 'tests/lost-found-phase2-closeout-round5.test.cjs'] },
  { name: '阶段二收口（六轮）· 半结案态区分「已落库」与「已收尾」（9 项）', command: ['node', '--test', 'tests/lost-found-phase2-half-close-check.test.cjs'] },
  { name: '阶段二收口（六轮）· 交接药丸四态与时间轴一致（6 项）', command: ['node', '--test', 'tests/lost-found-phase2-handover-pill-states.test.cjs'] },
  { name: '阶段二收口（七轮）· 半结案跨重进恢复、核对六态与取消对账后的返回（17 项）', command: ['node', '--test', 'tests/lost-found-phase2-recovery-binding.test.cjs'] },
  { name: '阶段二收口（九轮·最终）· 真实入口的半结案恢复、重放落败收敛与取消对账的返回（18 项）', command: ['node', '--test', 'tests/lost-found-phase2-final-closeout.test.cjs'] },
  {
    name: '既有失物招领回归（33 项）',
    command: ['node', '--test',
      'tests/lost-found-entry.test.cjs',
      'tests/lost-found-flow.test.cjs',
      'tests/lost-found-validate-state-security.test.cjs'],
  },
  { name: '规则评测 recall', command: ['node', 'scripts/eval-lost-found.cjs', 'recall'] },
  { name: '评测口径回归（4 项）', command: ['node', '--test', 'tests/lost-found-eval.test.cjs'] },
  { name: '文档检查', command: ['node', 'scripts/check-docs.mjs'] },
];

function run(argv) {
  const [bin, ...args] = argv;
  // Windows 上 npm 是 .cmd,必须经过 shell;其余直接用 node。
  const useShell = bin === 'npm';
  return spawnSync(useShell ? 'npm.cmd' : bin, args, {
    cwd: ROOT,
    shell: useShell,
    encoding: 'utf8',
    timeout: 900000,
    env: { ...process.env, npm_config_color: 'never' },
  });
}

function summarize(output) {
  const tests = /ℹ tests (\d+)/.exec(output);
  const pass = /ℹ pass (\d+)/.exec(output);
  const fail = /ℹ fail (\d+)/.exec(output);
  if (tests === null) return '';
  return `tests=${tests[1]} pass=${pass === null ? '?' : pass[1]} fail=${fail === null ? '?' : fail[1]}`;
}

let failed = 0;
console.log(`失物招领阶段二关键复验（${FAST ? 'fast' : 'full'}）\n`);

for (const step of steps) {
  const result = run(step.command);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  const ok = result.status === 0;
  if (!ok) failed += 1;
  const extra = summarize(output);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step.name}${extra === '' ? '' : `  ${extra}`}`);
  if (!ok) {
    // 只打最后 40 行:足够定位,又不至于把整篇输出灌进终端。
    const lines = output.trimEnd().split('\n');
    console.log(lines.slice(-40).map((line) => `    ${line}`).join('\n'));
  }
}

console.log('');
if (failed === 0) {
  console.log(`全部通过：${steps.length} 项。`);
  process.exit(0);
}
console.log(`${failed} 项失败，共 ${steps.length} 项。`);
process.exit(1);
