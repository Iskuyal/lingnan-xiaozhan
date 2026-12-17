/**
 * 深色模式适配、本机数据备份与广清双校区/考试周体验回归测试（先红后绿）。
 * 覆盖：
 * 1) theme.json、app.json 双行追加、styles/ui.wxss 深色令牌 WCAG 2.1 AA 对比度与 .u2-lite 流畅降级；
 * 2) services/backup.ts 导出、白名单校验、坏 JSON/版本/校验码拒绝、未知键过滤、合并/覆盖与失败原子回滚；
 * 3) data/campus-directory.ts 广清双校区过滤、来源 URL 与核查日强制校验、偏好持久化；
 * 4) pages/goals/exams.ts 考试周考场速记卡校验/排序/置顶，以及 pages/campus、pages/goals、pages/calendar 页面交互。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function relativeLuminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function createHarness(options = {}) {
  const store = new Map(options.seed || []);
  const calls = {
    toast: [],
    modal: [],
    navigate: [],
    clipboard: [],
    phone: [],
    cloud: [],
    navTitle: [],
  };
  let setWriteCount = 0;
  let removeWriteCount = 0;
  globalThis.wx = {
    getStorageSync: (k) => (store.has(k) ? store.get(k) : ''),
    setStorageSync: (k, v) => {
      setWriteCount += 1;
      if (options.failSetOn && options.failSetOn(setWriteCount, k, v)) {
        throw new Error(`simulated setStorageSync failure on ${k}`);
      }
      store.set(k, v);
    },
    removeStorageSync: (k) => {
      removeWriteCount += 1;
      if (options.failRemoveOn && options.failRemoveOn(removeWriteCount, k)) {
        throw new Error(`simulated removeStorageSync failure on ${k}`);
      }
      store.delete(k);
    },
    showToast: (opts) => { calls.toast.push(opts.title); },
    showModal: (opts) => {
      calls.modal.push(opts);
      if (opts.success) opts.success({ confirm: options.modalConfirm !== false });
    },
    navigateTo: (opts) => { calls.navigate.push(opts.url); },
    navigateBack: () => {},
    switchTab: (opts) => { if (opts.success) opts.success(); },
    setClipboardData: (opts) => { calls.clipboard.push(opts.data); if (opts.success) opts.success(); },
    makePhoneCall: (opts) => { calls.phone.push(opts.phoneNumber); if (opts.success) opts.success(); },
    setNavigationBarTitle: (opts) => { calls.navTitle.push(opts.title); },
    cloud: {
      callFunction: (req) => {
        calls.cloud.push(req);
        return Promise.resolve({ result: { ok: true, items: [], data: { posts: [], total: 0 } } });
      },
    },
  };
  let captured = null;
  globalThis.Page = (def) => {
    captured = {
      ...def,
      data: JSON.parse(JSON.stringify(def.data)),
      setData(patch) { Object.assign(this.data, patch); },
    };
  };
  globalThis.getCurrentPages = () => [{}];
  return {
    store,
    calls,
    loadFresh(relPath) {
      const full = path.resolve(relPath);
      delete require.cache[full];
      return require(full);
    },
    loadPage(relPath) {
      const full = path.resolve(relPath);
      delete require.cache[full];
      captured = null;
      require(full);
      return captured;
    },
    cleanup() {
      delete globalThis.Page;
      delete globalThis.wx;
      delete globalThis.getCurrentPages;
    },
  };
}

// ---------------------------------------------------------------------------
// 1. 深色模式 theme.json、app.json、令牌 AA 对比度与 .u2-lite 流畅降级
// ---------------------------------------------------------------------------

test('theme.json 与 app.json 深色配置结构完整且保留既定浅色门禁', () => {
  const themePath = path.resolve('miniprogram/theme.json');
  assert.ok(fs.existsSync(themePath), '缺少 miniprogram/theme.json');
  const theme = JSON.parse(fs.readFileSync(themePath, 'utf8'));
  assert.ok(theme.light && typeof theme.light === 'object', 'theme.json 缺少 light 配置');
  assert.ok(theme.dark && typeof theme.dark === 'object', 'theme.json 缺少 dark 配置');

  const requiredKeys = [
    'navBgColor',
    'navTxtStyle',
    'bgColor',
    'bgTxtStyle',
    'tabFontColor',
    'tabSelectedColor',
    'tabBgColor',
    'tabBorderStyle',
  ];
  assert.deepEqual(Object.keys(theme.light).sort(), [...requiredKeys].sort());
  assert.deepEqual(Object.keys(theme.dark).sort(), [...requiredKeys].sort());
  assert.equal(theme.light.navTxtStyle, 'black');
  assert.equal(theme.dark.navTxtStyle, 'white');
  assert.equal(theme.light.bgTxtStyle, 'dark');
  assert.equal(theme.dark.bgTxtStyle, 'light');
  assert.notEqual(theme.light.navBgColor, theme.dark.navBgColor);
  assert.notEqual(theme.light.tabBgColor, theme.dark.tabBgColor);
  assert.ok(contrastRatio(theme.dark.tabFontColor, theme.dark.tabBgColor) >= 4.5, '深色底栏未选中文字对比度须 >= 4.5:1');
  assert.ok(contrastRatio(theme.dark.tabSelectedColor, theme.dark.tabBgColor) >= 4.5, '深色底栏选中文字对比度须 >= 4.5:1');

  const appJson = JSON.parse(fs.readFileSync(path.resolve('miniprogram/app.json'), 'utf8'));
  assert.equal(appJson.darkmode, true, 'app.json 必须追加 darkmode: true');
  assert.equal(appJson.themeLocation, 'theme.json', 'app.json 必须追加 themeLocation: theme.json');
});

test('styles/ui.wxss 深色令牌满足 WCAG 2.1 AA 对比度且不污染 app.wxss 浅色定义', () => {
  const appWxss = fs.readFileSync(path.resolve('miniprogram/app.wxss'), 'utf8');
  assert.equal(appWxss.includes('prefers-color-scheme: dark'), false, '深色令牌不得写入 app.wxss 以免覆盖浅色正则扫描');

  const uiWxss = fs.readFileSync(path.resolve('miniprogram/styles/ui.wxss'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const darkStart = uiWxss.indexOf('@media (prefers-color-scheme: dark)');
  assert.ok(darkStart >= 0, 'styles/ui.wxss 必须包含 @media (prefers-color-scheme: dark)');
  const darkSection = uiWxss.slice(darkStart);

  const pageMatch = darkSection.match(/page\s*\{([^}]+)\}/);
  assert.ok(pageMatch !== null, '深色媒体查询内必须覆写 page 令牌');
  const darkTokens = new Map();
  for (const [, name, rawVal] of pageMatch[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const val = rawVal.replace(/\s*!important\s*$/i, '').trim();
    darkTokens.set(name, val);
    assert.match(rawVal, /!important\s*$/i, `深色令牌 ${name} 需带 !important 以覆盖 app.wxss 源顺序`);
  }

  for (const token of [
    '--canvas', '--surface', '--surface-alt', '--fill', '--divider',
    '--text', '--text-2', '--text-3', '--icon-muted',
    '--brand', '--brand-soft', '--ai', '--ai-soft',
    '--success', '--success-soft', '--warn', '--warn-soft',
    '--glass-bg', '--glass-bg-strong', '--glass-edge', '--glass-line',
    '--glass-tinted-bg', '--glass-track',
  ]) {
    assert.ok(darkTokens.has(token), `深色模式缺少令牌 ${token}`);
  }

  const aaPairs = [
    ['--text', '--surface'],
    ['--text', '--canvas'],
    ['--text', '--surface-alt'],
    ['--text-2', '--surface'],
    ['--text-2', '--canvas'],
    ['--text-3', '--surface'],
    ['--text-3', '--canvas'],
    ['--brand', '--surface'],
    ['--brand', '--brand-soft'],
    ['--ai', '--surface'],
    ['--ai', '--ai-soft'],
    ['--success', '--surface'],
    ['--success', '--success-soft'],
    ['--warn', '--surface'],
    ['--warn', '--warn-soft'],
  ];
  for (const [fg, bg] of aaPairs) {
    const ratio = contrastRatio(darkTokens.get(fg), darkTokens.get(bg));
    assert.ok(ratio >= 4.5, `深色 ${fg}(${darkTokens.get(fg)}) on ${bg}(${darkTokens.get(bg)}) 对比度 ${ratio.toFixed(2)}:1 低于 AA 4.5:1`);
  }
  assert.ok(contrastRatio(darkTokens.get('--icon-muted'), darkTokens.get('--surface')) >= 3.0, '深色图标色对比度须 >= 3:1');

  // 深色下红底主按钮与工具箱按钮/绩点卡必须保持白字且深红底 >= 4.5:1
  assert.match(darkSection, /\.u2-btn-primary[\s\S]*?color:\s*#ffffff/i);
  assert.match(darkSection, /\.lg-dialog-confirm[\s\S]*?color:\s*#ffffff/i);
  const addBtnMatch = darkSection.match(/\.tt-add-btn[\s\S]*?background:\s*(#[0-9a-f]{6})\s*!important;\s*color:\s*#ffffff/i);
  assert.ok(addBtnMatch !== null, '深色模式必须覆写 .tt-add-btn 为深红底白字');
  assert.ok(contrastRatio('#ffffff', addBtnMatch[1]) >= 4.5, `深色 .tt-add-btn 白字在 ${addBtnMatch[1]} 上对比度须 >= 4.5:1`);
  const gpaHeroMatch = darkSection.match(/\.tt-gpa-hero\s*\{[\s\S]*?background:\s*linear-gradient\([^,]+,\s*(#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)\s*!important;\s*color:\s*#ffffff/i);
  assert.ok(gpaHeroMatch !== null, '深色模式必须覆写 .tt-gpa-hero 渐变底为深红白字');
  assert.ok(contrastRatio('#ffffff', gpaHeroMatch[1]) >= 4.5 && contrastRatio('#ffffff', gpaHeroMatch[2]) >= 4.5, '深色 .tt-gpa-hero 渐变两端与白字对比度须 >= 4.5:1');

  // 手动省电流畅模式 .u2-lite 规则
  assert.ok(uiWxss.includes('.u2-lite'), 'styles/ui.wxss 必须定义 .u2-lite 省电流畅模式');
  assert.ok(uiWxss.includes('.u2-lite .tt-seg'), '.u2-lite 必须覆盖 .tt-seg 分段器');
  assert.match(uiWxss, /\.u2-lite[\s\S]*?backdrop-filter:\s*none\s*!important/i);
  assert.match(uiWxss, /\.u2-lite[\s\S]*?transition-duration:\s*0s\s*!important/i);
});

test('核心主入口与目标/校历/工具箱等 10 个页面均在根容器绑定 liteMode 流畅模式 class', () => {
  const pages = [
    'miniprogram/pages/home/index.wxml',
    'miniprogram/pages/timetable/index.wxml',
    'miniprogram/pages/timetable/tools/index.wxml',
    'miniprogram/pages/study/index.wxml',
    'miniprogram/pages/campus/index.wxml',
    'miniprogram/pages/campus/ai-trust/index.wxml',
    'miniprogram/pages/goals/index.wxml',
    'miniprogram/pages/goals/edit/index.wxml',
    'miniprogram/pages/goals/plan/index.wxml',
    'miniprogram/pages/calendar/index.wxml',
  ];
  for (const rel of pages) {
    const wxml = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.match(wxml, /liteMode\s*\?\s*'u2-lite'\s*:\s*''/, `${rel} 根容器必须绑定 liteMode 流畅模式 class`);
  }
});

// ---------------------------------------------------------------------------
// 2. 本机数据备份与换机恢复（services/backup.ts）
// ---------------------------------------------------------------------------

test('backup.ts：只导出白名单本机键，严格排除临时键与未知键', () => {
  const h = createHarness({
    seed: [
      ['goal-days/v1', JSON.stringify([{ id: 'g1', name: '四级', date: '2026-12-20', countToday: false, createdAt: 100, updatedAt: 100 }])],
      ['study-focus/v1', JSON.stringify([{ id: 'f1', date: '2026-12-17', minutes: 25, blockId: '', topic: '复习', finishedAt: 200 }])],
      ['defense-history/v1', JSON.stringify([{ id: 'd1', kind: 'custom', title: '岭南小栈', summary: '三轮', contentText: '稿', savedAt: 300, createdAtText: '12-17 10:00' }])],
      ['exam-cards/v1', JSON.stringify([{ id: 'e1', subject: '数据库', date: '2026-12-21', timeSlot: '09:00-11:00', room: '博雅楼 B201', seat: '12', createdAt: 400, updatedAt: 400 }])],
      ['campus-pref/v1', 'qingyuan'],
      ['ui-lite-mode/v1', '1'],
      // 以下三个临时键与未知键必须被排除
      ['lingnan/ui-timetable-intent/v1', { id: 'i1', createdAt: Date.now(), intent: { kind: 'notice' } }],
      ['timetable-demo-mode/v1', '1'],
      ['departments-qa-dismissed', true],
      ['evil-extra-key', 'should-not-export'],
    ],
  });
  try {
    const backup = h.loadFresh('dist/services/backup.js');
    const raw = backup.exportLocalBackup(Date.parse('2026-12-17T11:30:00Z'));
    const parsed = backup.parseAndValidateBackup(raw);
    assert.equal(parsed.ok, true, parsed.error);
    assert.equal(parsed.payload.schemaVersion, 1);
    assert.equal(parsed.payload.exportedAt, '2026-12-17T11:30:00.000Z');
    assert.equal(typeof parsed.payload.checksum, 'string');
    assert.ok(parsed.payload.checksum.length >= 8);

    const keys = Object.keys(parsed.payload.data);
    assert.equal(keys.includes('lingnan/ui-timetable-intent/v1'), false);
    assert.equal(keys.includes('timetable-demo-mode/v1'), false);
    assert.equal(keys.includes('departments-qa-dismissed'), false);
    assert.equal(keys.includes('evil-extra-key'), false);

    assert.equal(parsed.preview.goals, 1);
    assert.equal(parsed.preview.focusSessions, 1);
    assert.equal(parsed.preview.defenseHistory, 1);
    assert.equal(parsed.preview.examCards, 1);
    assert.equal(parsed.preview.hasStudyPlan, false);
    assert.equal(parsed.preview.prefsCount, 2);
  } finally {
    h.cleanup();
  }
});

test('backup.ts：拒绝坏 JSON、版本不兼容、损坏校验码，并过滤未知键', () => {
  const h = createHarness();
  try {
    const backup = h.loadFresh('dist/services/backup.js');
    assert.equal(backup.parseAndValidateBackup('').ok, false);
    assert.equal(backup.parseAndValidateBackup('{not json').ok, false);
    assert.equal(backup.parseAndValidateBackup('[]').ok, false);

    const validRaw = backup.exportLocalBackup(Date.parse('2026-12-17T11:30:00Z'));
    const obj = JSON.parse(validRaw);

    assert.equal(backup.parseAndValidateBackup(JSON.stringify({ ...obj, schemaVersion: 2 })).ok, false, '不兼容版本必须拒绝');
    assert.equal(backup.parseAndValidateBackup(JSON.stringify({ ...obj, checksum: 'fnv1a-00000000' })).ok, false, '校验码不匹配必须拒绝');

    // 篡改 data 但保留旧校验码必须拒绝
    const tampered = { ...obj, data: { ...obj.data, 'campus-pref/v1': 'qingyuan' } };
    assert.equal(backup.parseAndValidateBackup(JSON.stringify(tampered)).ok, false, '篡改数据必须拒绝');

    // 带合法校验码但混入未知键时，必须过滤掉未知键并记录 ignoredKeys
    const withUnknownData = { ...obj.data, 'campus-pref/v1': 'qingyuan', 'unknown/v9': 'drop-me', '__proto__': {} };
    const checksum = backup.computeBackupChecksum(withUnknownData);
    const filtered = backup.parseAndValidateBackup(JSON.stringify({
      schemaVersion: 1,
      exportedAt: obj.exportedAt,
      checksum,
      data: withUnknownData,
    }));
    assert.equal(filtered.ok, true);
    assert.equal(Object.prototype.hasOwnProperty.call(filtered.payload.data, 'unknown/v9'), false, '未知键必须被过滤');
    assert.ok(filtered.ignoredKeys.includes('unknown/v9'));
    assert.equal(filtered.payload.data['campus-pref/v1'], 'qingyuan');
  } finally {
    h.cleanup();
  }
});

test('backup.ts：合并与覆盖模式正确，且写入中途失败时原子回滚', () => {
  const existingGoals = [{ id: 'g1', name: '旧目标', date: '2026-12-20', countToday: false, createdAt: 10, updatedAt: 10 }];
  const incomingGoals = [
    { id: 'g1', name: '更新后目标', date: '2026-12-22', countToday: false, createdAt: 10, updatedAt: 50 },
    { id: 'g2', name: '新目标', date: '2026-12-25', countToday: true, createdAt: 20, updatedAt: 20 },
  ];
  const h = createHarness({
    seed: [
      ['goal-days/v1', JSON.stringify(existingGoals)],
      ['campus-pref/v1', 'guangzhou'],
      ['timetable-demo-mode/v1', '1'],
    ],
  });
  let payload;
  try {
    const backup = h.loadFresh('dist/services/backup.js');
    const data = {
      'goal-days/v1': JSON.stringify(incomingGoals),
      'exam-cards/v1': JSON.stringify([{ id: 'e1', subject: '英语', date: '2026-12-23', timeSlot: '09:00-11:00', room: 'A101', seat: '05', createdAt: 1, updatedAt: 1 }]),
    };
    const raw = JSON.stringify({ schemaVersion: 1, exportedAt: '2026-12-17T00:00:00.000Z', checksum: backup.computeBackupChecksum(data), data });
    payload = backup.parseAndValidateBackup(raw).payload;

    // 合并模式：保留未出现在备份中的 campus-pref，按 id 更新 g1 并新增 g2、e1
    const merged = backup.applyLocalBackup(payload, 'merge');
    assert.equal(merged.ok, true, merged.error);
    const afterMergeGoals = JSON.parse(h.store.get('goal-days/v1'));
    assert.equal(afterMergeGoals.length, 2);
    assert.equal(afterMergeGoals.find((g) => g.id === 'g1').name, '更新后目标');
    assert.equal(h.store.get('campus-pref/v1'), 'guangzhou', '合并模式保留原有偏好');
    assert.equal(JSON.parse(h.store.get('exam-cards/v1')).length, 1);

    // 覆盖模式：清空备份中未包含的白名单键，但不碰非白名单键
    const overwritten = backup.applyLocalBackup(payload, 'overwrite');
    assert.equal(overwritten.ok, true, overwritten.error);
    assert.equal(h.store.has('campus-pref/v1'), false, '覆盖模式应移除备份中缺失的白名单键');
    assert.equal(h.store.get('timetable-demo-mode/v1'), '1', '覆盖模式不得触碰非白名单键');
  } finally {
    h.cleanup();
  }

  // 原子回滚：第 2 次 setStorageSync 抛错，必须完整回滚所有已写键
  const originalGoalJson = JSON.stringify(existingGoals);
  let tripped = false;
  const hFail = createHarness({
    seed: [
      ['goal-days/v1', originalGoalJson],
      ['campus-pref/v1', 'guangzhou'],
    ],
    failSetOn: (count) => {
      if (count === 2 && !tripped) {
        tripped = true;
        return true;
      }
      return false;
    },
  });
  try {
    const backup = hFail.loadFresh('dist/services/backup.js');
    const res = backup.applyLocalBackup(payload, 'overwrite');
    assert.equal(res.ok, false);
    assert.equal(hFail.store.get('goal-days/v1'), originalGoalJson, '失败后原有目标日必须完整回滚');
    assert.equal(hFail.store.get('campus-pref/v1'), 'guangzhou', '失败后原有偏好必须完整回滚');
    assert.equal(hFail.store.has('exam-cards/v1'), false, '失败后原本不存在的新键不得残留');
  } finally {
    hFail.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 3. 广清双校区切换器与公开可核实校园生活黄页
// ---------------------------------------------------------------------------

test('campus-directory.ts：所有条目含合法来源与核查日，按校区过滤准确且偏好可持久化', () => {
  const h = createHarness();
  try {
    const dir = h.loadFresh('dist/data/campus-directory.js');
    assert.ok(dir.CAMPUS_DIRECTORY.length >= 8, '应包含已核实校区办公室、热线与官方入口');
    for (const item of dir.CAMPUS_DIRECTORY) {
      assert.ok(['guangzhou', 'qingyuan', 'all'].includes(item.campus), `${item.id} 校区非法`);
      assert.match(item.sourceUrl, /^https:\/\//, `${item.id} 必须使用 https 官方来源`);
      assert.match(item.verifiedAt, /^\d{4}-\d{2}-\d{2}$/, `${item.id} 核查日格式须为 YYYY-MM-DD`);
      assert.ok(item.sourceLabel.trim() !== '', `${item.id} 缺少来源说明`);
      assert.ok(item.hours.includes('以学校最新通知为准') || item.hours.includes('待核实'), `${item.id} 未核实开放时间不得编造`);
    }

    const gz = dir.filterDirectoryByCampus('guangzhou');
    const qy = dir.filterDirectoryByCampus('qingyuan');
    assert.ok(gz.every((item) => item.campus === 'guangzhou' || item.campus === 'all'));
    assert.ok(qy.every((item) => item.campus === 'qingyuan' || item.campus === 'all'));
    assert.ok(gz.some((item) => item.phone === '020-22305733'));
    assert.equal(gz.some((item) => item.phone === '0763-3918528'), false);
    assert.ok(qy.some((item) => item.phone === '0763-3918528'));
    assert.equal(qy.some((item) => item.phone === '020-22305733'), false);

    assert.equal(dir.loadCampusPref(), 'guangzhou');
    dir.saveCampusPref('qingyuan');
    assert.equal(dir.loadCampusPref(), 'qingyuan');

    assert.equal(dir.loadLiteMode(), false);
    dir.saveLiteMode(true);
    assert.equal(dir.loadLiteMode(), true);
    dir.saveLiteMode(false);
    assert.equal(dir.loadLiteMode(), false);
  } finally {
    h.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 4. 考试周考场速记卡与高职高频考证模板
// ---------------------------------------------------------------------------

test('exams.ts：考场速记卡校验、排序与置顶即将开考场次正确', () => {
  const h = createHarness();
  try {
    const exams = h.loadFresh('dist/pages/goals/exams.js');
    assert.notEqual(exams.validateExamInput({ subject: '', date: '2026-12-20', timeSlot: '09:00-11:00', room: 'B201', seat: '1' }), '');
    assert.notEqual(exams.validateExamInput({ subject: '英语', date: '2026-02-30', timeSlot: '09:00-11:00', room: 'B201', seat: '1' }), '');
    assert.notEqual(exams.validateExamInput({ subject: '英语', date: '2026-12-20', timeSlot: '09:00-11:00', room: '', seat: '1' }), '');
    assert.equal(exams.validateExamInput({ subject: '英语', date: '2026-12-20', timeSlot: '09:00-11:00', room: 'B201', seat: '1' }), '');

    exams.addExamCard({ subject: '数据库', date: '2026-12-21', timeSlot: '14:30-16:30', room: '崇礼楼 304', seat: '09' }, 100);
    exams.addExamCard({ subject: '高数', date: '2026-12-19', timeSlot: '09:00-11:00', room: '博雅楼 B602', seat: '18' }, 101);
    exams.addExamCard({ subject: '思修', date: '2026-12-15', timeSlot: '09:00-11:00', room: '博雅楼 B101', seat: '12' }, 102);
    exams.addExamCard({ subject: '英语', date: '2026-12-19', timeSlot: '14:00-16:00', room: '博雅楼 A205', seat: '27' }, 103);

    const view = exams.buildExamView(exams.loadExamCards(), '2026-12-17');
    assert.equal(view.nextExam.subject, '高数', '应置顶最早即将开考且时段更靠前的场次');
    assert.equal(view.nextExam.days, 2);
    assert.deepEqual(view.upcoming.map((e) => e.subject), ['高数', '英语', '数据库']);
    assert.deepEqual(view.ended.map((e) => e.subject), ['思修']);

    // 不污染 goal-days/v1
    assert.equal(h.store.has('goal-days/v1'), false);

    exams.removeExamCard(view.nextExam.id);
    const after = exams.buildExamView(exams.loadExamCards(), '2026-12-17');
    assert.equal(after.nextExam.subject, '英语');
  } finally {
    h.cleanup();
  }
});

test('calendar 页面：高职高频考证模板覆盖 6 类、不编造 2027 日期、一键带名称跳新建目标日', () => {
  const h = createHarness();
  try {
    const page = h.loadPage('dist/pages/calendar/index.js');
    page.onLoad({ today: '2026-12-17' });
    assert.equal(page.data.certTemplates.length, 6, '应提供 6 类高职高频考证模板');
    const serialized = JSON.stringify(page.data.certTemplates);
    assert.equal(/2027-\d{2}-\d{2}/.test(serialized), false, '不得编造 2027 年具体考试日期');
    for (const kw of ['专升本', 'A/B 级', '四、六级', '计算机', '普通话', '1+X']) {
      assert.ok(serialized.includes(kw), `考证模板应包含 ${kw}`);
    }

    const first = page.data.certTemplates[0];
    page.onAddCertTemplate({ currentTarget: { dataset: { name: first.goalName } } });
    assert.equal(h.calls.navigate.at(-1), `/pages/goals/edit/index?name=${encodeURIComponent(first.goalName)}`);
  } finally {
    h.cleanup();
  }
});

test('campus 页面：双校区切换、拨号前确认、省电流畅模式切换与备份抽屉校验流程', async () => {
  const h = createHarness({
    seed: [
      ['goal-days/v1', JSON.stringify([{ id: 'g1', name: '考试', date: '2026-12-20', countToday: false, createdAt: 1, updatedAt: 1 }])],
    ],
  });
  try {
    const page = h.loadPage('dist/pages/campus/index.js');
    await page.onLoad();
    assert.equal(page.data.campus, 'guangzhou');
    assert.equal(page.data.liteMode, false);

    page.onPickCampus({ currentTarget: { dataset: { campus: 'qingyuan' } } });
    assert.equal(page.data.campus, 'qingyuan');
    assert.ok(page.data.directory.some((item) => item.phone === '0763-3918528'));

    page.onToggleLiteMode();
    assert.equal(page.data.liteMode, true);
    assert.equal(h.store.get('ui-lite-mode/v1'), '1');

    page.onCallPhone({ currentTarget: { dataset: { phone: '0763-3918528', name: '清远校区办公室' } } });
    assert.equal(h.calls.modal.length, 1, '拨号前必须弹窗确认');
    assert.deepEqual(h.calls.phone, ['0763-3918528']);

    page.onOpenBackup();
    assert.equal(page.data.backupOpen, true);
    assert.equal(page.data.backupStats.goals, 1);

    page.onExportBackup();
    assert.equal(h.calls.clipboard.length, 1);
    const exported = h.calls.clipboard[0];

    page.onBackupInput({ detail: { value: exported } });
    page.onPreviewBackup();
    assert.equal(page.data.backupError, '');
    assert.equal(page.data.backupPreview.goals, 1);
    page.onCloseBackup();
    assert.equal(page.data.backupOpen, false);
  } finally {
    h.cleanup();
  }
});

test('backup.ts：支持课程本机随手记 ln_timetable_course_notes_v1 导出、校验、合并、覆盖与回滚', () => {
  const KEY = 'ln_timetable_course_notes_v1';
  const existing = {
    c1: {
      absenceCount: 1,
      todos: [
        { id: 't1', title: '实验一', dueDate: '2026-12-18', done: false, createdAt: 10 },
        { id: 't2', title: '仅本地', dueDate: '', done: false, createdAt: 11 },
      ],
    },
    c2: { absenceCount: 2, todos: [] },
  };
  const incoming = {
    c1: {
      absenceCount: 3,
      todos: [
        { id: 't1', title: '实验一', dueDate: '2026-12-18', done: true, createdAt: 10 },
        { id: 't3', title: '来自旧机', dueDate: '2026-12-22', done: false, createdAt: 20 },
      ],
    },
    c3: { absenceCount: 0, todos: [{ id: 't4', title: '预习', dueDate: '', done: false, createdAt: 30 }] },
  };

  const h = createHarness({ seed: [[KEY, JSON.stringify(existing)]] });
  let incomingPayload;
  let emptyPayload;
  try {
    const backup = h.loadFresh('dist/services/backup.js');
    assert.ok(backup.BACKUP_ALLOWED_KEYS.includes(KEY));

    const exported = backup.parseAndValidateBackup(backup.exportLocalBackup(1000));
    assert.equal(exported.ok, true);
    assert.equal(exported.preview.courseNotes, 2);
    assert.equal(exported.preview.totalItems, 2);

    const badData = { [KEY]: '[]' };
    const badRes = backup.parseAndValidateBackup(JSON.stringify({
      schemaVersion: 1, exportedAt: '2026-12-17T00:00:00.000Z', checksum: backup.computeBackupChecksum(badData), data: badData,
    }));
    assert.equal(badRes.ok, false);

    const inData = { [KEY]: JSON.stringify(incoming) };
    const parsedIn = backup.parseAndValidateBackup(JSON.stringify({
      schemaVersion: 1, exportedAt: '2026-12-17T00:00:00.000Z', checksum: backup.computeBackupChecksum(inData), data: inData,
    }));
    assert.equal(parsedIn.ok, true);
    assert.equal(parsedIn.preview.courseNotes, 2);
    incomingPayload = parsedIn.payload;

    const merged = backup.applyLocalBackup(incomingPayload, 'merge');
    assert.equal(merged.ok, true);
    const saved = JSON.parse(h.store.get(KEY));
    assert.equal(saved.c1.absenceCount, 3);
    assert.equal(saved.c1.todos.find((t) => t.id === 't1').done, true);
    assert.ok(saved.c1.todos.some((t) => t.id === 't2'));
    assert.ok(saved.c1.todos.some((t) => t.id === 't3'));
    assert.equal(saved.c2.absenceCount, 2);
    assert.equal(saved.c3.todos.length, 1);

    emptyPayload = backup.parseAndValidateBackup(JSON.stringify({
      schemaVersion: 1, exportedAt: '2026-12-17T00:00:00.000Z', checksum: backup.computeBackupChecksum({}), data: {},
    })).payload;
    const overwritten = backup.applyLocalBackup(emptyPayload, 'overwrite');
    assert.equal(overwritten.ok, true);
    assert.equal(h.store.has(KEY), false);
  } finally {
    h.cleanup();
  }

  // 回滚验证：覆盖写 goal-days 后写 notes 失败 -> 原有 notes 保留
  let tripped = false;
  const orig = JSON.stringify(existing);
  const hFail = createHarness({
    seed: [[KEY, orig]],
    failSetOn: (_count, key) => {
      if (key === KEY && !tripped) {
        tripped = true;
        return true;
      }
      return false;
    },
  });
  try {
    const backup = hFail.loadFresh('dist/services/backup.js');
    const res = backup.applyLocalBackup(incomingPayload, 'overwrite');
    assert.equal(res.ok, false);
    assert.equal(hFail.store.get(KEY), orig);
  } finally {
    hFail.cleanup();
  }

  const campusWxml = fs.readFileSync(path.resolve('miniprogram/pages/campus/index.wxml'), 'utf8');
  assert.match(campusWxml, /backupStats\.courseNotes/);
  assert.match(campusWxml, /backupPreview\.courseNotes/);
});
