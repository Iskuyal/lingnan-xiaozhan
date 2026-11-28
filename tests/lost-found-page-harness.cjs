/**
 * 失物招领页面测试的共用装载器（vm + wx 桩 + WXML 绑定解析）。
 *
 * 为什么要抽出来：阶段二的写入核对与页面事件验证要跨两个测试文件共用同一套装载逻辑，
 * 各写一份会让「事件形状」在不同文件里出现两种口径，而事件形状正是本轮要修的东西。
 *
 * WXML 解析只做一件事：按微信模板编译器的规则把 `data-*` 属性换算成运行时
 * `dataset` 键，用来断言「属性写法和 handler 读法」对得上。这条规则容易记错，
 * 所以实现写在这里而不是散在断言里：
 * - 属性名在解析阶段被整体小写（`data-postId` → `data-postid`）；
 * - `data-a-b` 在运行时折成 `dataset.aB`。
 * 两者叠加的结果是：只有「全小写、连字符分段」的属性名才能对上 camelCase 的读取键。
 */
'use strict';

const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

function instantiate(options) {
  const page = { ...options, data: JSON.parse(JSON.stringify(options.data ?? {})) };
  page.setData = (patch) => {
    for (const [key, value] of Object.entries(patch)) page.data[key] = value;
  };
  return page;
}

function wxStub() {
  const calls = { toast: [], modal: [], navigate: [], switchTab: [], back: 0, redirect: [] };
  const wx = {
    navigateTo: (options) => calls.navigate.push(options.url),
    navigateBack: (options) => {
      calls.back += 1;
      if (options && options.fail) calls.navigateFail = options.fail;
    },
    switchTab: (options) => calls.switchTab.push(options.url),
    redirectTo: (options) => calls.redirect.push(options.url),
    showToast: (options) => calls.toast.push(options.title),
    showModal: (options) => {
      calls.modal.push(options.title);
      if (options.success) options.success({ confirm: true });
    },
  };
  return { calls, wx };
}

/**
 * 加载页面并把服务层换成受控桩。
 * `service` 里给到的函数覆盖同名导出，其余原样透传——测试只关心它要验的那几个。
 */
function loadPage(route, stub, service = {}) {
  const filename = path.resolve(`dist/pages/${route}/index.js`);
  const localRequire = createRequire(filename);
  let page;
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    Page: (options) => { page = instantiate(options); },
    wx: stub.wx,
    getCurrentPages: () => [{}, {}],
    require(name) {
      const resolved = localRequire(name);
      if (name.includes('services/lost-found')) {
        return { ...resolved, ...service, __serviceOverridden: true };
      }
      return resolved;
    },
    exports: {},
    console,
    setTimeout: (fn) => { fn(); return 0; },
    clearTimeout: () => {},
    Promise,
  }, { filename });
  return page;
}

/** 微信模板编译器的属性名换算：整体小写。 */
function wxmlAttributeName(raw) {
  return raw.toLowerCase();
}

/** `data-post-id` → `postId`；`data-postid` → `postid`（这正是踩过的坑）。 */
function datasetKey(attribute) {
  const lowered = wxmlAttributeName(attribute);
  if (!lowered.startsWith('data-')) return '';
  const parts = lowered.slice('data-'.length).split('-').filter((one) => one !== '');
  if (parts.length === 0) return '';
  return parts[0] + parts.slice(1).map((one) => one.charAt(0).toUpperCase() + one.slice(1)).join('');
}

function readWxml(route) {
  return fs.readFileSync(path.resolve(`dist/pages/${route}/index.wxml`), 'utf8');
}

/**
 * 抽出一段 WXML 里所有带 `data-*` 的元素：返回 { tag, attributes, dataAttributes }。
 * 只做字符串级切分，够用于「属性名合法性」与「绑定到哪个 handler」两类断言。
 *
 * 同时带上**外层条件**:微信里 `wx:if` 常挂在包住按钮的 `view` 上(设计稿的
 * `claim-actions` 容器就是这样),只看按钮自身的属性会漏判。`outerCondition`
 * 取该元素之前最近一个带 `wx:if` / `wx:elif` 的开标签,够用于「这个按钮在什么状态下出现」。
 */
function dataBindings(markup) {
  const rows = [];
  for (const match of markup.matchAll(/<(button|view|text|input|textarea|picker)\b([^>]*)>/g)) {
    const attributes = {};
    for (const attr of match[2].matchAll(/([A-Za-z_:][-\w:.]*)\s*=\s*"([^"]*)"/g)) {
      attributes[attr[1]] = attr[2];
    }
    const dataAttributes = Object.keys(attributes).filter((name) => name.toLowerCase().startsWith('data-'));
    if (dataAttributes.length === 0) continue;
    const before = markup.slice(0, match.index);
    const outer = [...before.matchAll(/\bwx:(?:if|elif)\s*=\s*"([^"]*)"/g)].pop();
    rows.push({
      tag: match[1],
      attributes,
      dataAttributes,
      dataset: dataAttributes.map(datasetKey),
      handler: (attributes.bindtap || attributes.catchtap || '').trim(),
      outerCondition: outer === undefined ? '' : outer[1],
    });
  }
  return rows;
}

/**
 * 简化 WXML 渲染器。
 *
 * 为什么需要它:断言「受控拒绝态下表单与写入按钮不存在」不能靠字符串位置比较——
 * 那只能证明「这行字出现在另一行之后」,证明不了「这个状态下它不会被渲染」。
 * 只有真的按 `wx:if` / `wx:elif` / `wx:else` / `wx:for` 求值一遍,才能说元素在不在。
 *
 * 支持的子集刚好覆盖本项目用到的写法:
 * - `{{expr}}` 表达式(在 vm 上下文里按 `with(vars)` 求值);
 * - `wx:if` / `wx:elif` / `wx:else` 条件链(按兄弟顺序,`wx:elif` 只在前序分支未命中时求值);
 * - `wx:for` + `wx:key`(`item` / `index` 注入作用域;`*this` 表示取数组项本身);
 * - `<block>` 只作分组,自身不产出节点。
 *
 * 刻意不做:自定义组件、`wx:for-item` 改名、模板 include/import。用不到,做了反而
 * 让「渲染器自己可能错」成为新的不确定性来源。
 */

/** 把 WXML 切成元素与文本片段。注释与自闭合标签按微信语义处理。 */
function tokenizeWxml(markup) {
  const tokens = [];
  const source = markup.replace(/<!--[\s\S]*?-->/g, '');
  const pattern = /<\/?([A-Za-z][-\w:.]*)((?:"[^"]*"|'[^']*'|[^>"'])*)\/?>/g;
  let cursor = 0;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    if (match.index > cursor) {
      const text = source.slice(cursor, match.index).trim();
      if (text !== '') tokens.push({ kind: 'text', text });
    }
    const raw = match[0];
    const closing = raw.startsWith('</');
    const selfClosing = raw.endsWith('/>');
    const name = match[1];
    if (closing) {
      tokens.push({ kind: 'close', name });
    } else {
      tokens.push({ kind: 'open', name, attributes: parseAttributes(match[2]), selfClosing });
    }
    cursor = pattern.lastIndex;
  }
  if (cursor < source.length) {
    const text = source.slice(cursor).trim();
    if (text !== '') tokens.push({ kind: 'text', text });
  }
  return tokens;
}

/**
 * 解析属性。
 *
 * 必须同时处理**布尔属性**:`wx:else` 在 WXML 里不写值(`<block wx:else>`)。
 * 只匹配 `name="value"` 会把 `wx:else` 整个丢掉,于是「条件链的最后一支」被当成
 * 普通元素、无条件渲染——那会让「拒绝态里没有业务区」的断言永远失败,
 * 反过来也可能让本该渲染的分支消失。布尔属性统一记为 `''`。
 */
function parseAttributes(raw) {
  const attributes = {};
  for (const attr of raw.matchAll(/([A-Za-z_:][-\w:.]*)(?:\s*=\s*"([^"]*)")?/g)) {
    if (attr[0].trim() === '') continue;
    attributes[attr[1]] = attr[2] === undefined ? '' : attr[2];
  }
  return attributes;
}

/** 把 token 流组装成树。未闭合的标签按「到结尾为止」处理,不让解析错误静默变成假通过。 */
function parseWxml(markup) {
  const root = { kind: 'root', children: [] };
  const stack = [root];
  for (const token of tokenizeWxml(markup)) {
    const parent = stack[stack.length - 1];
    if (token.kind === 'text') {
      parent.children.push({ kind: 'text', text: token.text });
      continue;
    }
    if (token.kind === 'close') {
      // 只弹出配对的最近一层:WXML 允许省略部分闭合,不能因为一个不认识的闭合符丢掉整棵树。
      for (let index = stack.length - 1; index > 0; index -= 1) {
        if (stack[index].name === token.name) {
          stack.length = index;
          break;
        }
      }
      continue;
    }
    const node = { kind: 'element', name: token.name, attributes: token.attributes, children: [] };
    parent.children.push(node);
    if (!token.selfClosing && token.name !== 'input' && token.name !== 'image') stack.push(node);
  }
  return root;
}

function evaluateExpression(expression, scope) {
  const source = expression.replace(/^\{\{/, '').replace(/\}\}$/, '').trim();
  if (source === '') return '';
  try {
    // eslint-disable-next-line no-new-func
    const fn = new Function('__scope', `with (__scope) { return (${source}); }`);
    return fn(scope);
  } catch {
    // 求值失败当成 undefined:让断言看到「没渲染」,而不是把解析错误伪装成通过。
    return undefined;
  }
}

function attributeValue(raw, scope) {
  if (typeof raw !== 'string') return raw;
  const only = /^\s*\{\{([\s\S]*)\}\}\s*$/.exec(raw);
  if (only !== null && !only[1].includes('{{')) return evaluateExpression(only[1], scope);
  return raw.replace(/\{\{([\s\S]*?)\}\}/g, (_, expr) => String(evaluateExpression(expr, scope) ?? ''));
}

/**
 * 渲染并返回「实际出现在结果里的元素」列表。
 * 每个元素带 `name`、`attributes`(已求值)、`classes`、`handler`,便于按 id / class / 事件断言。
 */
function renderWxml(route, data) {
  const tree = parseWxml(readWxml(route));
  const rendered = [];
  renderChildren(tree.children, data, rendered);
  return rendered;
}

function renderChildren(children, scope, rendered) {
  // `wx:elif` / `wx:else` 只能看到「紧邻的前序 if 链是否已命中」。微信的规则是:
  // 链在遇到第一个**不带条件指令**的兄弟元素时结束;纯文本与空白不结束链。
  // 这一点很容易写错——写成「任何不带指令的节点都重置」,`wx:else` 就会被
  // 前面那个被跳过的 `wx:if` 块之外的元素挤掉,渲染出本该隐藏的内容。
  let chainMatched = false;
  let inChain = false;
  for (const child of children) {
    if (child.kind === 'text') continue;
    const attributes = child.attributes ?? {};
    const hasIf = Object.prototype.hasOwnProperty.call(attributes, 'wx:if');
    const hasElif = Object.prototype.hasOwnProperty.call(attributes, 'wx:elif');
    const hasElse = Object.prototype.hasOwnProperty.call(attributes, 'wx:else');

    if (hasIf) {
      inChain = true;
      chainMatched = Boolean(evaluateExpression(attributes['wx:if'], scope));
      if (!chainMatched) continue;
    } else if (hasElif) {
      if (!inChain) {
        // 没有前序 wx:if 的 wx:elif 在微信里是错误写法;这里按「不渲染」处理,不让它变成假通过。
        continue;
      }
      if (chainMatched) continue;
      chainMatched = Boolean(evaluateExpression(attributes['wx:elif'], scope));
      if (!chainMatched) continue;
    } else if (hasElse) {
      if (!inChain || chainMatched) continue;
      chainMatched = true;
    } else {
      inChain = false;
      chainMatched = false;
    }

    renderNode(child, scope, rendered);
  }
}

function renderNode(node, scope, rendered) {
  const attributes = node.attributes ?? {};
  const hasFor = Object.prototype.hasOwnProperty.call(attributes, 'wx:for');
  if (hasFor) {
    const list = attributeValue(attributes['wx:for'], scope);
    if (!Array.isArray(list) || list.length === 0) return;
    const keyExpression = attributes['wx:key'] ?? '';
    for (let index = 0; index < list.length; index += 1) {
      const item = list[index];
      const inner = { ...scope, item, index };
      if (keyExpression.trim() === '*this') inner.item = item;
      renderNode({ ...node, attributes: stripDirectives(attributes) }, inner, rendered);
    }
    return;
  }

  if (node.name !== 'block') {
    const evaluated = {};
    for (const [name, raw] of Object.entries(attributes)) {
      if (name.startsWith('wx:')) continue;
      evaluated[name] = attributeValue(raw, scope);
    }
    rendered.push({
      name: node.name,
      attributes: evaluated,
      id: typeof evaluated.id === 'string' ? evaluated.id : '',
      classes: typeof evaluated.class === 'string' ? evaluated.class : '',
      handler: typeof evaluated.bindtap === 'string'
        ? evaluated.bindtap
        : (typeof evaluated.catchtap === 'string' ? evaluated.catchtap : ''),
    });
  }
  renderChildren(node.children, scope, rendered);
}

/**
 * 渲染出「页面上真的能看到的文字」。
 *
 * 为什么需要它:断言文案时比 `class` 或整段 markup 字符串都不可靠——前者证明不了
 * 文字属于哪一支条件,后者连没渲染的分支一起匹配,于是「文案写错了」照样通过。
 * 这里按与 `renderWxml` 完全相同的条件求值走一遍,只收集真正渲染出来的文本节点。
 */
function renderTexts(route, data) {
  const tree = parseWxml(readWxml(route));
  const collected = [];
  collectTexts(tree.children, data, collected);
  return collected.map((text) => text.replace(/\s+/g, ' ').trim()).filter((text) => text !== '');
}

function collectTexts(children, scope, collected) {
  let chainMatched = false;
  let inChain = false;
  for (const child of children) {
    if (child.kind === 'text') {
      // 文本节点连同其中嵌的 `{{}}` 一起求值:`只认字面量`会把条件文案当成常量。
      const rendered = attributeValue(child.text, scope);
      if (typeof rendered === 'string') collected.push(rendered);
      continue;
    }
    const attributes = child.attributes ?? {};
    const hasIf = Object.prototype.hasOwnProperty.call(attributes, 'wx:if');
    const hasElif = Object.prototype.hasOwnProperty.call(attributes, 'wx:elif');
    const hasElse = Object.prototype.hasOwnProperty.call(attributes, 'wx:else');

    if (hasIf) {
      inChain = true;
      chainMatched = Boolean(evaluateExpression(attributes['wx:if'], scope));
      if (!chainMatched) continue;
    } else if (hasElif) {
      if (!inChain) continue;
      if (chainMatched) continue;
      chainMatched = Boolean(evaluateExpression(attributes['wx:elif'], scope));
      if (!chainMatched) continue;
    } else if (hasElse) {
      if (!inChain || chainMatched) continue;
      chainMatched = true;
    } else {
      inChain = false;
      chainMatched = false;
    }

    const hasFor = Object.prototype.hasOwnProperty.call(attributes, 'wx:for');
    if (hasFor) {
      const list = attributeValue(attributes['wx:for'], scope);
      if (!Array.isArray(list)) continue;
      for (let index = 0; index < list.length; index += 1) {
        collectTexts(child.children, { ...scope, item: list[index], index }, collected);
      }
      continue;
    }
    collectTexts(child.children, scope, collected);
  }
}

function stripDirectives(attributes) {
  const result = {};
  for (const [name, raw] of Object.entries(attributes)) {
    if (name === 'wx:for' || name === 'wx:key') continue;
    result[name] = raw;
  }
  return result;
}

module.exports = {
  instantiate,
  wxStub,
  loadPage,
  datasetKey,
  readWxml,
  dataBindings,
  renderWxml,
  renderTexts,
  parseWxml,
};
