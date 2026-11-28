/**
 * 云函数入口测试:用 vm 加载构建产物,把 wx-server-sdk 换成桩。
 *
 * 受控门禁默认关闭(阶段二),所以测试要显式开闸——但**只能走进程内的测试接口**
 * (`__setAccessGateForTest`)。闸门不再接受 `event.__gate`:云函数的 event 由客户端
 * 原样送达,从 event 读闸门等于让客户端自己决定能不能访问。开关本身的行为见
 * tests/lost-found-phase2-gate.test.cjs。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { createDb, allRows } = require('./lost-found-db-stub.cjs');

const OPEN_GATE = { enabled: true, allowlist: ['owner-test', 'other-test', 'unrelated-test'] };

/**
 * 微信云调用桩。
 *
 * 内容安全（`security.msgSecCheck`）是写路径的先决条件，而云调用必须由小程序端触发；
 * 这些用例模拟的正是小程序端路径，所以桩里给出「通过」的检测结果。
 * **不提供 `openapi` 的装载**（见 `loadEntry` 的 `withSecurity` 参数）用来验证
 * 「没有检测能力时必须拒绝」这一条 fail-closed 口径。
 */
function securityStub() {
  return {
    async msgSecCheck() {
      return { errCode: 0, errMsg: 'ok', result: { suggest: 'pass', label: 100 } };
    },
  };
}

/** 装载入口。`gate` 传 null 表示不开闸,走「只读服务端配置」的生产路径。 */
function loadEntry(db, openid, gate = OPEN_GATE, withSecurity = true) {
  const filename = path.resolve('dist/cloudfunctions/lost-found/index.js');
  const moduleExports = {};
  const localRequire = createRequire(filename);
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    exports: moduleExports, console,
    require(name) {
      if (name === 'wx-server-sdk') {
        const stub = { init() {}, DYNAMIC_CURRENT_ENV: 'test', database: () => db, getWXContext: () => ({ OPENID: openid }) };
        if (withSecurity) stub.openapi = { security: securityStub() };
        return stub;
      }
      return localRequire(name);
    },
  }, { filename });
  if (gate !== null) moduleExports.__setAccessGateForTest(gate);
  return (input) => moduleExports.main(input);
}

test('候选反馈云函数入口：拒绝其他账号，使用可信帖主身份写审计', async () => {
  const { db, stores } = createDb();
  await db.collection('lost_found_posts').add({ data: { _id: 'post-test', postId: 'post-test', ownerOpenId: 'owner-test' } });
  await db.collection('lost_found_matches').add({ data: { _id: 'match-test', matchId: 'match-test', sourcePostId: 'post-test', feedback: '' } });
  const input = { action: 'feedbackMatch', matchId: 'match-test', feedback: 'helpful', openid: 'owner-test' };
  const forbidden = await loadEntry(db, 'other-test')(input);
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.failureClass, 'forbidden');
  assert.equal(allRows(stores, 'lost_found_matches')[0].feedback, '');
  assert.equal(allRows(stores, 'lost_found_audit_events').length, 0);

  const accepted = await loadEntry(db, 'owner-test')({ ...input, openid: 'other-test' });
  assert.equal(accepted.ok, true);
  assert.equal(allRows(stores, 'lost_found_matches')[0].feedback, 'helpful');
  assert.equal(allRows(stores, 'lost_found_audit_events')[0].actorOpenId, 'owner-test');
});

test('入口签名：身份只认 getWXContext,event 里的 openid 不得冒充受邀账号', async () => {
  const { db } = createDb();
  // 名单里只有 owner-test:用别的身份装载,即使 event 里塞 openid 也拿不到业务访问。
  const stranger = loadEntry(db, 'stranger-test');
  const result = await stranger({ action: 'getMyPosts', openid: 'owner-test' });
  assert.equal(result.ok, false, 'event.openid 不得冒充受邀账号');
  assert.equal(result.failureClass, 'forbidden');

  const invited = loadEntry(db, 'owner-test');
  assert.equal((await invited({ action: 'getMyPosts' })).ok, true, '受邀身份正常');
});

test('入口签名：不开闸时走生产路径,event 里的闸门字段一律无效', async () => {
  const { db } = createDb();
  const production = loadEntry(db, 'owner-test', null);
  const result = await production({
    action: 'getMyPosts',
    __gate: { enabled: true, allowlist: ['owner-test'] },
    gate: { enabled: true, allowlist: ['owner-test'] },
  });
  assert.equal(result.ok, false, '生产路径只读服务端配置');
  assert.equal(result.failureClass, 'forbidden');
});
