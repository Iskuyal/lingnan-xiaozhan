/** 微信开发者工具离线走查。只使用临时内存、空课表与本地资料，不触发云写入。 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { connectMini } = require('./lib/mini-connect.cjs');
const { installOfflineUiSession, restoreOfflineUiSession } = require('./lib/offline-ui-session.cjs');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function run() {
  const dir = path.resolve(process.argv[2] || 'artifacts/verify/rc1-journeys');
  fs.mkdirSync(dir, { recursive: true });
  const m = await connectMini();
  const checks = [];
  async function open(route) {
    const name = 'pages/' + route + '/index';
    await m.reLaunch('/' + name);
    await wait(1300);
    const page = await m.currentPage();
    assert.equal(page.path, name);
    return page;
  }
  async function record(name, check) {
    await wait(400);
    await m.screenshot({ path: path.join(dir, name + '.png') });
    checks.push(check);
  }
  try {
    await m.evaluate(installOfflineUiSession);
    await m.evaluate(() => {
      const reject = wx.cloud.callFunction;
      wx.cloud.callFunction = req => {
        if (req.name === 'timetable' && req.data.action === 'list') {
          return Promise.resolve({ result: { ok: true, courses: [], semester: '', updatedAt: '', count: 0 } });
        }
        if (req.name === 'timetable' && req.data.action === 'getSettings') {
          return Promise.resolve({ result: { ok: true, settings: null } });
        }
        return reject(req);
      };
    });
    const tt = await open('timetable');
    assert.equal(await tt.data('status'), 'empty');
    await (await tt.$('#enable-demo-mode')).tap();
    await wait(500);
    assert.equal(await tt.data('demoMode'), true);
    assert.ok((await tt.data('courses')).length >= 8);
    await record('demo', '空课表开启演示后显示示例课程');
    const tools = await open('timetable/tools');
    const week = await tools.data('week');
    const code = 'LN-W' + String(week).padStart(2, '0') + '-00000001';
    assert.equal(await tools.data('loadNote'), '');
    for (const bad of [code + 'A', code + ' ' + code]) {
      await tools.callMethod('addPeerFromText', bad);
      assert.ok(await tools.data('peerError'));
      assert.equal((await tools.data('peers')).length, 0);
    }
    await tools.callMethod('addPeerFromText', code);
    await tools.callMethod('addPeerFromText', week === 1 ? 'LN-W02-00000002' : 'LN-W01-00000002');
    assert.equal(await tools.data('participantCount'), 2);
    assert.equal(await tools.data('pendingPeers'), 1);
    await record('slots', '拒绝长编码和多条口令，仅同周队友参与计算');
    await tools.callMethod('openFocusWithSlot');
    await wait(1300);
    const focus = await m.currentPage();
    assert.equal(focus.path, 'pages/study/focus/index');
    assert.match(await focus.data('boundLabel'), /带入主题/);
    await record('focus', '共同空档带入专注主题');
    const policy = await open('advancement');
    await (await policy.$('#qa-input')).input('2026年广东普通专升本什么时候报名？');
    await (await policy.$('#qa-ask')).tap();
    await wait(900);
    assert.ok((await policy.data('sources')).length > 0);
    await record('sources', '离线查询升学报名资料并显示来源');
    const campus = await open('campus');
    await campus.callMethod('onOpenBackup');
    await campus.callMethod('onBackupInput', { detail: { value: '{"broken":' } });
    await campus.callMethod('onPreviewBackup');
    assert.ok(await campus.data('backupError'));
    assert.equal((await campus.data()).backupPreview, null);
    await record('backup', '坏备份被拒且没有可写入的预览');
    const blocked = await m.evaluate(() => globalThis.__offlineUiSession.blockedCalls);
    console.log(JSON.stringify({ checks, blocked, simulator: true, realModelCalls: 0 }, null, 2));
  } finally {
    try { await m.evaluate(restoreOfflineUiSession); } finally { m.disconnect(); }
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
