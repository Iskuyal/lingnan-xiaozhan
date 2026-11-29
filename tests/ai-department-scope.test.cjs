/**
 * 部门问答的**来源越界**（docs/evidence/national-2026-12/fix-plan-20261129.md 第 4 条）。
 *
 * 现状问题：rag.documentsOf 把语料里所有部门的动态摊平成一个池子，
 * 在 A 部门的问答页问「最近有什么动态」可能引用 B 部门的公告——引用卡片点过去是别的部门。
 *
 * 契约：chat 事件可带可选 departmentId；
 *   - 给了且语料里有该部门 ⇒ 只在它自己的动态里打分，注入文本与 citations 不得出现别的部门；
 *   - 给了但语料里没有该部门 ⇒ invalid_request（不允许降级成全校检索）；
 *   - 不给 ⇒ 行为与现在一致（部门列表页的通用问答）。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHarness, openAiTextResponse } = require('./ai-harness.cjs');

const CORPUS_FILE = path.resolve('dist/cloudfunctions/ai/department-corpus.js');
const rag = require('../dist/cloudfunctions/ai/rag.js');

function wechatOk() {
  return {
    msgSecCheck: () => Promise.resolve({ errCode: 0 }),
    imgSecCheck: () => Promise.resolve({ errCode: 0 }),
  };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function departmentEvent(overrides = {}) {
  return {
    action: 'chat',
    feature: 'department-qa',
    system: '你是校园学生部门问答助手',
    messages: [{ role: 'user', text: '最近有什么动态' }],
    ...overrides,
  };
}

function systemOf(harness, index) {
  const body = JSON.parse(harness.http[index].body);
  return body.messages.find((message) => message.role === 'system').content;
}

// ---------- rag 单元：按部门过滤不变味 ----------

/** 两个部门都有「总结大会」，用于证明不传部门时会串、传了部门时不会串。 */
function crossCorpus() {
  return {
    source: { label: '测试来源', sourceUrl: 'https://example.edu/source', verifiedAt: '2026-09-26' },
    departments: [
      {
        id: 'student-union',
        name: '校学生会',
        activities: [
          { title: '校学生会期末总结大会顺利召开', publishedAt: '2026-09-20', sourceUrl: 'https://example.edu/su/summary' },
          { title: '校学生会迎新晚会报名', publishedAt: '2026-09-18', sourceUrl: 'https://example.edu/su/welcome' },
        ],
      },
      {
        id: 'young-volunteers',
        name: '青年志愿者联合会',
        activities: [
          { title: '青年志愿者联合会年度总结大会', publishedAt: '2026-09-15', sourceUrl: 'https://example.edu/vol/summary' },
          { title: '青年志愿者联合会社区义诊', publishedAt: '2026-09-10', sourceUrl: 'https://example.edu/vol/clinic' },
        ],
      },
    ],
  };
}

test('rag：不传 departmentId 时所有部门一起检索（既有行为不变）', () => {
  const corpus = crossCorpus();
  const hits = rag.retrieveActivities(corpus, '总结大会', 5);
  const departments = new Set(hits.map((hit) => hit.departmentId));
  assert.ok(departments.size > 1, `这正是越界的现场：两个部门都命中 ${plain([...departments])}`);
});

test('rag：传 departmentId 时只在该部门的动态里打分', () => {
  const corpus = crossCorpus();
  for (const departmentId of ['student-union', 'young-volunteers']) {
    const hits = rag.retrieveActivities(corpus, '总结大会', 5, departmentId);
    assert.ok(hits.length > 0, `该部门应有命中：${departmentId}`);
    for (const hit of hits) {
      assert.equal(hit.departmentId, departmentId, '命中不得跨部门');
    }
  }
});

test('rag：documentsOf / buildIndex 支持按部门限定，且不污染无过滤的索引', () => {
  const corpus = crossCorpus();
  const filteredDocs = rag.documentsOf(corpus, 'student-union');
  assert.equal(filteredDocs.length, 2);
  assert.equal(filteredDocs.every((doc) => doc.departmentId === 'student-union'), true);

  // 先建过滤索引、再建全量索引：缓存不能串味（WeakMap 分键）。
  const filteredIndex = rag.buildIndex(corpus, 'student-union');
  const filteredRanking = rag.score(filteredIndex, '总结大会');
  assert.equal(filteredRanking.length, 2, '过滤索引只覆盖该部门的两条动态');

  const fullIndex = rag.buildIndex(corpus);
  const fullRanking = rag.score(fullIndex, '总结大会');
  assert.equal(fullRanking.length, 4, '全量索引仍是四条动态');

  assert.equal(rag.documentsOf(corpus).length, 4, '不对 documentsOf 传入过滤时行为不变');
});

test('rag：部门不存在时过滤结果为空的命中（不降级成全校检索）', () => {
  const corpus = crossCorpus();
  assert.deepEqual(rag.retrieveActivities(corpus, '总结大会', 5, 'not-a-department'), []);
  assert.deepEqual(rag.documentsOf(corpus, 'not-a-department'), []);
});

// ---------- 云端入口：真实语料 ----------

test('部门问答限定 departmentId：注入文本与 citations 只含该部门', async () => {
  const corpus = require(CORPUS_FILE);
  const target = corpus.departments.find((department) => department.id === 'student-union');
  assert.ok(target !== undefined, '语料里应有校学生会');

  // 这个问题不传部门时会命中多个部门的动态（「总结大会」类字面），正是越界的现场。
  const harness = createHarness({ security: wechatOk(), respond: () => openAiTextResponse('据官网已核实资料……') });
  const result = await harness.main(departmentEvent({
    departmentId: 'student-union',
    messages: [{ role: 'user', text: '有没有总结大会之类的最新动态' }],
  }));

  assert.equal(result.ok, true, result.detail);
  assert.ok(result.citations.length > 0, '限定部门后仍应有命中');
  for (const citation of result.citations) {
    assert.equal(citation.departmentId, 'student-union', `引用不能出现别的部门：${citation.title}`);
  }
  const system = systemOf(harness, 0);
  assert.match(system, /【部门动态检索结果】/u);
  // 注入文本里的每一条都必须来自该部门：用其它部门的标题做反例。
  for (const department of corpus.departments) {
    if (department.id === 'student-union') continue;
    for (const activity of department.activities) {
      assert.equal(
        system.includes(activity.title),
        false,
        `注入文本里出现了 ${department.name} 的动态：${activity.title}`,
      );
    }
  }
});

test('部门问答限定 departmentId 且语料里没有该部门：invalid_request，不调用模型', async () => {
  const harness = createHarness({ security: wechatOk(), respond: () => openAiTextResponse('不应到达') });
  const result = await harness.main(departmentEvent({
    departmentId: 'not-a-real-department',
    messages: [{ role: 'user', text: '最近有什么动态' }],
  }));
  assert.equal(result.ok, false);
  assert.equal(result.failureClass, 'invalid_request');
  assert.match(result.detail, /部门/u);
  assert.equal(harness.http.length, 0, '不能降级成全校检索后再问模型');
});

test('部门问答不传 departmentId：行为与现在一致（跨部门语料仍可检索）', async () => {
  const harness = createHarness({ security: wechatOk(), respond: () => openAiTextResponse('据官网已核实资料……') });
  const result = await harness.main(departmentEvent({
    messages: [{ role: 'user', text: '校学生会最近有什么动态' }],
  }));
  assert.equal(result.ok, true, result.detail);
  assert.equal(result.citations[0].departmentId, 'student-union');
  assert.ok(
    result.warnings.some((warning) => warning.includes('部门动态检索命中')),
    `不传部门时仍走原来的检索与告警：${plain(result.warnings).join('｜')}`,
  );
});

test('非部门问答的 feature 即使带 departmentId 也不受影响', async () => {
  const harness = createHarness({ security: wechatOk(), respond: () => openAiTextResponse('课表回答') });
  const result = await harness.main({
    action: 'chat',
    feature: 'timetable-assistant',
    system: '你是课表助手',
    messages: [{ role: 'user', text: '第三节有课吗' }],
    departmentId: 'not-a-real-department',
  });
  assert.equal(result.ok, true, 'departmentId 只对 department-qa 生效');
  assert.deepEqual(plain(result.citations), []);
});
