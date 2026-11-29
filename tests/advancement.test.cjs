const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

// 升学 / 实习问答（Issue #94，本地演示形态）：服务层与 20 道 PoC 固定题对齐。
// 题目与期望答案在 docs/evidence/advancement-poc/questions.json——测试直接读它，
// 这样「PoC 报告」与「小程序里的回答」用的是同一批题与同一个标准，不会各写一套。
const advancement = require('../dist/services/advancement/index.js');
const questionSet = JSON.parse(fs.readFileSync('docs/evidence/advancement-poc/questions.json', 'utf8'));
const corpus = JSON.parse(fs.readFileSync('docs/evidence/advancement-poc/corpus.json', 'utf8'));

const PASSAGE_TEXTS = new Set(
  corpus.documents.flatMap((document) => document.passages.map((passage) => passage.text)),
);

test('语料自检：四份文档、段落齐全、每条都有 https 出处与核查日', () => {
  assert.equal(advancement.ADVANCEMENT_DOCUMENTS.length, 4);
  const passages = advancement.ADVANCEMENT_DOCUMENTS.flatMap((document) => document.passages);
  assert.equal(passages.length, 25);
  for (const document of advancement.ADVANCEMENT_DOCUMENTS) {
    assert.match(document.sourceUrl, /^https?:\/\//, `${document.id} 缺少官方链接`);
    assert.equal(document.collectedAt, corpus.documents.find(source => source.id === document.id).collectedAt);
    assert.ok(document.title !== '' && document.issuer !== '');
  }
  for (const passage of passages) {
    assert.ok(passage.text.trim() !== '', `${passage.id} 段落为空`);
    assert.ok(passage.context.trim() !== '', `${passage.id} 缺检索用 context`);
    assert.equal(PASSAGE_TEXTS.has(passage.text), true, `${passage.id} 的原文与 PoC 语料不一致`);
  }
  // 语料里不许出现岗位/薪资这类实时数据（票面要求：不宣称实时岗位全集）
  for (const document of advancement.ADVANCEMENT_DOCUMENTS) {
    for (const passage of document.passages) {
      assert.ok(!/月薪|薪资|时薪/.test(passage.text), `${passage.id} 疑似含薪资信息`);
    }
  }
});

test('20 道固定题：行为与引用都与 PoC 预登记的一致', () => {
  for (const item of questionSet.questions) {
    // 历史事实题的已知范围须显式确认，不能再靠服务默认为广东 2026。
    const result = advancement.ask(item.question, 2, item.behavior === 'answer' ? { year: 2026, region: '广东省' } : {});
    assert.equal(result.behavior, item.behavior, `${item.id}（${item.question}）行为不对：${result.behavior}`);

    if (item.behavior === 'answer') {
      // 引用必须是语料里的逐字原文，且含该题预登记的关键事实串
      assert.ok(result.citations.length > 0, `${item.id} 没有给出出处`);
      for (const citation of result.citations) {
        assert.equal(PASSAGE_TEXTS.has(citation.quote), true, `${item.id} 的引用不是语料原文：${citation.quote}`);
        assert.match(citation.sourceUrl, /^https?:\/\//);
        assert.ok(citation.publishedAt !== '' || citation.documentId === 'gd-employment-portal');
      }
      const quoted = result.citations.map((citation) => citation.quote).join('\n');
      for (const needle of item.mustContain) {
        assert.ok(quoted.includes(needle), `${item.id} 的引用里没有「${needle}」：${quoted}`);
      }
      // 回答 = 原文摘录（不改写）：回答文本必须能由引用拼出来
      assert.equal(result.answer, result.citations.map((citation) => citation.quote).join('\n'));
      assert.equal(result.choices.length, 0);
      assert.equal(result.links.length, 0);
    }

    if (item.behavior === 'clarify') {
      assert.ok(result.choices.length > 0, `${item.id} 澄清时应当给可选项`);
      assert.equal(result.citations.length, 0);
    }

    if (item.behavior === 'refuse') {
      assert.match(result.answer, /无法核实/, `${item.id} 拒答文案不对：${result.answer}`);
      assert.equal(result.citations.length, 0, `${item.id} 拒答时不该给引用`);
      assert.ok(result.links.length > 0, `${item.id} 拒答时应当给官方入口`);
    }
  }
});

test('跨类型与类别不明：先说清两种「三二分段」，不混答', () => {
  const loose = advancement.ask('三二分段报名是1月12日开始，对吗？');
  assert.equal(loose.behavior, 'clarify');
  assert.deepEqual(loose.choices, ['中高职贯通三二分段（中职升高职）', '三二分段专升本转段（高职升本科）']);

  const compare = advancement.ask('专升本和三二分段转段有什么区别？');
  assert.equal(compare.behavior, 'clarify');
  assert.equal(compare.choices.length, 2);

  const vague = advancement.ask('报名时间是什么时候？');
  assert.equal(vague.behavior, 'clarify');
  assert.equal(vague.choices.length, 3);
});

test('年份未收录与语料不含的数据：拒答并给官方入口，不沿用旧年份', () => {
  const nextYear = advancement.ask('2027年的专升本政策出来了吗？');
  assert.equal(nextYear.behavior, 'refuse');
  assert.match(nextYear.answer, /只收录 2026 年/);
  assert.match(nextYear.answer, /不会把 2026 年的日期当成 2027 年/);

  const line = advancement.ask('今年录取分数线是多少？');
  assert.equal(line.behavior, 'refuse');
  assert.match(line.answer, /没有录取分数线/);

  const jobs = advancement.ask('现在有哪些实习岗位？薪资多少？');
  assert.equal(jobs.behavior, 'refuse');
  assert.match(jobs.answer, /不提供实时信息/);
  assert.ok(jobs.links.some((link) => link.url.includes('edu.gd.gov.cn')));
});

test('空问题与无关问题：不硬答', () => {
  assert.equal(advancement.ask('').behavior, 'clarify');
  assert.equal(advancement.ask('   ').behavior, 'clarify');
  assert.equal(advancement.ask('校园卡在哪里补办？').behavior, 'refuse');
});

test('适用范围：异省与未收录年份不硬答，缺年份或地区按语料默认回答，多年份并列仍澄清', () => {
  for (const q of ['2027专升本什么时候报名？', '2025普通专升本什么时候报名？', '2026年湖南普通专升本什么时候报名？', '2026广东和湖南普通专升本报名时间一样吗？']) {
    const result = advancement.ask(q);
    assert.equal(result.behavior, 'refuse', q);
    assert.equal(result.citations.length, 0);
  }
  // 缺年份 / 缺地区不再反问：契约改成按语料默认，并把「这是默认出来的」标出来
  // （docs/evidence/national-2026-12/fix-plan-20261129.md 第 3 条）。
  const latestYear = advancement.coveredYears('ordinary_专升本').slice(-1)[0];
  assert.equal(typeof latestYear, 'number', '普通专升本要有收录年份，否则默认值无从谈起');
  const defaults = advancement.ask('普通专升本什么时候报名？');
  assert.equal(defaults.behavior, 'answer', `没写范围不该再反问：${defaults.answer}`);
  assert.equal(defaults.assumedYear, true, '年份是默认出来的，要能被识别');
  assert.equal(defaults.assumedRegion, true, '地区是默认出来的，要能被识别');
  assert.equal(defaults.resolvedScope.year, latestYear, '未写年份要落在该类别最新收录年份，不能凭空造年份');
  assert.equal(defaults.resolvedScope.region, '广东省', '未写地区只能默认广东省');
  assert.ok(defaults.citations.length > 0, '默认范围也要有真实出处');
  for (const citation of defaults.citations) {
    assert.equal(citation.applicableRegion, '广东省');
    assert.ok(
      citation.applicableYear === latestYear || citation.applicableYear === 0,
      `出处年份必须是 ${latestYear} 或通用段落（0）：${citation.applicableYear}`,
    );
  }
  // 只缺一个维度时只默认那一个维度；问题里写明的值照旧，不许被默认值盖掉。
  const yearOnly = advancement.ask('2026专升本什么时候报名？');
  assert.equal(yearOnly.behavior, 'answer');
  assert.notEqual(yearOnly.assumedYear, true, '年份是问题里写明的，不算默认');
  assert.equal(yearOnly.assumedRegion, true);
  assert.equal(yearOnly.resolvedScope.year, 2026);
  const regionOnly = advancement.ask('广东普通专升本什么时候报名？');
  assert.equal(regionOnly.behavior, 'answer');
  assert.equal(regionOnly.assumedYear, true);
  assert.notEqual(regionOnly.assumedRegion, true, '地区是问题里写明的，不算默认');
  assert.equal(regionOnly.resolvedScope.year, latestYear);
  assert.equal(regionOnly.resolvedScope.region, '广东省');
  // 契约里唯一还要澄清的「范围没说清」：问题自带多个年份且没选定。
  const twoYears = advancement.ask('2026和2027年广东普通专升本什么时候报名？');
  assert.equal(twoYears.behavior, 'clarify');
  assert.equal(twoYears.citations.length, 0);
  assert.deepEqual(Array.from(twoYears.choices), ['2026 年', '2027 年'], '多年份要给年份选项，不能自己挑一个');
  assert.equal(advancement.ask('2026广东普通专升本什么时候报名？').behavior, 'answer');
});

test('澄清类别有明确状态：比较题选择后不循环，中职升高职不混答', () => {
  const question = '2026年广东专升本和三二分段转段有什么区别？';
  const initial = advancement.ask(question);
  assert.equal(initial.behavior, 'clarify');
  for (const choice of initial.choices) {
    const scope = advancement.selectScope(initial, choice);
    assert.ok(scope, '澄清选项必须携带类别，而不是拼接问题文字');
    assert.equal(advancement.ask(question, 2, scope).behavior, 'answer');
  }
  const looseQuestion = '2026年广东三二分段报名是1月12日开始吗？';
  const loose = advancement.ask(looseQuestion);
  const scope = advancement.selectScope(loose, '中高职贯通三二分段（中职升高职）');
  assert.ok(scope);
  assert.equal(advancement.ask(looseQuestion, 2, scope).behavior, 'refuse');
  assert.equal(advancement.ask('2026年广东中高职贯通三二分段什么时候报名？').behavior, 'refuse');
  assert.equal(advancement.selectScope(initial, '不是本轮的选项'), null);
});

test('类别守门：中职简写不混答，明确普通专升本不被免考词或矛盾 scope 覆盖', () => {
  assert.equal(advancement.ask('2026年广东普通专升本和三二分段报名日期是什么？').behavior, 'clarify', '同时问两类考试不依赖“区别”等比较词');
  for (const q of ['2026年广东中职三二分段怎么报名？', '2026年广东中职生三二分段什么时候报名？', '2026年广东中职学校应届毕业生想报三二分段，报名时间是什么时候？']) {
    assert.equal(advancement.ask(q).behavior, 'refuse', q);
  }
  const ordinary = advancement.ask('2026年广东普通专升本免考英语条件是什么？');
  assert.ok(ordinary.citations.every((citation) => citation.documentId === 'gd-zsb-2026'));
  const mismatch = advancement.ask('2026年广东普通专升本什么时候预报名？', 2, { category: 'segmented_三二分段专升本转段', year: 2026, region: '广东省' });
  assert.equal(mismatch.behavior, 'refuse');
  assert.equal(mismatch.citations.length, 0);
});

test('检索层不碰网络：服务与语料都是本地的（模型调用只经 services/ai，不走页面直连）', () => {
  const service = fs.readFileSync('dist/services/advancement/index.js', 'utf8');
  const corpusModule = fs.readFileSync('dist/services/advancement/corpus.js', 'utf8');
  for (const source of [service, corpusModule]) {
    assert.ok(!source.includes('callFunction'), '不该调用云函数');
    assert.ok(!source.includes('wx.cloud'), '不该使用云开发');
  }
  // 出处必须是真实链接（点开可核对），不是占位
  const result = advancement.ask('2026年广东普通专升本什么时候网上预报名？');
  assert.equal(result.citations[0].sourceUrl.startsWith('https://eea.gd.gov.cn/'), true);
  // 引用带段落 id 与本次实际范围：模型版按它们向云函数声明「依据哪几段、什么范围」。
  assert.equal(result.citations[0].passageId, 'gd-zsb-2026#register-time');
  assert.deepEqual(
    JSON.parse(JSON.stringify(result.resolvedScope)),
    { category: 'ordinary_专升本', year: 2026, region: '广东省' },
  );
});

test('问答页：澄清保留原问题，新题清空旧选择，并可复制出处', () => {
  const store = new Map();
  const calls = { clipboard: [], toast: [], navigate: [] };
  const wx = {
    setClipboardData: (options) => { calls.clipboard.push(options.data); if (options.success) options.success(); },
    showToast: (options) => calls.toast.push(options.title),
    navigateBack: () => calls.navigate.push('back'),
    reLaunch: (options) => calls.navigate.push(options.url),
    getStorageSync: (key) => (store.has(key) ? store.get(key) : ''),
    setStorageSync: (key, value) => store.set(key, value),
  };
  globalThis.wx = wx;
  const filename = path.resolve('dist/pages/advancement/index.js');
  let page;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page: (options) => {
      page = { ...options, data: JSON.parse(JSON.stringify(options.data ?? {})) };
      page.setData = (patch) => {
        for (const [key, value] of Object.entries(patch)) {
          if (key.includes('.')) {
            const parts = key.split('.');
            let target = page.data;
            for (let index = 0; index < parts.length - 1; index += 1) target = target[parts[index]];
            target[parts[parts.length - 1]] = value;
            continue;
          }
          page.data[key] = value;
        }
      };
    },
    wx,
    getCurrentPages: () => [{}, {}],
    require: createRequire(filename),
    exports: {},
    console,
  }, { filename });

  page.onLoad();
  assert.equal(page.data.hasResult, true);
  assert.equal(page.data.result.behavior, 'answer');
  assert.equal(page.data.asked, '2026年广东普通专升本什么时候网上预报名？');

  // 这道示例题在新契约下直接回答：年份与地区按语料默认，答案本身就是「三个部分」那段原文。
  page.onExample({ currentTarget: { dataset: { value: '转段考核包括哪几个部分？' } } });
  assert.equal(page.data.result.behavior, 'answer', '示例题不再先反问年份地区');
  assert.equal(page.data.result.assumedYear, true, '默认出来的年份要能被页面识别');
  assert.equal(page.data.result.assumedRegion, true);
  assert.equal(page.data.result.resolvedScope.category, 'segmented_三二分段专升本转段');
  assert.match(page.data.result.answer, /三个部分/);
  // 已经是答案的结果不再接受范围选择（选择只对澄清结果生效），点旧选项不许改掉这屏内容。
  const beforeChoice = page.data.result;
  page.onChoice({ currentTarget: { dataset: { value: '2026 年广东省' } } });
  assert.equal(page.data.result, beforeChoice, '非澄清结果不吃范围选择');
  assert.match(page.data.result.answer, /三个部分/);

  page.onExample({ currentTarget: { dataset: { value: '三二分段报名是1月12日开始吗？' } } });
  assert.equal(page.data.result.behavior, 'clarify', '两类考试同时命中，类别仍要澄清');
  page.onChoice({ currentTarget: { dataset: { value: '三二分段专升本转段（高职升本科）' } } });
  assert.equal(page.data.question, '三二分段报名是1月12日开始吗？');
  assert.equal(page.data.asked, '三二分段报名是1月12日开始吗？', '保留原问题');
  assert.equal(page.data.result.behavior, 'answer', '类别确定后按语料默认年份地区直接回答，不再二次反问');
  assert.equal(page.data.result.assumedYear, true, '类别定下来之后年份仍是默认值，必须标出来');
  assert.equal(page.data.result.assumedRegion, true);
  assert.equal(page.data.result.resolvedScope.category, 'segmented_三二分段专升本转段');

  page.onCopySource({ currentTarget: { dataset: { url: page.data.result.citations[0].sourceUrl } } });
  assert.equal(calls.clipboard.length, 1);
  assert.deepEqual(calls.toast, ['原文链接已复制']);

  // 新问题清空上一题范围；比较题选择后不再循环分类。
  page.onExample({ currentTarget: { dataset: { value: '专升本和三二分段转段有什么区别？' } } });
  page.onChoice({ currentTarget: { dataset: { value: '普通专升本（专科毕业生统考）' } } });
  assert.equal(page.data.result.behavior, 'answer');
  assert.equal(page.data.result.resolvedScope.category, 'ordinary_专升本');
  assert.equal(page.data.result.assumedYear, true);
  assert.equal(page.data.asked, '专升本和三二分段转段有什么区别？');

  // 新题不沿用上一题的范围：先用「多年份」澄清把页面停在显式 2026 年上，再换一道示例题，
  // 新结果必须重新落回默认（两个 assumed 标记都在），而不是继承上一题的 2026。
  page.ask('2026和2027年广东普通专升本什么时候报名？');
  assert.equal(page.data.result.behavior, 'clarify');
  page.onChoice({ currentTarget: { dataset: { value: '2026 年' } } });
  assert.equal(page.data.result.behavior, 'answer');
  assert.equal(page.data.result.resolvedScope.year, 2026);
  assert.notEqual(page.data.result.assumedYear, true, '选定的年份不算默认');
  page.onExample({ currentTarget: { dataset: { value: '转段考核包括哪几个部分？' } } });
  assert.equal(page.data.result.behavior, 'answer');
  assert.equal(page.data.result.assumedYear, true, '新题不能沿用上一题选定的年份');
  assert.equal(page.data.result.assumedRegion, true, '新题不能沿用上一题选定的地区');
  assert.equal(page.data.asked, '转段考核包括哪几个部分？');
  page.onExample({ currentTarget: { dataset: { value: '三二分段报名是1月12日开始吗？' } } });
  page.onChoice({ currentTarget: { dataset: { value: '中高职贯通三二分段（中职升高职）' } } });
  assert.equal(page.data.result.behavior, 'refuse');
  assert.deepEqual(Array.from(store.keys()), [], '问答页不该往本机存储写东西');

  const app = JSON.parse(fs.readFileSync('dist/app.json', 'utf8'));
  assert.ok(app.pages.includes('pages/advancement/index'));
});
