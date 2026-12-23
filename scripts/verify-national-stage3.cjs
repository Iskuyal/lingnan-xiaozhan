/**
 * 国赛阶段 3 原生模拟器闭环与 320/390 布局回归脚本（0 次付费 AI 调用）。
 *
 * Part A：课表助手 UI 确认写入 / 取消不变 / 不可用降级闭环（在真实 `/pages/timetable/index`
 * 页面内用受控云函数桩与 `wx.showModal` 桩驱动，结束后恢复原函数）。
 * Part B：12 个核心页面从原生渲染树提取 WXML + 当前 WXSS，分别按 320px 与 390px
 * 跑 `scripts/render-mockups.mjs --check-overflow`，检验零横向溢出。
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { connectMini } = require('./lib/mini-connect.cjs');
const { harness } = require('../tests/lib/timetable-harness.cjs');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.resolve(process.argv[2] || 'artifacts/verify/stage3-layout-20261202');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function resolveCss(file, seen = new Set()) {
  const abs = path.resolve(file);
  if (seen.has(abs) || !fs.existsSync(abs)) return '';
  seen.add(abs);
  return fs.readFileSync(abs, 'utf8').replace(
    /@import\s+["']([^"']+)["'];/gu,
    (_, rel) => {
      const target = rel.startsWith('/')
        ? path.resolve(ROOT, 'miniprogram', rel.slice(1))
        : path.resolve(path.dirname(abs), rel);
      return resolveCss(target, seen);
    },
  );
}

function buildHtml(tree, route, width) {
  const tagMap = { view: 'div', text: 'span', image: 'img', 'scroll-view': 'div', picker: 'div', block: 'div', navigator: 'div' };
  const body = tree
    .replace(/<(\/?)(view|text|image|scroll-view|picker|block|navigator)(?=[\s>])/gu, (_, close, name) => `<${close}${tagMap[name]}`)
    .replace(/\s(?:disabled|hidden|checked|readonly)="(?:false|undefined)"/gu, '')
    .replace(/src="\/assets\//gu, `src="file:///${path.resolve(ROOT, 'miniprogram/assets').replace(/\\/gu, '/')}/`);
  const appCss = resolveCss(path.resolve(ROOT, 'miniprogram/app.wxss'));
  const pageWxssPath = path.resolve(ROOT, `miniprogram/${route}.wxss`);
  const pageCss = fs.existsSync(pageWxssPath) ? resolveCss(pageWxssPath) : '';
  const styles = `${appCss}\n${pageCss}`
    .replace(/(^|[}\n])\s*page\s*\{/gu, '$1body {')
    .replace(/(-?\d*\.?\d+)rpx/gu, (_, n) => `${(Number(n) * width / 750).toFixed(3)}px`);
  return [
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8">',
    `<meta name="viewport" content="width=${width},initial-scale=1">`,
    `<title>${route} (${width}px)</title>`,
    '<style>',
    // 原生 input 是块级控件。HTML 默认 20 字符固有宽度会把双列体测输入框撑出视口。
    'input,textarea{display:block;width:100%;min-width:0}',
    'body{margin:0;overflow-x:visible}div,button,input,textarea{box-sizing:border-box}button,input,textarea{font:inherit}button{border:0}img{height:auto;max-width:100%}',
    styles,
    '.tt2-grid-scroll,.grid-scroll{overflow-x:auto}',
    '</style><body>',
    body,
    '</body></html>',
  ].join('\n');
}

async function waitForPage(mini, route, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const page = await mini.currentPage();
    if (page && page.path === route) {
      await sleep(450);
      return page;
    }
    await sleep(200);
  }
  throw new Error(`等待页面超时：${route}`);
}

async function waitUntil(page, predicate, label, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await page.data();
    if (predicate(last)) return last;
    await sleep(180);
  }
  throw new Error(`等待状态超时：${label} | state=${JSON.stringify({
    status: last?.status,
    assistantSending: last?.assistantSending,
    assistantError: last?.assistantError,
    pendingChange: last?.pendingChange,
    courses: last?.courses?.length,
  })}`);
}

async function runPartA(mini) {
  const checks = [];
  const h = harness({});
  const owner = 'stage3-timetable-owner';
  const seed = await h.run(owner, {
    action: 'createCourse',
    course: {
      name: '大学英语',
      teacher: '李老师',
      weekday: 2,
      sectionRanges: [{ start: 5, end: 6 }],
      weeks: [1, 2, 3, 4, 5, 6, 7, 8],
      weeksRecognized: true,
      weekText: '1-8',
      location: '一教201',
    },
  });
  assert.equal(seed.ok, true);
  await h.run(owner, {
    action: 'saveSettings',
    settings: {
      semesterName: '2026-2027-1',
      startDate: '2026-09-07',
      totalWeeks: 20,
      sectionTimes: Array.from({ length: 12 }, (_, i) => ({
        start: `${String(8 + i).padStart(2, '0')}:00`,
        end: `${String(8 + i).padStart(2, '0')}:45`,
      })),
    },
  });

  let aiMode = 'change';
  const buildChangeJson = () => JSON.stringify({
    kind: 'change',
    action: 'update',
    courseId: seed.course.id,
    message: '已整理修改提案：将大学英语上课地点改为博雅楼302，请确认。',
    course: {
      name: '大学英语',
      teacher: '李老师',
      weekday: 2,
      startSection: 5,
      endSection: 6,
      weekText: '1-8',
      location: '博雅楼302',
    },
  });

  await mini.exposeFunction('__stage3Bridge', (payload) => {
    const task = (async () => {
      const { request } = payload;
      if (request.name === 'ai') {
        if (aiMode === 'unavailable') {
          return {
            ok: false,
            failureClass: 'model_unavailable',
            stage: 'model',
            message: '',
            detail: 'stage3-stub-unavailable',
            text: '',
            capWarning: '',
            safety: null,
            warnings: [],
            citations: [],
            advancement: null,
            elapsedMs: 12,
            transparency: null,
          };
        }
        return {
          ok: true,
          failureClass: '',
          stage: '',
          message: '',
          detail: '',
          text: buildChangeJson(),
          capWarning: '',
          safety: { provider: 'openai', api: 'text-moderation', passed: true, checked: true, detail: 'stub' },
          warnings: [],
          citations: [],
          advancement: null,
          elapsedMs: 120,
          transparency: null,
        };
      }
      if (request.name === 'timetable') {
        return h.run(owner, request.data);
      }
      throw new Error(`Stage 3 桩禁止调用未注册云函数：${request.name}`);
    })();
    task.then(
      (result) => mini.evaluate((key, res) => {
        const p = wx.__stage3Stub?.pending[key];
        if (p) { delete wx.__stage3Stub.pending[key]; p.resolve({ result: res }); }
      }, payload.key, result),
      (err) => mini.evaluate((key, msg) => {
        const p = wx.__stage3Stub?.pending[key];
        if (p) { delete wx.__stage3Stub.pending[key]; p.reject(new Error(msg)); }
      }, payload.key, String(err && err.message ? err.message : err)),
    ).catch(() => {});
  });

  await mini.evaluate(() => {
    const originalCall = wx.cloud.callFunction;
    const originalModal = wx.showModal;
    let seq = 0;
    wx.__stage3Stub = { originalCall, originalModal, modalConfirm: false, modalCalls: [], pending: {} };
    wx.cloud.callFunction = (request) => new Promise((resolve, reject) => {
      const key = `k-${++seq}`;
      wx.__stage3Stub.pending[key] = { resolve, reject };
      __stage3Bridge({ key, request });
    });
    wx.showModal = (opts) => {
      const confirm = Boolean(wx.__stage3Stub.modalConfirm);
      wx.__stage3Stub.modalCalls.push({ title: opts?.title || '', content: opts?.content || '', confirm });
      if (typeof opts?.success === 'function') opts.success({ confirm, cancel: !confirm });
      if (typeof opts?.complete === 'function') opts.complete({ confirm, cancel: !confirm });
    };
  });

  try {
    await mini.reLaunch('/pages/timetable/index?today=2026-10-12');
    const page = await waitForPage(mini, 'pages/timetable/index');
    const initial = await waitUntil(page, (d) => d.status === 'ready' && Array.isArray(d.courses) && d.courses.length === 1, '课表初始加载');
    assert.equal(initial.courses[0].location, '一教201');
    checks.push('课表初始加载成功（1 门课程：大学英语 一教201）');

    // 1. 提出修改提案 -> 自动弹确认弹窗 -> 点击取消 -> 课表不变
    aiMode = 'change';
    await mini.evaluate(() => { wx.__stage3Stub.modalConfirm = false; });
    await page.setData({ assistantInput: '把大学英语教室改成博雅楼302' });
    await page.callMethod('sendAssistant');
    const afterCancel = await waitUntil(
      page,
      (d) => !d.assistantSending && d.pendingChange === null
        && d.assistantMessages.some((m) => m.role === 'assistant' && m.text.includes('已取消这次改动')),
      '取消修改弹窗',
    );
    const modal1 = await mini.evaluate(() => wx.__stage3Stub.modalCalls.length);
    assert.equal(modal1, 1, '变更提案必须弹出确认框');
    assert.equal(afterCancel.courses[0].location, '一教201', '取消后课表必须保持原样');
    checks.push('弹出「确认课表变更」弹窗，点击取消后课表保持一教201且提示已取消');

    // 2. 再次提出修改提案 -> 点击确认 -> 写入生效
    await mini.evaluate(() => { wx.__stage3Stub.modalConfirm = true; });
    await page.setData({ assistantInput: '把大学英语教室改成博雅楼302' });
    await page.callMethod('sendAssistant');
    const afterConfirm = await waitUntil(
      page,
      (d) => !d.assistantSending && !d.changeApplying && d.pendingChange === null && d.courses[0]?.location === '博雅楼302',
      '确认写入生效',
    );
    const modal2 = await mini.evaluate(() => wx.__stage3Stub.modalCalls.length);
    assert.equal(modal2, 2);
    assert.equal(afterConfirm.courses[0].location, '博雅楼302', '确认后课表应更新为博雅楼302');
    checks.push('再次弹窗点击确认后写入生效，大学英语教室已更新为博雅楼302');

    // 3. 模型不可用降级 -> 独立失败文案 + 可重试入口 + 已保存课表仍正常展示
    aiMode = 'unavailable';
    await page.setData({ assistantInput: '周五有什么课？' });
    await page.callMethod('sendAssistant');
    const degraded = await waitUntil(page, (d) => !d.assistantSending && d.assistantError !== '', '模型不可用降级');
    assert.equal(degraded.assistantRetryable, true, 'model_unavailable 应提供重试入口');
    assert.equal(degraded.courses.length, 1, '降级时已保存课表不得丢失');
    assert.equal(degraded.courses[0].location, '博雅楼302');
    checks.push('模型不可用降级文案清晰且提供重试入口，已保存课表正常展示');
  } finally {
    await mini.evaluate(() => {
      if (wx.__stage3Stub) {
        wx.cloud.callFunction = wx.__stage3Stub.originalCall;
        wx.showModal = wx.__stage3Stub.originalModal;
        delete wx.__stage3Stub;
      }
    }).catch(() => {});
  }
  return checks;
}

async function runPartB(mini) {
  // --all-pages 仅用于脱敏测试账号，输出完整原生截图和三档复排。
  const full = process.argv.includes('--all-pages');
  const shots = path.join(OUT_DIR, 'capture');
  const dir430 = path.join(OUT_DIR, 'wide-430');
  if (full) for (const dir of [shots, dir430]) fs.mkdirSync(dir, { recursive: true });
  const dir320 = path.join(OUT_DIR, 'narrow-320');
  const dir390 = path.join(OUT_DIR, 'standard-390');
  fs.mkdirSync(dir320, { recursive: true });
  fs.mkdirSync(dir390, { recursive: true });

  const targets = [
    { name: '01-home', url: '/pages/home/index', route: 'pages/home/index' },
    { name: '02-timetable', url: '/pages/timetable/index?today=2026-10-12', route: 'pages/timetable/index' },
    { name: '03-timetable-edit', url: '/pages/timetable/edit/index', route: 'pages/timetable/edit/index' },
    { name: '04-timetable-import', url: '/pages/timetable/import/index', route: 'pages/timetable/import/index' },
    { name: '05-departments', url: '/pages/departments/index', route: 'pages/departments/index' },
    { name: '06-advancement', url: '/pages/advancement/index', route: 'pages/advancement/index' },
    { name: '07-goals', url: '/pages/goals/index', route: 'pages/goals/index' },
    { name: '08-goals-plan', url: '/pages/goals/plan/index', route: 'pages/goals/plan/index' },
    { name: '09-lost-found-index', url: '/pages/lost-found/index', route: 'pages/lost-found/index' },
    { name: '10-lost-found-publish', url: '/pages/lost-found/publish/index', route: 'pages/lost-found/publish/index' },
    { name: '11-ai-trust', url: '/pages/campus/ai-trust/index', route: 'pages/campus/ai-trust/index' },
    { name: '12-campus', url: '/pages/campus/index', route: 'pages/campus/index' },
  ];

  if (full) {
    const routes = JSON.parse(fs.readFileSync(path.join(ROOT, 'miniprogram/app.json'), 'utf8')).pages;
    for (const route of routes) {
      if (!targets.some(t => t.route === route)) {
        targets.push({ route, url: '/' + route, name: route.split('/').slice(1, -1).join('-') });
      }
    }
    assert.deepEqual(targets.map(t => t.route).sort(), [...routes].sort());
  }
  const captured = [];
  for (const t of targets) {
    for (let attempt = 1; ; attempt++) {
      try {
        await mini.reLaunch(t.url);
        const page = await waitForPage(mini, t.route);
        await sleep(500);
        const root = (await page.$('.page')) || (await page.$('page')) || (await page.$('view'));
        assert.ok(root, `未找到根节点：${t.route}`);
        const tree = await root.outerWxml();
        fs.writeFileSync(path.join(dir320, `${t.name}.html`), buildHtml(tree, t.route, 320), 'utf8');
        fs.writeFileSync(path.join(dir390, `${t.name}.html`), buildHtml(tree, t.route, 390), 'utf8');
        if (full) {
          fs.writeFileSync(path.join(dir430, t.name + '.html'), buildHtml(tree, t.route, 430), 'utf8');
          const name = t.route.split('/').slice(1, -1).join('-');
          await mini.screenshot({ path: path.join(shots, name + '.png') });
        }
        captured.push({ name: t.name, route: t.route, wxmlChars: tree.length });
        break;
      } catch (error) {
        if (attempt >= 3 || !/timeout waiting for automator response|未找到根节点|等待页面超时/i.test(String(error))) throw error;
        console.warn('页面尚未就绪，重新打开', t.route, attempt);
        await sleep(1200);
      }
    }
  }

  function render(dir, width, height) {
    const run = spawnSync(process.execPath, [
      'scripts/render-mockups.mjs', dir, '--width', String(width), '--height', String(height),
      '--scale', '1', '--check-overflow',
    ], { cwd: ROOT, encoding: 'utf8' });
    return { passed: run.status === 0, output: (run.stdout + run.stderr).trim() };
  }
  return {
    captured,
    narrow320: render(dir320, 320, 568),
    standard390: render(dir390, 390, 844),
    ...(full ? { wide430: render(dir430, 430, 932) } : {}),
  };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const mini = await connectMini();
  const report = {
    capturedAt: new Date().toISOString(),
    realAiCalls: 0,
    partA: { passed: false, checks: [] },
    partB: null,
  };
  try {
    report.partA.checks = await runPartA(mini);
    report.partA.passed = true;
    report.partB = await runPartB(mini);
  } finally {
    try { await mini.disconnect(); } catch {}
    fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  }
  console.log(JSON.stringify(report, null, 2));
  if (!report.partA.passed || !report.partB.narrow320.passed || !report.partB.standard390.passed || report.partB.wide430?.passed === false) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
