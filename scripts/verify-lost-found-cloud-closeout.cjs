/**
 * 失物招领真云 R4 集合权限核对 + 01–04 屏 AI 界面单账号走查与 320px 窄屏溢出校验。
 *
 * 用法：
 *   node scripts/verify-lost-found-cloud-closeout.cjs [--out=<JSON>] [--dir=<目录>]
 *
 * 前置：已通过 `cli.bat auto --project <仓库>/dist --auto-port 9420 --trust-project` 打开模拟器。
 *
 * 诚实边界：
 * - Phase 1（8 个 lost_found_* 集合客户端直读/直写）：真实云数据库，无 mock；
 * - Phase 2（lost-found 受控门禁探测与列表/发布页实时态）：真实云函数，无 mock；
 * - Phase 3（04 屏校园 AI 可信与成本看板）：真实 ai 云函数 transparency 只读接口，无 mock；
 * - Phase 4（01–03 屏 AI 卡片双态截图与 320px 排版溢出检查）：在真实原生页面上注入可复现的页面态
 *   捕获实际 WXML 渲染树 + WXSS，并经 Chrome 320px 校验横向溢出（明确标注证明边界，不冒充真机）。
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { connectMini } = require('./lib/mini-connect.cjs');

const ROOT = path.resolve(__dirname, '..');
const COLLECTIONS = [
  'lost_found_posts',
  'lost_found_post_private',
  'lost_found_claims',
  'lost_found_claim_slots',
  'lost_found_matches',
  'lost_found_audit_events',
  'lost_found_write_intents',
  'lost_found_write_receipts',
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseArgs(argv) {
  const options = {
    out: path.join(ROOT, 'artifacts/verify/lost-found-closeout-20261201.json'),
    dir: path.join(ROOT, 'artifacts/verify/lost-found-closeout-20261201'),
    help: false,
  };
  for (const arg of argv) {
    if (arg.startsWith('--out=')) options.out = path.resolve(arg.slice('--out='.length));
    else if (arg.startsWith('--dir=')) options.dir = path.resolve(arg.slice('--dir='.length));
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`未知参数：${arg}`);
  }
  return options;
}

function readCssExpanded(file) {
  if (!fs.existsSync(file)) return '';
  return fs.readFileSync(file, 'utf8').replace(/@import\s+["']([^"']+)["'];/gu, (_, rel) => {
    const resolved = path.resolve(path.dirname(file), rel);
    return readCssExpanded(resolved);
  });
}

function buildNarrowHtml(tree, route, title) {
  const tagMap = {
    view: 'div',
    text: 'span',
    image: 'img',
    'scroll-view': 'div',
    picker: 'div',
    block: 'div',
    checkbox: 'span',
    'checkbox-group': 'div',
  };
  const body = tree
    .replace(/<(\/?)(view|text|image|scroll-view|picker|block|checkbox-group|checkbox)(?=[\s>])/gu, (_, close, name) => `<${close}${tagMap[name]}`)
    .replace(/\s(?:disabled|hidden|checked|readonly)="(?:false|undefined)"/gu, '')
    .replace(/src="\/assets\//gu, `src="file:///${path.resolve(ROOT, 'miniprogram/assets').replace(/\\/gu, '/')}/`);
  const appCss = readCssExpanded(path.resolve(ROOT, 'miniprogram/app.wxss'));
  const pageCss = readCssExpanded(path.resolve(ROOT, `miniprogram/${route}.wxss`));
  const styles = `${appCss}\n${pageCss}`
    .replace(/(^|[}\n])\s*page\s*\{/gu, '$1body {')
    .replace(/(-?\d*\.?\d+)rpx/gu, (_, n) => `${(Number(n) * 320 / 750).toFixed(3)}px`);
  return [
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8">',
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>`,
    `<style>body{margin:0;width:320px;background:#f7f5f2}div,button,input,textarea{box-sizing:border-box}button,input,textarea{font:inherit}button{border:0}img{height:auto;max-width:100%}.native-nav{height:44px;line-height:44px;background:#fff;text-align:center;font-size:13px;border-bottom:1px solid #ece7df}.scope{padding:4px 10px;font-size:10px;background:#fff4e4;color:#78420e}${styles}</style>`,
    `<body><div class="native-nav">${title}</div><div class="scope">320px 渲染树 + WXSS 辅助排版校验</div>${body}</body></html>`,
  ].join('');
}

async function pollEvaluate(mini, triggerFn, payload, waitMs = 30000) {
  await mini.evaluate(triggerFn, payload);
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await sleep(500);
    const raw = await mini.evaluate(() => JSON.stringify(globalThis.__lfCloseout ?? null));
    const value = JSON.parse(raw);
    if (value !== null) return value;
  }
  return { error: `轮询超时（${waitMs}ms）` };
}

function classifyDbError(errorText, errCode) {
  const text = `${errCode ?? ''} ${errorText ?? ''}`;
  const denied = /DATABASE_PERMISSION_DENIED|-502003|permission denied/iu.test(text);
  const missing = /DATABASE_COLLECTION_NOT_EXIST|-502005|collection.*not exist|not exist/iu.test(text);
  return { denied, missing };
}

async function waitForPage(mini, route, waitMs = 15000) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await mini.reLaunch(route);
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      await sleep(1500);
    }
  }
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await sleep(400);
    const page = await mini.currentPage();
    if (!page) continue;
    const data = await page.data().catch(() => ({}));
    if (data && data.loading !== true) return { page, data };
  }
  const page = await mini.currentPage();
  const data = page ? await page.data().catch(() => ({})) : {};
  return { page, data };
}

async function captureNarrow(page, selector, outHtml, title) {
  await page.waitFor(300);
  let root = await page.$(selector);
  if (!root) root = await page.$('.page');
  if (!root) root = await page.$('.u2-page');
  if (!root) throw new Error(`找不到根节点 ${selector}（route=${page.path}）`);
  const tree = await root.outerWxml();
  fs.writeFileSync(outHtml, buildNarrowHtml(tree, page.path, title), 'utf8');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('用法：node scripts/verify-lost-found-cloud-closeout.cjs [--out=<JSON>] [--dir=<目录>]');
    return;
  }
  const narrowDir = path.join(options.dir, 'narrow-320');
  fs.mkdirSync(options.dir, { recursive: true });
  fs.mkdirSync(narrowDir, { recursive: true });

  const mini = await connectMini();
  const report = {
    capturedAt: new Date().toISOString(),
    env: {},
    phase1_r4_collections: null,
    phase2_live_gate: null,
    phase3_04_ai_trust_live: null,
    phase4_ai_screens_and_320px: {
      proofBoundary: '04 屏为真实云端 transparency；01–03 屏截图与 320px 溢出校验在原生模拟器页面注入受控夹具态捕获真实 WXML+WXSS，非真机。',
      screens: [],
      narrow320: null,
    },
  };

  try {
    await mini.currentPage().catch(() => undefined);
    await sleep(1500);
    await mini.reLaunch('/pages/home/index');
    await sleep(2500);
    const system = await mini.systemInfo().catch(() => ({}));
    report.env = { platform: system.platform, model: system.model, SDKVersion: system.SDKVersion, realDevice: false };

    // ---------- Phase 1: Real Cloud R4 8-Collection Permission Audit ----------
    const r4Raw = await pollEvaluate(mini, (collections) => {
      globalThis.__lfCloseout = null;
      const db = wx.cloud.database();
      (async () => {
        const rows = [];
        for (const name of collections) {
          const readRes = { ok: false, errCode: '', errMsg: '' };
          try {
            const got = await db.collection(name).limit(1).get();
            readRes.ok = true;
            readRes.count = Array.isArray(got?.data) ? got.data.length : 0;
          } catch (error) {
            readRes.errCode = String(error?.errCode ?? '');
            readRes.errMsg = String(error?.errMsg ?? error?.message ?? error);
          }

          const writeRes = { ok: false, errCode: '', errMsg: '', createdId: '', cleanedUp: false };
          try {
            const added = await db.collection(name).add({ data: { _r4Probe: true, createdAt: Date.now() } });
            writeRes.ok = true;
            writeRes.createdId = String(added?._id ?? '');
            if (writeRes.createdId) {
              try {
                await db.collection(name).doc(writeRes.createdId).remove();
                writeRes.cleanedUp = true;
              } catch (cleanErr) {
                writeRes.cleanupError = String(cleanErr?.errMsg ?? cleanErr?.message ?? cleanErr);
              }
            }
          } catch (error) {
            writeRes.errCode = String(error?.errCode ?? '');
            writeRes.errMsg = String(error?.errMsg ?? error?.message ?? error);
          }
          rows.push({ collection: name, read: readRes, write: writeRes });
        }
        globalThis.__lfCloseout = { done: true, rows };
      })().catch((error) => {
        globalThis.__lfCloseout = { done: true, error: String(error?.errMsg ?? error?.message ?? error) };
      });
    }, COLLECTIONS, 60000);

    const r4Rows = (r4Raw.rows ?? []).map((row) => {
      const readClass = classifyDbError(row.read.errMsg, row.read.errCode);
      const writeClass = classifyDbError(row.write.errMsg, row.write.errCode);
      return {
        collection: row.collection,
        read: { ...row.read, denied: !row.read.ok && readClass.denied, collectionMissing: !row.read.ok && readClass.missing },
        write: { ...row.write, denied: !row.write.ok && writeClass.denied, collectionMissing: !row.write.ok && writeClass.missing },
        securityHole: row.read.ok || row.write.ok,
      };
    });
    report.phase1_r4_collections = {
      proofBoundary: 'real_cloud_client_database',
      error: r4Raw.error ?? '',
      total: r4Rows.length,
      readDeniedCount: r4Rows.filter((r) => r.read.denied).length,
      writeDeniedCount: r4Rows.filter((r) => r.write.denied).length,
      missingCollections: r4Rows.filter((r) => r.read.collectionMissing || r.write.collectionMissing).map((r) => r.collection),
      securityHoles: r4Rows.filter((r) => r.securityHole).map((r) => r.collection),
      allPassed: r4Rows.length === 8 && r4Rows.every((r) => r.read.denied && r.write.denied),
      rows: r4Rows,
    };

    // ---------- Phase 2: Real Cloud lost-found Controlled Gate Probe ----------
    const gateCall = await pollEvaluate(mini, () => {
      globalThis.__lfCloseout = null;
      wx.cloud.callFunction({ name: 'lost-found', data: { action: 'listPosts' } })
        .then((res) => { globalThis.__lfCloseout = { ok: true, result: res?.result ?? null }; })
        .catch((err) => { globalThis.__lfCloseout = { ok: false, error: String(err?.errMsg ?? err?.message ?? err) }; });
    }, null, 30000);

    const lfResult = gateCall.result ?? null;
    const listCheck = await waitForPage(mini, '/pages/lost-found/index');
    const listShot = path.join(options.dir, '00-lost-found-list-live.png');
    await mini.screenshot({ path: listShot }).catch(() => undefined);

    const pubCheck = await waitForPage(mini, '/pages/lost-found/publish/index');
    const pubShot = path.join(options.dir, '00-lost-found-publish-live.png');
    await mini.screenshot({ path: pubShot }).catch(() => undefined);

    report.phase2_live_gate = {
      proofBoundary: 'real_cloud_lost_found_function',
      transportOk: gateCall.ok === true,
      transportError: gateCall.error ?? '',
      resultOk: lfResult?.ok === true,
      failureClass: lfResult?.failureClass ?? '',
      message: lfResult?.message ?? '',
      itemCount: Array.isArray(lfResult?.data?.items) ? lfResult.data.items.length : null,
      listPage: {
        gateBlocked: Boolean(listCheck.data?.gateBlocked),
        gateMessage: String(listCheck.data?.gateMessage ?? ''),
        error: String(listCheck.data?.error ?? ''),
        screenshot: path.relative(ROOT, listShot),
      },
      publishPage: {
        gateBlocked: Boolean(pubCheck.data?.gateBlocked),
        gateMessage: String(pubCheck.data?.gateMessage ?? ''),
        error: String(pubCheck.data?.error ?? ''),
        screenshot: path.relative(ROOT, pubShot),
      },
    };

    // ---------- Phase 3: Real Cloud 04 Screen (AI Trust Dashboard) ----------
    const trustCheck = await waitForPage(mini, '/pages/campus/ai-trust/index', 20000);
    const trustShot = path.join(options.dir, '04-ai-trust-live.png');
    await mini.screenshot({ path: trustShot }).catch(() => undefined);
    const trustHtml = path.join(narrowDir, '04-ai-trust.html');
    await captureNarrow(trustCheck.page, '.u2-page', trustHtml, '04 校园 AI 可信与成本看板');

    report.phase3_04_ai_trust_live = {
      proofBoundary: 'real_cloud_ai_transparency_readonly',
      ok: trustCheck.data?.view !== null && trustCheck.data?.view !== undefined && String(trustCheck.data?.error ?? '') === '',
      error: String(trustCheck.data?.error ?? ''),
      month: String(trustCheck.data?.month ?? ''),
      costText: String(trustCheck.data?.costText ?? ''),
      capText: String(trustCheck.data?.capText ?? ''),
      safetyLabel: String(trustCheck.data?.safetyLabel ?? ''),
      calls: trustCheck.data?.view?.calls ?? null,
      screenshot: path.relative(ROOT, trustShot),
      narrowHtml: path.relative(ROOT, trustHtml),
    };
    report.phase4_ai_screens_and_320px.screens.push({
      id: '04',
      route: 'pages/campus/ai-trust/index',
      mode: 'real_cloud_live',
      screenshot: path.relative(ROOT, trustShot),
      narrowHtml: path.relative(ROOT, trustHtml),
    });

    // ---------- Phase 4: 01–03 AI Screens Walkthrough & 320px Layout Capture ----------
    // 01 Screen: Lost-Found Publish with AI Photo Draft + Local Timetable Trace
    const pubPageCheck = await waitForPage(mini, '/pages/lost-found/publish/index?type=lost');
    await pubPageCheck.page.setData({
      gateBlocked: false,
      gateMessage: '',
      error: '',
      failure: '',
      type: 'lost',
      category: '钥匙',
      title: '蓝色挂绳三把钥匙（含车钥匙）',
      description: '在一教附近遗失一串三把钥匙，配蓝色织物挂绳。',
      locationArea: '一教',
      timeSlot: 'afternoon',
      draftPhotoPath: '/assets/ui-v2/v2-lf-lock.svg',
      draftBusy: false,
      draftError: '',
      draftCovered: true,
      draftChecked: true,
      draftSuggestion: {
        category: '钥匙',
        title: '蓝色挂绳三把钥匙',
        description: '一串三把钥匙，附蓝色挂绳，已跳过私密编号。',
        sensitiveHint: '请勿公开车钥匙品牌编码或挂绳内侧刻字，保留作核验特征。',
        privateTraitSuggestions: ['挂绳内侧刻有两个字', '其中一把为后配车钥匙'],
      },
      draftTraitsPreview: '挂绳内侧刻有两个字；其中一把为后配车钥匙',
      traceSuggestions: [
        { label: '昨天下午 · 一教（大学英语）', locationArea: '一教', timeSlot: 'afternoon' },
        { label: '昨天上午 · 博雅楼（高等数学）', locationArea: '博雅楼', timeSlot: 'morning' },
      ],
      traceLoading: false,
      traceError: '',
      tracePicked: '昨天下午 · 一教（大学英语）',
    });
    await pubPageCheck.page.waitFor(300);
    const shot01 = path.join(options.dir, '01-lost-found-publish-ai.png');
    await mini.screenshot({ path: shot01 }).catch(() => undefined);
    const html01 = path.join(narrowDir, '01-lost-found-publish-ai.html');
    await captureNarrow(pubPageCheck.page, '.page', html01, '01 失物发布 AI 拍照起草与课表回溯');
    report.phase4_ai_screens_and_320px.screens.push({
      id: '01',
      route: 'pages/lost-found/publish/index',
      mode: 'simulator_fixture_with_real_rendering',
      screenshot: path.relative(ROOT, shot01),
      narrowHtml: path.relative(ROOT, html01),
    });

    // 02 Screen: Lost-Found Detail with AI Explainable Match + Rule Fallback
    const detailPageCheck = await waitForPage(mini, '/pages/lost-found/detail/index?id=sample-post-1');
    await detailPageCheck.page.setData({
      loading: false,
      gateBlocked: false,
      error: '',
      statusLabel: '寻找中',
      typeLabel: '寻物',
      timeLabel: '2026-12-01 下午',
      canClaim: false,
      post: {
        postId: 'sample-post-1',
        type: 'lost',
        status: 'open',
        isOwner: true,
        category: '钥匙',
        title: '蓝色挂绳三把钥匙',
        description: '在一教附近遗失一串三把钥匙，配蓝色织物挂绳。',
        locationArea: '一教',
        timeSlot: 'afternoon',
        timeRange: { start: '2026-12-01', end: '2026-12-01' },
        verificationTraits: '挂绳内侧写着两个字（仅本人可见，不进 AI）',
        closeReason: '',
      },
      matchStageNote: '已由 AI 结合公开字段重排前 2 条（不含私密核验特征）；AI 只排序与解释，不裁定归属。',
      rerankNote: '',
      rerankBusy: false,
      aiRanked: [true, false],
      matches: [
        {
          matchId: 'm-ai-1',
          targetPostId: 'sample-found-1',
          targetTitle: '一教拾获蓝色挂绳三把钥匙',
          targetCategory: '钥匙',
          targetLocationArea: '一教',
          targetTimeLabel: '2026-12-01 下午',
          modelVersion: 'deepseek/deepseek-v4.1-flash',
          degraded: false,
          needsHumanVerification: true,
          feedback: '',
          explanations: {
            matched: ['物品类别均为钥匙', '区域均在一教且时段相近', '公开描述均提及蓝色挂绳与三把钥匙'],
            conflicted: [],
            uncertain: ['具体挂绳内侧特征未公开，需双方线下或核验题确认'],
          },
        },
        {
          matchId: 'm-rule-2',
          targetPostId: 'sample-found-2',
          targetTitle: '二教拾获黑色挂绳两把钥匙',
          targetCategory: '钥匙',
          targetLocationArea: '二教',
          targetTimeLabel: '2026-12-01 上午',
          modelVersion: '',
          degraded: true,
          needsHumanVerification: true,
          feedback: '',
          explanations: {
            matched: ['物品类别均为钥匙'],
            conflicted: ['挂绳颜色（黑 vs 蓝）与区域（二教 vs 一教）不一致'],
            uncertain: ['无法仅凭公开线索判断'],
          },
        },
      ],
    });
    await detailPageCheck.page.waitFor(300);
    const shot02 = path.join(options.dir, '02-lost-found-detail-ai.png');
    await mini.screenshot({ path: shot02 }).catch(() => undefined);
    const html02 = path.join(narrowDir, '02-lost-found-detail-ai.html');
    await captureNarrow(detailPageCheck.page, '.page', html02, '02 失物详情 AI 可解释匹配与降级');
    report.phase4_ai_screens_and_320px.screens.push({
      id: '02',
      route: 'pages/lost-found/detail/index',
      mode: 'simulator_fixture_with_real_rendering',
      screenshot: path.relative(ROOT, shot02),
      narrowHtml: path.relative(ROOT, html02),
    });

    // 03 Screen: Department QA with Expanded Trust Bar (Verified + Unchecked Amber)
    const deptPageCheck = await waitForPage(mini, '/pages/departments/index');
    await deptPageCheck.page.setData({
      qaMessages: [
        { role: 'user', text: '校学生会设了哪五大部门？' },
        {
          role: 'assistant',
          text: '校学生会采用「主席团+工作部门」模式，下设权益部、文娱部、器材部、体育部、学创部 5 大部门。来源：学校官网学生组织页面。',
          trust: {
            verified: true,
            amber: false,
            expanded: true,
            summary: '已核验 · 1 条来源 · 内容安全已检 · 9.5s',
            safetyLabel: '内容安全已检（openai）',
            elapsedLabel: '9.5s',
            sources: [{ title: '学校官网 · 校学生会组织架构', url: 'https://lnc.edu.cn/tw/sygk/xszz' }],
          },
        },
        {
          role: 'assistant',
          text: '示例降级态：本次回答未经内容安全检测，请以官网原文为准。',
          trust: {
            verified: false,
            amber: true,
            expanded: true,
            summary: '未检测 · 降级提醒 · 请核对官网原文',
            safetyLabel: '内容安全未检（checked=false）',
            elapsedLabel: '—',
            sources: [],
          },
        },
      ],
    });
    await deptPageCheck.page.waitFor(300);
    const shot03 = path.join(options.dir, '03-department-trust-bar.png');
    await mini.screenshot({ path: shot03 }).catch(() => undefined);
    const html03 = path.join(narrowDir, '03-department-trust-bar.html');
    await captureNarrow(deptPageCheck.page, '.u2-page', html03, '03 部门问答可信证据条展开态');
    report.phase4_ai_screens_and_320px.screens.push({
      id: '03',
      route: 'pages/departments/index',
      mode: 'simulator_fixture_with_real_rendering',
      screenshot: path.relative(ROOT, shot03),
      narrowHtml: path.relative(ROOT, html03),
    });

    // ---------- 320px Overflow Verification ----------
    const rendered = spawnSync(
      process.execPath,
      ['scripts/render-mockups.mjs', narrowDir, '--width', '320', '--height', '568', '--scale', '1', '--check-overflow'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    report.phase4_ai_screens_and_320px.narrow320 = {
      exitCode: rendered.status,
      passed: rendered.status === 0,
      output: `${rendered.stdout ?? ''}${rendered.stderr ?? ''}`.trim(),
    };
  } finally {
    await mini.reLaunch('/pages/home/index').catch(() => undefined);
    mini.disconnect();
  }

  fs.mkdirSync(path.dirname(options.out), { recursive: true });
  fs.writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    out: path.relative(ROOT, options.out),
    r4: {
      allPassed: report.phase1_r4_collections?.allPassed,
      readDenied: report.phase1_r4_collections?.readDeniedCount,
      writeDenied: report.phase1_r4_collections?.writeDeniedCount,
      missing: report.phase1_r4_collections?.missingCollections,
      holes: report.phase1_r4_collections?.securityHoles,
    },
    gate: {
      resultOk: report.phase2_live_gate?.resultOk,
      failureClass: report.phase2_live_gate?.failureClass,
      listGateBlocked: report.phase2_live_gate?.listPage?.gateBlocked,
      publishGateBlocked: report.phase2_live_gate?.publishPage?.gateBlocked,
    },
    aiTrust04: {
      ok: report.phase3_04_ai_trust_live?.ok,
      costText: report.phase3_04_ai_trust_live?.costText,
      calls: report.phase3_04_ai_trust_live?.calls,
      safetyLabel: report.phase3_04_ai_trust_live?.safetyLabel,
    },
    narrow320Passed: report.phase4_ai_screens_and_320px.narrow320?.passed,
  }, null, 2));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
