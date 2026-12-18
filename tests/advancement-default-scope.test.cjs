/**
 * 升学问答的**默认范围**（docs/evidence/national-2026-12/fix-plan-20261129.md 第 3 条）。
 *
 * 现状问题：问题里没显式写年份或地区就一律 clarify，用户问「普通专升本考试科目有哪些」
 * 也会被反问——语料只有广东省、每个类别只收录有限年份，绝大多数提问的意图是明确的。
 *
 * 契约：未写年份 ⇒ 取该类别 coveredYears 里最新的一年并标记 assumedYear；
 * 未写地区 ⇒ 取广东省（或 scope 显式给的地区）并标记 assumedRegion。
 * 空问题、类别真歧义、多年份并列、未收录类别/年份/地区、命中语料外的数据仍然澄清或拒答。
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ADVANCEMENT = path.resolve('dist/services/advancement/index.js');
const advancement = require(ADVANCEMENT);

// ---------- 默认值 ----------

test('没写年份与地区：按语料最新年份 + 广东省回答，并标记两个默认值', () => {
  const result = advancement.ask('普通专升本考试科目有哪些');
  assert.equal(result.behavior, 'answer', `不该再反问一遍：${result.answer}`);
  assert.equal(result.assumedYear, true, '年份是默认出来的，要能被识别');
  assert.equal(result.assumedRegion, true, '地区是默认出来的，要能被识别');
  assert.equal(result.resolvedScope.region, '广东省');
  assert.equal(result.resolvedScope.category, 'ordinary_专升本');
  // 语料里普通专升本只收录 2026 年，defaults 必须落在最新一年，不能凭空造年份。
  assert.equal(result.resolvedScope.year, 2026, '未写年份时取该类别最新收录年份');
  assert.ok(result.citations.length > 0, '默认范围也要有真实出处');
  for (const citation of result.citations) {
    assert.equal(citation.applicableRegion, '广东省', '默认地区只能是广东省');
  }
});

test('只写了年份：年份不被默认值覆盖，地区才标记默认', () => {
  const result = advancement.ask('2026年普通专升本什么时候网上预报名？');
  assert.equal(result.behavior, 'answer', `显式年份应直接回答：${result.answer}`);
  assert.equal(result.resolvedScope.year, 2026);
  assert.notEqual(result.assumedYear, true, '显式年份不该被标记成默认');
  assert.equal(result.assumedRegion, true);
});

test('年份与地区都写了：不产生任何默认标记', () => {
  const result = advancement.ask('2026年广东普通专升本网上缴费什么时候截止？');
  assert.equal(result.behavior, 'answer');
  assert.notEqual(result.assumedYear, true);
  assert.notEqual(result.assumedRegion, true);
});

test('scope 显式给了年份：优先用 scope，而不是语料最新年份', () => {
  const result = advancement.ask('普通专升本什么时候报名？', 2, { year: 2026, region: '广东省' });
  assert.equal(result.behavior, 'answer');
  assert.equal(result.resolvedScope.year, 2026);
  assert.notEqual(result.assumedYear, true, 'scope 给的年份不算默认');
  assert.notEqual(result.assumedRegion, true, 'scope 给的地区不算默认');
});

test('asked 年份不在语料里仍然拒答（默认值不能把未收录年份吞掉）', () => {
  const result = advancement.ask('2025年广东普通专升本什么时候报名？');
  assert.equal(result.behavior, 'refuse');
  assert.match(result.note, /年份未收录/u);
});

// ---------- 仍然需要澄清 / 拒答 ----------

test('多年份并列仍然澄清', () => {
  const result = advancement.ask('2026年广东普通专升本和2025年的区别');
  assert.equal(result.behavior, 'clarify');
  assert.ok(result.choices.length > 0, '多年份要给年份选项');
});

test('空问题仍然澄清', () => {
  assert.equal(advancement.ask('').behavior, 'clarify');
  assert.equal(advancement.ask('   ').behavior, 'clarify');
});

test('语料外的数据（分数线）仍然拒答', () => {
  const result = advancement.ask('2026年广东普通专升本录取分数线是多少？');
  assert.equal(result.behavior, 'refuse');
  assert.match(result.note, /语料明确不含/u);
});

test('类别真歧义仍然澄清（两类的报名时间不同）', () => {
  const result = advancement.ask('2026年广东普通专升本和三二分段报名日期是什么？');
  assert.equal(result.behavior, 'clarify');
});

test('默认发生的检索范围与 resolvedScope 一致：出处都属于该年份与广东省', () => {
  const result = advancement.ask('普通专升本考试科目有哪些');
  assert.equal(result.behavior, 'answer');
  for (const citation of result.citations) {
    assert.equal(citation.applicableRegion, '广东省');
    assert.ok(
      citation.applicableYear === result.resolvedScope.year || citation.applicableYear === 0,
      `出处年份必须是 ${result.resolvedScope.year} 或通用（0）：${citation.applicableYear}`,
    );
  }
});

// ---------- 回归锁：以前会误澄清、现在必须直接回答的三道题 ----------

test('回归锁：以前被反问年份地区的三道题必须直接回答，默认值与 resolvedScope 一致', () => {
  const cases = [
    { question: '普通专升本什么时候报名？', category: 'ordinary_专升本' },
    { question: '转段考核包括哪几个部分？', category: 'segmented_三二分段专升本转段' },
    { question: '普通专升本的加分政策是什么？', category: 'ordinary_专升本' },
  ];

  for (const { question, category } of cases) {
    const result = advancement.ask(question);
    assert.equal(result.behavior, 'answer', `这个问题不该再反问：${question}`);
    assert.equal(result.assumedYear, true, `年份是默认出来的，必须标出来：${question}`);
    assert.equal(result.assumedRegion, true, `地区是默认出来的，必须标出来：${question}`);

    const latestYear = advancement.coveredYears(category).slice(-1)[0];
    assert.ok(latestYear, `该类别应有已收录年份：${category}`);
    assert.equal(result.resolvedScope.category, category, question);
    assert.equal(result.resolvedScope.year, latestYear, `默认年份要取该类别语料最新的一年：${question}`);
    assert.equal(result.resolvedScope.region, '广东省', `默认地区只能是语料覆盖的广东省：${question}`);

    assert.ok(result.citations.length > 0, `答案必须有出处：${question}`);
    for (const citation of result.citations) {
      assert.equal(citation.applicableRegion, '广东省', `出处地区必须是广东省：${question}`);
      assert.ok(
        citation.applicableYear === result.resolvedScope.year || citation.applicableYear === 0,
        `出处年份必须与默认年份一致或是通用段（0）：${question} / ${citation.applicableYear}`,
      );
    }
  }
});
test('竞赛全称中的全国不扩大地区范围，省外或全国招生政策仍拒答', () => {
  for (const question of [
    '获全国职业技能大赛银奖，广东普通专升本加分规则怎么规定？',
    '全国职业院校大赛国赛获奖能在普通专插本投档时加分吗？',
    '广东普通专升本考生在全国职业院校技能大赛获奖，有加分政策吗？',
  ]) {
    const result = advancement.ask(question);
    assert.equal(result.behavior, 'answer', question);
    assert.ok(result.citations.some(c => c.passageId === 'gd-zsb-2026#bonus'), question);
    assert.equal(result.resolvedScope.region, '广东省');
  }
  for (const question of [
    '全国普通专升本有竞赛加分规定吗？',
    '福建普通专升本参加全国职业技能大赛如何加分？',
    '全国职业技能大赛的加分办法全国都一样吗？普通专升本适用吗？',
  ]) assert.equal(advancement.ask(question).behavior, 'refuse', question);
});

test('未收录的考纲及下载入口停在本地，省级考核构成仍可核实', () => {
  for (const question of [
    '广东普通专升本院校自命题考试大纲有没有下载入口？',
    '可以给我三二分段转段考纲吗？',
    '某高校的转段考核大纲具体写了哪些内容？',
  ]) {
    const result = advancement.ask(question);
    assert.equal(result.behavior, 'refuse', question);
    assert.deepEqual(result.citations, []);
    assert.ok(result.links.length > 0);
    assert.match(result.answer, /大纲/);
  }
  const supported = advancement.ask('广东三二分段转段招生考核由哪些部分构成？');
  assert.equal(supported.behavior, 'answer');
  assert.ok(supported.citations.some(c => c.passageId === 'gd-segmented-2026#parts'));
});

test('同一就业行动方案所列岗位目标和专升本招生规模可在同一范围核对', () => {
  for (const [q, job] of [
    ['广东就业行动方案中，科研助理岗位和普通专升本招生计划分别有多少？', 'research-assistant'],
    ['广东普通专插本计划招生多少人？事业单位岗位安排多少？', 'public-institution'],
    ['广东高校毕业生公务员岗位数和专升本招生规模各是多少？', 'civil-servant'],
  ]) {
    const reply = advancement.ask(q);
    assert.equal(reply.behavior, 'answer', q);
    assert.equal(reply.resolvedScope.category, 'internship_实习招聘', q);
    assert.deepEqual(new Set(reply.citations.map(c => c.passageId)), new Set([
      'gd-employment-2026#upgrade-plan', 'gd-employment-2026#' + job,
    ]), q);
  }
  for (const question of ['普通专升本计划招生多少人？', '考过公务员后想报普通专升本，什么时候考试？']) {
    assert.equal(advancement.ask(question).resolvedScope?.category, 'ordinary_专升本', question);
  }
  assert.equal(advancement.ask('2025 年广东专升本招生计划和事业单位岗位有多少？').behavior, 'refuse');
});
