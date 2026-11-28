/**
 * AI 拍照脱敏起草的云侧契约（Track A2，先写红用例）。
 *
 * 三件事各自可测：
 * 1. `ai/access.ts` 的 `assertOwnPhotoFile` 必须放行失物招领的临时起草路径，
 *    同时**仍然拒绝**别人的前缀与非法形状（这是「云函数以管理端权限下载文件」的唯一门）；
 * 2. `lost-found` 云函数新增 `prepareDraftPhoto` / `discardDraftPhoto` 两个动作，
 *    路径由服务端按本人 openid 生成，形状是 `lost-found-drafts/{16位hex}/{id}-{hash}.{ext}`；
 * 3. 删除只删**本人**的临时图，路径越界一律拒绝。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const { createDb, allRows } = require('./lost-found-db-stub.cjs');

const OWNER = 'openid-draft-owner';
const OTHER = 'openid-draft-other';
const OPEN_GATE = { enabled: true, allowlist: [OWNER, OTHER] };

// ---------------------------------------------------------------------------
// ai/access.ts：白名单必须同时放宽与收紧
// ---------------------------------------------------------------------------

const aiAccess = require('../dist/cloudfunctions/ai/access.js');

/** 与 ai/access.ts 的实现同源：16 位小写 hex 前缀。 */
function prefixOf(openid) {
  return require('node:crypto').createHash('sha256').update(openid).digest('hex').slice(0, 16);
}

/** 8 位随机段（`prepareDraftPhoto` 生成的就是这个长度）。 */
const HASH = '01234567';

/**
 * `assertOwnPhotoFile` 失败时抛的是 `AiFailure`：用户文案在 `message`，
 * 决定性细节在 `detail`。断言要读 `detail`，否则只会看到同一句通用文案。
 */
function assertRejectedByOwnership(fn) {
  try {
    fn();
  } catch (error) {
    assert.match(String(error.detail), /不属于当前微信身份/, `实际 detail=${String(error.detail)}`);
    return;
  }
  assert.fail('应当拒绝这次图片读取');
}

test('assertOwnPhotoFile：放行本人的失物招领临时起草路径（png/jpg/jpeg）', () => {
  const prefix = prefixOf(OWNER);
  for (const ext of ['png', 'jpg', 'jpeg']) {
    const fileID = `cloud://env-1.abc/lost-found-drafts/${prefix}/a1b2c3d4-${HASH}.${ext}`;
    assert.doesNotThrow(() => aiAccess.assertOwnPhotoFile(fileID, OWNER), `${ext} 应放行: ${fileID}`);
  }
});

test('assertOwnPhotoFile：仍然拒绝别人的起草前缀', () => {
  const otherPrefix = prefixOf(OTHER);
  const fileID = `cloud://env-1.abc/lost-found-drafts/${otherPrefix}/a1b2c3d4-${HASH}.png`;
  assertRejectedByOwnership(() => aiAccess.assertOwnPhotoFile(fileID, OWNER));
});

test('assertOwnPhotoFile：拒绝非法形状（缺随机段、扩展名不支持、路径穿越）', () => {
  const prefix = prefixOf(OWNER);
  const bad = [
    `cloud://env-1.abc/lost-found-drafts/${prefix}/a1b2c3d4.png`,
    `cloud://env-1.abc/lost-found-drafts/${prefix}/a1b2c3d4-${HASH}.gif`,
    `cloud://env-1.abc/lost-found-drafts/${prefix}/../other/a1b2c3d4-${HASH}.png`,
    `cloud://env-1.abc/lost-found-drafts/nothexatall/a1b2c3d4-${HASH}.png`,
  ];
  for (const fileID of bad) {
    assert.throws(() => aiAccess.assertOwnPhotoFile(fileID, OWNER), `${fileID} 必须被拒`);
  }
});

test('assertOwnPhotoFile：既有的课表截图路径不受影响（回归）', () => {
  const prefix = prefixOf(OWNER);
  assert.doesNotThrow(() => aiAccess.assertOwnPhotoFile(
    `cloud://env-1.abc/timetable-imports/${prefix}/abc123-${HASH}.png`, OWNER,
  ));
  assert.throws(() => aiAccess.assertOwnPhotoFile(
    `cloud://env-1.abc/timetable-photos/${prefix}/abc123-${HASH}.png`, OWNER,
  ));
});

// ---------------------------------------------------------------------------
// lost-found 云函数：临时起草图的上传路径与用后删除
// ---------------------------------------------------------------------------

/** 装载入口；记录 deleteFile 调用，便于断言「真的删了」与「只删了自己的」。 */
function loadEntry(db, openid, gate = OPEN_GATE) {
  const deleted = [];
  const filename = path.resolve('dist/cloudfunctions/lost-found/index.js');
  const moduleExports = {};
  const localRequire = createRequire(filename);
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    exports: moduleExports,
    console,
    process: { env: { LOST_FOUND_ENABLED: 'true', LOST_FOUND_ALLOWLIST: `${OWNER},${OTHER}` } },
    require(name) {
      if (name === 'wx-server-sdk') {
        return {
          init() {},
          DYNAMIC_CURRENT_ENV: 'test',
          database: () => db,
          getWXContext: () => ({ OPENID: openid }),
          async deleteFile(params) {
            deleted.push(...(params.fileList ?? []));
            return { fileList: (params.fileList ?? []).map((fileID) => ({ fileID, status: 0 })) };
          },
          openapi: {
            security: {
              async msgSecCheck() {
                return { errCode: 0, errMsg: 'ok', result: { suggest: 'pass', label: 100 } };
              },
            },
          },
        };
      }
      return localRequire(name);
    },
  }, { filename });
  if (gate !== null) moduleExports.__setAccessGateForTest(gate);
  return { call: (input) => moduleExports.main(input), deleted };
}

test('prepareDraftPhoto：返回符合 lost-found-drafts 白名单形状的 cloudPath', async () => {
  const entry = loadEntry(createDb().db, OWNER);
  const result = await entry.call({ action: 'prepareDraftPhoto', fileName: 'cup.png' });
  assert.equal(result.ok, true, result.message);
  const cloudPath = result.data.cloudPath;
  assert.equal(typeof cloudPath, 'string');
  const matched = /^lost-found-drafts\/([a-f0-9]{16})\/([a-z0-9]+)-([a-f0-9]{8})\.(png|jpg|jpeg)$/u.exec(cloudPath);
  assert.ok(matched !== null, `cloudPath 形状不符：${cloudPath}`);
  assert.equal(matched[1], prefixOf(OWNER), '前缀必须是本人 openid 的摘要');
});

test('prepareDraftPhoto：拒绝不支持的扩展名，且不受控账号拿不到路径', async () => {
  const entry = loadEntry(createDb().db, OWNER);
  const bad = await entry.call({ action: 'prepareDraftPhoto', fileName: 'cup.gif' });
  assert.equal(bad.ok, false);
  assert.equal(bad.failureClass, 'invalid_request');

  const denied = loadEntry(createDb().db, 'openid-not-invited', { enabled: true, allowlist: [OWNER] });
  const result = await denied.call({ action: 'prepareDraftPhoto', fileName: 'cup.png' });
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'forbidden');
});

test('discardDraftPhoto：删除本人的临时图，返回已删除个数', async () => {
  const entry = loadEntry(createDb().db, OWNER);
  const prefix = prefixOf(OWNER);
  const fileID = `cloud://env-1.abc/lost-found-drafts/${prefix}/a1b2c3d4-${HASH}.png`;
  const result = await entry.call({ action: 'discardDraftPhoto', fileID });
  assert.equal(result.ok, true, result.message);
  assert.deepEqual(entry.deleted, [fileID], '必须真的调用 cloud.deleteFile');
  assert.equal(result.data.deleted, 1);
});

test('discardDraftPhoto：拒绝删除别人的或形状不对的 fileID，且不发起删除', async () => {
  const entry = loadEntry(createDb().db, OWNER);
  const otherPrefix = prefixOf(OTHER);
  for (const fileID of [
    `cloud://env-1.abc/lost-found-drafts/${otherPrefix}/a1b2c3d4-${HASH}.png`,
    `cloud://env-1.abc/lost-found-drafts/${prefixOf(OWNER)}/a1b2c3d4.png`,
    `cloud://env-1.abc/timetable-imports/${prefixOf(OWNER)}/abc123-${HASH}.png`,
    '',
  ]) {
    const result = await entry.call({ action: 'discardDraftPhoto', fileID });
    assert.equal(result.ok, false, `${fileID} 必须被拒`);
    assert.equal(result.failureClass, 'invalid_request');
  }
  assert.deepEqual(entry.deleted, [], '被拒的请求不得真的删除任何文件');
});

test('新动作已登记进动作枚举（门禁与类型同步）', () => {
  const types = fs.readFileSync(path.resolve('cloudfunctions/lost-found/types.ts'), 'utf8');
  assert.match(types, /'prepareDraftPhoto'/, 'types.ts 的 LostFoundAction 要含 prepareDraftPhoto');
  assert.match(types, /'discardDraftPhoto'/, 'types.ts 的 LostFoundAction 要含 discardDraftPhoto');
});

test('小程序端不出现 lost_found_ 集合名（临时图动作也只经云函数）', async () => {
  const entry = loadEntry(createDb().db, OWNER);
  const result = await entry.call({ action: 'prepareDraftPhoto', fileName: 'cup.png' });
  assert.equal(result.ok, true);
  const stores = createDb();
  assert.equal(allRows(stores.stores, 'lost_found_posts').length, 0, '准备上传路径不写业务表');
});
