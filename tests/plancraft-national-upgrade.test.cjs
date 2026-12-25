/**
 * 国赛全量规划与数据自主增强回归测试（8 项全量能力，纯本机 0 付费 AI 云调用）：
 * 1) 学习效率看板、月度热力图、连续天数、周期环比与本机规则复盘引擎；
 * 2) 跨课程作业总览与四象限分类；
 * 3) 首页零云调用本机全文检索与快捷目标日/作业提案卡；
 * 4) 30 天本机软删除回收站（6 类数据恢复、过期自动清理、批量恢复与清空）；
 * 5) 可读学习报告导出（Markdown / 纯文本）与可选口令认证加密备份（PBKDF2 + CTR + HMAC-SHA256）；
 * 6) 轻量课堂笔记与一键转课程作业待办；
 * 7) 自定义习惯打卡、连续天数与 30 天内漏签补签（禁未来/超期）；
 * 8) 本机 AI 隐私总开关与单次课表上下文开关（关闭后严格 0 云调用）。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function createHarness(options = {}) {
  const store = new Map(options.seed || []);
  const calls = {
    toast: [],
    modal: [],
    navigate: [],
    switchTab: [],
    clipboard: [],
    cloud: [],
    shareFile: [],
  };
  globalThis.wx = {
    getStorageSync: (k) => (store.has(k) ? store.get(k) : ''),
    setStorageSync: (k, v) => { store.set(k, v); },
    removeStorageSync: (k) => { store.delete(k); },
    showToast: (opts) => { calls.toast.push(opts.title); },
    showModal: (opts) => {
      calls.modal.push(opts);
      if (opts.success) opts.success({ confirm: options.modalConfirm !== false });
    },
    navigateTo: (opts) => { calls.navigate.push(opts.url); },
    navigateBack: () => {},
    switchTab: (opts) => { calls.switchTab.push(opts.url); if (opts.success) opts.success(); },
    setClipboardData: (opts) => { calls.clipboard.push(opts.data); if (opts.success) opts.success(); },
    setNavigationBarTitle: () => {},
    cloud: {
      callFunction: (req) => {
        calls.cloud.push(req);
        return Promise.resolve({
          result: {
            ok: true,
            text: '建议优先完成本周高优先级作业。',
            courses: [],
            items: [],
            data: { posts: [], total: 0 },
            transparency: {
              month: '2026-12',
              calls: 10,
              failures: 0,
              costYuan: 0.05,
              capYuan: 50,
              warnThresholdYuan: 40,
              warn: false,
              exceeded: false,
              safetyProvider: 'openai',
              safetyFailMode: 'closed',
            },
          },
        });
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
// 1. 口令认证加密与扩展本机备份（crypto.ts + backup.ts）
// ---------------------------------------------------------------------------

test('crypto.ts 与 backup.ts：口令加密导出、错误口令/篡改拦截、解密还原新业务键', () => {
  const h = createHarness();
  try {
    const cryptoMod = h.loadFresh('dist/services/crypto.js');
    const backup = h.loadFresh('dist/services/backup.js');
    const habits = h.loadFresh('dist/services/study/habits.js');
    const notes = h.loadFresh('dist/services/study/notes.js');
    const quadrants = h.loadFresh('dist/services/study/quadrants.js');
    const privacy = h.loadFresh('dist/services/ai-privacy.js');

    assert.throws(() => cryptoMod.encryptBackupText('hello', '123'), /至少需要 4 个字符/);

    habits.addHabit({ title: '每日背词 30 个', category: 'english', startDate: '2026-12-20' }, 1000);
    notes.addClassNote({ courseId: 'c1', courseName: '高数', title: '定积分笔记', content: '1. 换元积分法\n2. 周五交作业', category: 'review' }, 2000);
    quadrants.setItemQuadrant('course-todo:c1:t1', 'q1');
    privacy.saveAiPrivacyPrefs({ enabled: false, attachTimetableContext: false, attachStudyContext: true });

    const encrypted = backup.exportEncryptedBackup('lingnan-2026', Date.parse('2026-12-24T10:00:00Z'));
    assert.equal(backup.isEncryptedBackup(encrypted), true);
    assert.equal(encrypted.includes('定积分笔记'), false, '密文不得泄漏明文笔记标题');

    // 不传口令必须提示需要解密口令
    const needPwd = backup.parseAndValidateBackup(encrypted);
    assert.equal(needPwd.ok, false);
    assert.equal(needPwd.needsPassphrase, true);

    // 错误口令必须被 HMAC 拦截
    const wrongPwd = backup.parseAndValidateBackup(encrypted, 'wrong-pass');
    assert.equal(wrongPwd.ok, false);
    assert.match(wrongPwd.error, /口令错误|篡改/);

    // 篡改密文必须被 HMAC 拦截
    const env = JSON.parse(encrypted);
    env.cipher = 'AAAA' + env.cipher.slice(4);
    const tampered = backup.parseAndValidateBackup(JSON.stringify(env), 'lingnan-2026');
    assert.equal(tampered.ok, false);

    // 正确口令解密并预览 4 类新键
    const parsed = backup.parseAndValidateBackup(encrypted, 'lingnan-2026');
    assert.equal(parsed.ok, true, parsed.error);
    assert.equal(parsed.encrypted, true);
    assert.equal(parsed.preview.habits, 1);
    assert.equal(parsed.preview.classNotes, 1);
    assert.equal(parsed.preview.quadrants, 1);
    assert.equal(parsed.preview.prefsCount, 1);

    // 清空本机后覆盖恢复并核对
    h.store.clear();
    const applied = backup.applyLocalBackup(parsed.payload, 'overwrite');
    assert.equal(applied.ok, true, applied.error);
    assert.equal(habits.loadHabits().length, 1);
    assert.equal(notes.loadClassNotes().length, 1);
    assert.equal(quadrants.loadQuadrantMap()['course-todo:c1:t1'], 'q1');
    assert.equal(privacy.loadAiPrivacyPrefs().enabled, false);
  } finally {
    h.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 2. AI 隐私总开关与单次课表上下文开关（ai-privacy.ts + ai.ts + ai-trust + timetable）
// ---------------------------------------------------------------------------

test('AI 隐私总开关：关闭后前端直接拦截付费 AI 调用（0 云调用），仅放行透明看板只读查询', async () => {
  const h = createHarness();
  try {
    const privacy = h.loadFresh('dist/services/ai-privacy.js');
    const ai = h.loadFresh('dist/services/ai.js');

    assert.equal(privacy.isAiEnabled(), true);
    privacy.saveAiPrivacyPrefs({ enabled: false, attachTimetableContext: true, attachStudyContext: true });

    const blocked = await ai.callAi(ai.chatEvent('timetable-assistant', 'sys', [{ role: 'user', text: '明天有课吗' }]));
    assert.equal(blocked.ok, false);
    assert.equal(blocked.stage, privacy.AI_PRIVACY_DISABLED_STAGE);
    assert.equal(h.calls.cloud.length, 0, '关闭全局 AI 总开关后必须严格 0 云调用');

    // 透明看板只读聚合仍允许读取
    const transparent = await ai.callAi({ action: 'transparency' });
    assert.equal(transparent.ok, true);
    assert.equal(h.calls.cloud.length, 1);
  } finally {
    h.cleanup();
  }
});

test('AI 透明页与课表助手：开关落盘且关闭携带课表上下文时 system 不包含个人课程名', async () => {
  const h = createHarness();
  try {
    const aiTrustPage = h.loadPage('dist/pages/campus/ai-trust/index.js');
    await aiTrustPage.onLoad();
    assert.equal(aiTrustPage.data.privacy.enabled, true);
    aiTrustPage.onTogglePrivacy({ currentTarget: { dataset: { key: 'attachTimetableContext' } } });
    assert.equal(aiTrustPage.data.privacy.attachTimetableContext, false);

    const ttPage = h.loadPage('dist/pages/timetable/index.js');
    ttPage.setData({
      courses: [{
        id: 'c1', name: '机密选修课名称', teacher: '张老师', location: 'B602',
        weekday: 1, startSection: 1, endSection: 2, sectionRanges: [{ start: 1, end: 2 }],
        weeks: [1], weeksRecognized: true, weekText: '1周', campus: '', siteNumber: '',
        note: '', rawText: '', source: 'manual', updatedAt: '',
      }],
      semester: '2026-2027-1',
      week: 1,
      weekOptions: [1],
      assistantAttachContext: false,
      assistantInput: '怎么合理安排复习？',
    });
    await ttPage.sendAssistant();
    const sent = h.calls.cloud.find((req) => req.name === 'ai' && req.data.action === 'chat');
    assert.ok(sent !== undefined, '开启总开关但关闭课表上下文时仍可纯咨询');
    assert.equal(sent.data.system.includes('机密选修课名称'), false, '关闭课表上下文时不得把个人课程名发给模型');
  } finally {
    h.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 3. 自定义习惯打卡与补签 + 学习效率看板与月度热力图
// ---------------------------------------------------------------------------

test('habits.ts：习惯创建、今日打卡、30 天内补签与未来/超范围日期拦截', () => {
  const h = createHarness();
  try {
    const habits = h.loadFresh('dist/services/study/habits.js');
    const created = habits.addHabit({ title: '体测 800 米训练', category: 'fitness', startDate: '2026-12-10', endDate: '2026-12-31' }, 100);

    // 未来日期拒绝
    assert.equal(habits.toggleHabitDate(created.id, '2026-12-25', { today: '2026-12-24' }).ok, false);
    // 早于开始日期拒绝
    assert.equal(habits.toggleHabitDate(created.id, '2026-12-09', { today: '2026-12-24' }).ok, false);

    // 补签昨天与前天 + 打卡今天 → 连续 3 天
    const r1 = habits.toggleHabitDate(created.id, '2026-12-22', { today: '2026-12-24', nowMs: 1000 });
    const r2 = habits.toggleHabitDate(created.id, '2026-12-23', { today: '2026-12-24', nowMs: 2000 });
    const r3 = habits.toggleHabitDate(created.id, '2026-12-24', { today: '2026-12-24', nowMs: 3000 });
    assert.equal(r1.ok && r1.backfill, true);
    assert.equal(r2.ok && r2.backfill, true);
    assert.equal(r3.ok && r3.backfill === false, true);

    const latest = habits.loadHabits()[0];
    assert.equal(habits.habitStreakOf(latest, '2026-12-24'), 3);
    assert.equal(habits.recentHabitChips(latest, '2026-12-24').length, 7);
  } finally {
    h.cleanup();
  }
});

test('dashboard.ts 与效率看板页：日报/周报/月报聚合、环比、热力图与本地规则复盘（0 云调用）', () => {
  const h = createHarness();
  try {
    const focus = h.loadFresh('dist/services/goals/focus.js');
    const habits = h.loadFresh('dist/services/study/habits.js');
    const courseNotes = h.loadFresh('dist/services/timetable/notes.js');
    const dash = h.loadFresh('dist/services/study/dashboard.js');

    // 上周专注 60 分钟，本周专注 120 分钟（+100%）
    focus.saveFocusSession({ date: '2026-12-16', minutes: 60, topic: '高数', finishedAt: Date.parse('2026-12-16T08:00:00Z') });
    focus.saveFocusSession({ date: '2026-12-23', minutes: 45, topic: '英语', finishedAt: Date.parse('2026-12-23T08:00:00Z') });
    focus.saveFocusSession({ date: '2026-12-24', minutes: 75, topic: 'JSP', finishedAt: Date.parse('2026-12-24T08:00:00Z') });

    const hab = habits.addHabit({ title: '每天刷题', category: 'study', startDate: '2026-12-20' }, 500);
    habits.toggleHabitDate(hab.id, '2026-12-23', { today: '2026-12-24' });
    habits.toggleHabitDate(hab.id, '2026-12-24', { today: '2026-12-24' });

    const t1 = courseNotes.addCourseTodo('c1', '完成实验四', '2026-12-25');
    courseNotes.toggleCourseTodo('c1', t1.todo.id);
    courseNotes.addCourseTodo('c1', '预习第五章', '2026-12-26');

    const snap = dash.buildEfficiencySnapshot({ period: 'week', today: '2026-12-24' });
    assert.equal(snap.focusMinutes, 120);
    assert.equal(snap.prevFocusMinutes, 60);
    assert.equal(snap.focusDeltaText, '环比 +100%');
    assert.equal(snap.checkInCount, 2);
    assert.equal(snap.todoDoneCount, 1);
    assert.equal(snap.todoTotalCount, 2);
    assert.equal(snap.currentStreakDays, 2);
    assert.ok(snap.heatmapCells.some((c) => !c.empty && c.date === '2026-12-24' && c.level >= 3));
    assert.match(snap.localSummary, /2 小时/);
    assert.equal(h.calls.cloud.length, 0);

    // 页面交互验证
    const page = h.loadPage('dist/pages/study/dashboard/index.js');
    page.onLoad({ today: '2026-12-24' });
    assert.equal(page.data.snapshot.focusMinutes, 120);
    page.onTapHeatCell({ currentTarget: { dataset: { date: '2026-12-24' } } });
    assert.match(page.data.selectedDayText, /专注 75 分钟/);
    page.onSwitchTab({ currentTarget: { dataset: { tab: 'habits' } } });
    assert.equal(page.data.habits.length, 1);
  } finally {
    h.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 4. 跨课程作业总览与四象限 + 课堂笔记一键转待办
// ---------------------------------------------------------------------------

test('quadrants.ts 与 notes.ts：跨课程汇聚、四象限切换、课堂笔记一键转课程作业待办', () => {
  const h = createHarness();
  try {
    const goals = h.loadFresh('dist/services/goals/index.js');
    const exams = h.loadFresh('dist/pages/goals/exams.js');
    const notes = h.loadFresh('dist/services/study/notes.js');
    const quadrants = h.loadFresh('dist/services/study/quadrants.js');
    const search = h.loadFresh('dist/services/search.js');

    search.saveTimetableSearchCache([{
      id: 'c_web', name: 'Web应用开发', teacher: '李老师', location: '博雅楼B602',
      weekday: 2, startSection: 1, endSection: 2, sectionRanges: [{ start: 1, end: 2 }],
      weeks: [1, 2], weeksRecognized: true, weekText: '1-2周', campus: '', siteNumber: '',
      note: '', rawText: '', source: 'manual', updatedAt: '',
    }]);
    goals.addGoal({ name: '专升本模拟考', date: '2027-01-15', countToday: false }, 100);
    exams.addExamCard({ subject: '数据库原理', date: '2026-12-26', timeSlot: '09:00-11:00', room: '博雅楼B201', seat: '08' }, 200);

    const classNote = notes.addClassNote({
      courseId: 'c_web',
      courseName: 'Web应用开发',
      title: 'JSP 过滤器重点',
      content: '1. doFilter 先校验登录态\n2. 周五前提交实验四权限拦截报告',
      category: 'review',
    }, 300);

    const candidates = notes.extractTodoCandidatesFromNote(classNote);
    assert.equal(candidates.length, 2);
    const converted = notes.convertNoteLineToCourseTodo(classNote, candidates[1], '2026-12-25');
    assert.equal(converted.ok, true);

    const unified = quadrants.buildUnifiedTasks('2026-12-24');
    assert.equal(unified.length, 3);
    const hw = unified.find((item) => item.source === 'course-todo');
    assert.equal(hw.courseName, 'Web应用开发');
    assert.equal(hw.quadrant, 'q1', '1 天后截止的作业默认进入重要且紧急象限');

    // 切换象限持久化
    quadrants.setItemQuadrant(hw.key, 'q2');
    const afterBuckets = quadrants.groupTasksByQuadrant(quadrants.buildUnifiedTasks('2026-12-24'));
    assert.ok(afterBuckets.find((b) => b.key === 'q2').items.some((item) => item.key === hw.key));
  } finally {
    h.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 5. 首页本机全文检索 + 快捷提案卡写入
// ---------------------------------------------------------------------------

test('search.ts 与首页：0 云调用检索课程/作业/目标/考场/笔记/习惯/黄页，并支持快捷提案卡确认写入', () => {
  const h = createHarness();
  try {
    const search = h.loadFresh('dist/services/search.js');
    const notes = h.loadFresh('dist/services/study/notes.js');
    const exams = h.loadFresh('dist/pages/goals/exams.js');
    const privacy = h.loadFresh('dist/services/ai-privacy.js');
    const goals = h.loadFresh('dist/services/goals/index.js');

    search.saveTimetableSearchCache([{
      id: 'c1', name: 'Java程序设计', teacher: '王老师', location: '博雅楼B305',
      weekday: 3, startSection: 3, endSection: 4, sectionRanges: [{ start: 3, end: 4 }],
      weeks: [1], weeksRecognized: true, weekText: '1周', campus: '', siteNumber: '',
      note: '', rawText: '', source: 'manual', updatedAt: '',
    }]);
    exams.addExamCard({ subject: 'Java期末考', date: '2026-12-27', timeSlot: '09:00-11:00', room: '博雅楼B305', seat: '15' }, 100);
    notes.addClassNote({ courseId: 'c1', courseName: 'Java程序设计', title: '博雅楼实验须知', content: '带校园卡刷卡进机房', category: 'lecture' }, 200);

    const hits = search.searchLocalRecords('博雅楼');
    assert.ok(hits.some((x) => x.kind === 'course'));
    assert.ok(hits.some((x) => x.kind === 'exam'));
    assert.ok(hits.some((x) => x.kind === 'class-note'));

    const dirHits = search.searchLocalRecords('清远校区');
    assert.ok(dirHits.some((x) => x.kind === 'directory'));

    const propGoal = privacy.parseQuickLocalProposal('2026-12-30 软件工程期末考试', '2026-12-24');
    assert.equal(propGoal.kind, 'goal');
    assert.equal(propGoal.date, '2026-12-30');

    const propTodo = privacy.parseQuickLocalProposal('明天交高数实验报告', '2026-12-24');
    assert.equal(propTodo.kind, 'course-todo');
    assert.equal(propTodo.date, '2026-12-25');

    // 首页输入联动与确认写入
    const homePage = h.loadPage('dist/pages/home/index.js');
    homePage.fixedToday = '2026-12-24';
    homePage.onTriageInput({ detail: { value: '2026-12-30 软件工程答辩' } });
    assert.ok(homePage.data.quickProposal !== null);
    homePage.onConfirmQuickProposal();
    assert.ok(goals.loadGoals().some((g) => g.date === '2026-12-30'));
    assert.equal(h.calls.cloud.length, 0);
  } finally {
    h.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 6. 30 天软删除回收站 + 可读学习报告导出
// ---------------------------------------------------------------------------

test('recycle-bin.ts 与 export.ts：6 类数据软删除恢复、过期自动清理与 Markdown/纯文本导出', () => {
  const h = createHarness();
  try {
    const goals = h.loadFresh('dist/services/goals/index.js');
    const exams = h.loadFresh('dist/pages/goals/exams.js');
    const courseNotes = h.loadFresh('dist/services/timetable/notes.js');
    const classNotes = h.loadFresh('dist/services/study/notes.js');
    const habits = h.loadFresh('dist/services/study/habits.js');
    const defense = h.loadFresh('dist/services/defense/history.js');
    const bin = h.loadFresh('dist/services/recycle-bin.js');
    const exporter = h.loadFresh('dist/services/export.js');

    const now = Date.parse('2026-12-24T12:00:00Z');
    const g = goals.addGoal({ name: '四级口语', date: '2027-01-10', countToday: false }, now);
    const e = exams.addExamCard({ subject: '操作系统', date: '2026-12-28', timeSlot: '14:00-16:00', room: 'A102', seat: '03' }, now);
    const t = courseNotes.addCourseTodo('c1', '提交课设文档', '2026-12-26').todo;
    const cn = classNotes.addClassNote({ courseId: 'c1', courseName: '操作系统', title: '进程调度', content: '时间片轮转', category: 'summary' }, now);
    const hab = habits.addHabit({ title: '早读半小时', category: 'english', startDate: '2026-12-20' }, now);
    const df = defense.saveDefenseHistoryItem({ kind: 'custom', title: '岭南小栈路演', summary: '三轮演练', contentText: '讲稿正文' }, now);

    // 模拟删除并推入回收站
    goals.removeGoal(g.id);
    exams.removeExamCard(e.id);
    courseNotes.removeCourseTodo('c1', t.id);
    classNotes.removeClassNote(cn.id);
    habits.removeHabit(hab.id);
    defense.removeDefenseHistoryItem(df.id);

    bin.pushToRecycleBin({ kind: 'goal', title: g.name, subtitle: g.date, payload: g }, now);
    bin.pushToRecycleBin({ kind: 'exam', title: e.subject, subtitle: e.room, payload: e }, now);
    bin.pushToRecycleBin({ kind: 'course-todo', title: t.title, subtitle: '', courseId: 'c1', payload: t }, now);
    bin.pushToRecycleBin({ kind: 'class-note', title: cn.title, subtitle: '', payload: cn }, now);
    bin.pushToRecycleBin({ kind: 'habit', title: hab.title, subtitle: '', payload: hab }, now);
    bin.pushToRecycleBin({ kind: 'defense', title: df.title, subtitle: '', payload: df }, now);

    assert.equal(bin.loadRecycleBin(now).length, 6);

    // 批量全部恢复
    const ids = bin.loadRecycleBin(now).map((x) => x.id);
    const outcome = bin.restoreMultipleRecycleItems(ids, now);
    assert.equal(outcome.restored, 6);
    assert.equal(outcome.failed, 0);
    assert.equal(bin.loadRecycleBin(now).length, 0);
    assert.equal(goals.loadGoals().length, 1);
    assert.equal(exams.loadExamCards().length, 1);
    assert.equal(courseNotes.loadCourseNote('c1').todos.length, 1);
    assert.equal(classNotes.loadClassNotes().length, 1);
    assert.equal(habits.loadHabits().length, 1);
    assert.equal(defense.loadDefenseHistory().length, 1);

    // 超过 30 天自动清理
    const expiredEntry = bin.pushToRecycleBin({ kind: 'goal', title: '旧目标', subtitle: '', payload: g }, now);
    assert.ok(expiredEntry !== null);
    assert.equal(bin.loadRecycleBin(now + 31 * 24 * 60 * 60 * 1000).length, 0);

    // 可读导出（Markdown + 纯文本）
    const md = exporter.buildReadableExport({
      range: 'all',
      format: 'markdown',
      sections: { efficiency: true, tasks: true, habits: true, notes: true, defense: true },
      today: '2026-12-24',
    });
    assert.match(md.fileName, /\.md$/);
    assert.ok(md.content.includes('# 岭南小栈学习复盘导出'));
    assert.ok(md.content.includes('进程调度'));
    assert.ok(md.content.includes('早读半小时'));
    assert.ok(md.content.includes('岭南小栈路演'));

    const txt = exporter.buildReadableExport({
      range: '7d',
      format: 'text',
      sections: { efficiency: true, tasks: true, habits: false, notes: false, defense: false },
      today: '2026-12-24',
    });
    assert.match(txt.fileName, /\.txt$/);
    assert.ok(txt.content.includes('【效率复盘】'));
  } finally {
    h.cleanup();
  }
});

// ---------------------------------------------------------------------------
// 7. 4 个新增页面静态约束：注册完整、绑定 liteMode、原生分享、零 <12px 与合法字重
// ---------------------------------------------------------------------------

test('4 个新增国赛子页满足路由注册、liteMode 绑定、分享载荷与排版规范', () => {
  const appJson = JSON.parse(fs.readFileSync(path.resolve('miniprogram/app.json'), 'utf8'));
  const newRoutes = [
    'pages/study/dashboard/index',
    'pages/study/tasks/index',
    'pages/study/notes/index',
    'pages/campus/data-hub/index',
  ];
  const allowedWeights = new Set(['400', '600', '700']);
  for (const route of newRoutes) {
    assert.ok(appJson.pages.includes(route), `${route} 未在 app.json 注册`);
    const wxml = fs.readFileSync(path.resolve('miniprogram', `${route}.wxml`), 'utf8');
    assert.match(wxml, /liteMode\s*\?\s*'u2-lite'\s*:\s*''/, `${route}.wxml 必须绑定 liteMode`);
    const wxss = fs.readFileSync(path.resolve('miniprogram', `${route}.wxss`), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of wxss.matchAll(/font-size\s*:\s*([0-9.]+)px/gi)) {
      assert.ok(Number(m[1]) >= 12, `${route}.wxss 出现 <12px 字号：${m[0]}`);
    }
    for (const m of wxss.matchAll(/font-weight\s*:\s*([^;}\n]+)/gi)) {
      assert.ok(allowedWeights.has(m[1].trim()), `${route}.wxss 出现允许外字重：${m[0]}`);
    }
  }
  const share = require('../dist/services/share.js');
  assert.equal(share.dashboardShare().path, '/pages/study/dashboard/index');
  assert.equal(share.tasksShare().path, '/pages/study/tasks/index');
  assert.equal(share.notesShare().path, '/pages/study/notes/index');
  assert.equal(share.dataHubShare().path, '/pages/campus/data-hub/index');
});

test('页面交互闭环：作业四象限、课堂笔记一键转待办、回收站恢复与校园口令加密备份', async () => {
  const h = createHarness();
  try {
    // 1) 课堂笔记页新建、置顶、一键转为课程作业待办
    const notesPage = h.loadPage('dist/pages/study/notes/index.js');
    notesPage.onLoad({});
    notesPage.onOpenNewForm();
    notesPage.onFormTitleInput({ detail: { value: '高数期末重点' } });
    notesPage.onFormContentInput({ detail: { value: '1. 复习洛必达法则\n2. 整理错题本交作业' } });
    notesPage.onSaveNote();
    assert.equal(notesPage.data.notes.length, 1);
    const noteId = notesPage.data.notes[0].id;
    notesPage.onTogglePin({ currentTarget: { dataset: { id: noteId } } });
    assert.equal(notesPage.data.notes[0].pinned, true);
    notesPage.onOpenConvert({ currentTarget: { dataset: { id: noteId } } });
    assert.equal(notesPage.data.convertLines.length, 2);
    notesPage.onConvertLineToTodo({ currentTarget: { dataset: { line: notesPage.data.convertLines[1] } } });
    assert.equal(notesPage.data.convertOpen, false);

    // 2) 作业与四象限页读取刚刚转出的待办、点击象限概览聚焦、通过操作抽屉直选象限、删除进入回收站
    const tasksPage = h.loadPage('dist/pages/study/tasks/index.js');
    tasksPage.onLoad({ today: '2026-12-24', mode: 'quadrant' });
    assert.equal(tasksPage.data.allItems.length, 1);
    const task = tasksPage.data.allItems[0];
    tasksPage.onToggleQuadrantFilter({ currentTarget: { dataset: { quadrant: 'q1' } } });
    assert.equal(tasksPage.data.activeQuadrant, 'q1');
    assert.equal(tasksPage.data.displayBuckets.length, 1);
    tasksPage.onClearQuadrantFilter();
    assert.equal(tasksPage.data.activeQuadrant, '');
    tasksPage.onOpenTaskAction({ currentTarget: { dataset: { key: task.key } } });
    assert.equal(tasksPage.data.actionTask.key, task.key);
    tasksPage.onSelectTaskQuadrant({ currentTarget: { dataset: { quadrant: 'q3' } } });
    assert.equal(tasksPage.data.actionTask, null);
    assert.equal(tasksPage.data.allItems[0].quadrant, 'q3');
    tasksPage.onCycleQuadrant({ currentTarget: { dataset: { key: task.key, quadrant: 'q3' } } });
    assert.equal(tasksPage.data.allItems[0].quadrant, 'q4');
    tasksPage.onDeleteTodo({ currentTarget: { dataset: { courseId: task.courseId, id: task.id, title: task.title } } });
    assert.equal(tasksPage.data.allItems.length, 0);

    // 3) 数据回收站与可读导出页恢复该作业并验证预览输出
    const hubPage = h.loadPage('dist/pages/campus/data-hub/index.js');
    hubPage.onLoad({ today: '2026-12-24' });
    assert.equal(hubPage.data.totalBinCount, 1);
    hubPage.onRestoreOne({ currentTarget: { dataset: { id: hubPage.data.items[0].id } } });
    assert.equal(hubPage.data.totalBinCount, 0);
    hubPage.onSwitchTab({ currentTarget: { dataset: { tab: 'export' } } });
    assert.ok(hubPage.data.exportResult.content.includes('高数期末重点'));
    hubPage.onCopyExportText();
    assert.ok(h.calls.clipboard.at(-1).includes('岭南小栈学习复盘导出'));

    // 4) 校园页备份抽屉支持可选口令加密导出与解密校验预览
    const campusPage = h.loadPage('dist/pages/campus/index.js');
    await campusPage.onLoad();
    campusPage.onOpenBackup();
    campusPage.onBackupPassphraseInput({ detail: { value: 'pass2026' } });
    campusPage.onExportBackup();
    const cipherText = h.calls.clipboard.at(-1);
    campusPage.onBackupInput({ detail: { value: cipherText } });
    assert.equal(campusPage.data.backupEncryptedInput, true);
    campusPage.onPreviewBackup();
    assert.equal(campusPage.data.backupError, '');
    assert.equal(campusPage.data.backupPreview.classNotes, 1);
  } finally {
    h.cleanup();
  }
});
