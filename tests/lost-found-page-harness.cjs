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

module.exports = {
  instantiate,
  wxStub,
  loadPage,
  datasetKey,
  readWxml,
  dataBindings,
};
