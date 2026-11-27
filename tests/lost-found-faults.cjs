/**
 * 确定性故障注入（阶段二复审修复用）。
 *
 * 为什么单独成文件:本轮要复现的四类失败都发生在**两个持久化动作之间**——
 * 占位之后读回执、业务表写入之后回读、核对读完回执读占位、业务成功后先标占位再落回执。
 * 这类窗口靠「并发跑两遍碰运气」测不出来,只能按集合 + 调用序精确注入。
 *
 * 注入规则按「集合 / 目标 / 第几次」匹配:
 * - `target`:`add` | `doc.get` | `doc.update` | `doc.remove` | `where.update` | `where.get`;
 * - `skip`:先放行几次（用于「第一次读回执成功、第二次读超时」这种序列）;
 * - `times`:注入几次（缺省 1）;
 * - `mode`:`throw` 抛读/写失败（errCode 明确不是「文档不存在」）,`zero` 命中 0 行,
 *   `lose-response` 真写入但把响应换成异常,`pause` 卡住等 `release()`,
 *   `hook` 执行自定义动作（用于「核对两次读之间,写入正好落地」）。
 *
 * 恢复用 `restore()`:所有注入一次性撤掉,后续调用回到真实内存桩。
 */
'use strict';

function readFailure(message = '数据库读失败: connection reset') {
  const error = new Error(message);
  error.errCode = -500001;
  return error;
}

function writeFailure(message = '数据库写失败: backend timeout') {
  const error = new Error(message);
  error.errCode = -500002;
  return error;
}

function createFaults(db) {
  const originals = db.collection.bind(db);
  const rules = [];

  function pick(collection, target, payload) {
    for (const rule of rules) {
      if (rule.collection !== collection || rule.target !== target) continue;
      if (rule.remaining !== undefined && rule.remaining <= 0) continue;
      if (rule.when !== undefined && rule.when(payload) !== true) continue;
      rule.seen = (rule.seen ?? 0) + 1;
      if (rule.seen <= (rule.skip ?? 0)) continue;
      if (rule.remaining !== undefined) rule.remaining -= 1;
      return rule;
    }
    return null;
  }

  function apply(rule, fallback) {
    const mode = rule.mode ?? 'throw';
    if (mode === 'throw') throw (rule.error ?? readFailure(rule.message));
    if (mode === 'zero') return { stats: { updated: 0, removed: 0 } };
    if (mode === 'hook') return rule.act(fallback);
    return fallback.run();
  }

  db.collection = (name) => {
    const real = originals(name);
    const proxy = { ...real };

    proxy.add = async (options) => {
      const rule = pick(name, 'add', { data: options === undefined ? undefined : options.data });
      if (rule === null) return real.add(options);
      if ((rule.mode ?? 'throw') === 'lose-response') {
        // 真写进去了,但响应没有回到调用方——「已落库 + 结果未知」的标准形状。
        await real.add(options);
        throw writeFailure('网络中断:响应没有回到客户端');
      }
      return apply(rule, { run: () => real.add(options) });
    };

    proxy.doc = (id) => {
      const scoped = real.doc(id);
      return {
        async get() {
          const rule = pick(name, 'doc.get', { id });
          if (rule === null) return scoped.get();
          return apply(rule, { run: () => scoped.get() });
        },
        async update(options) {
          const rule = pick(name, 'doc.update', { id, data: options === undefined ? undefined : options.data });
          if (rule === null) return scoped.update(options);
          return apply(rule, { run: () => scoped.update(options) });
        },
        async remove() {
          const rule = pick(name, 'doc.remove', { id });
          if (rule === null) return scoped.remove();
          return apply(rule, { run: () => scoped.remove() });
        },
      };
    };

    proxy.where = (query) => {
      const scoped = real.where(query);
      return {
        async get() {
          const rule = pick(name, 'where.get', { query });
          if (rule === null) return scoped.get();
          return apply(rule, { run: () => scoped.get() });
        },
        async count() {
          return scoped.count();
        },
        async update(options) {
          const rule = pick(name, 'where.update', {
            query,
            data: options === undefined ? undefined : options.data,
          });
          if (rule === null) return scoped.update(options);
          return apply(rule, { run: () => scoped.update(options) });
        },
        async remove(options) {
          const rule = pick(name, 'where.remove', { query });
          if (rule === null) return scoped.remove(options);
          return apply(rule, { run: () => scoped.remove(options) });
        },
        orderBy() {
          return scoped.orderBy();
        },
      };
    };

    return proxy;
  };

  return {
    /** 注入一次（后续恢复真实行为）。 */
    once(rule) {
      rules.push({ times: 1, remaining: 1, ...rule });
      return this;
    },
    /** 注入 `times` 次;不传就是「一直失败」,直到 `restore()`。 */
    times(rule, count) {
      rules.push({ ...rule, remaining: count });
      return this;
    },
    /** 一直注入,直到 `restore()`。 */
    always(rule) {
      rules.push({ ...rule });
      return this;
    },
    /** 卡住某次调用,直到 `release()`;返回等待「真的停住了」的信号。 */
    pause(rule) {
      let release;
      let markPaused;
      const gate = new Promise((resolve) => { release = resolve; });
      const paused = new Promise((resolve) => { markPaused = resolve; });
      rules.push({
        times: 1,
        remaining: 1,
        mode: 'hook',
        ...rule,
        act: async (fallback) => {
          markPaused();
          await gate;
          return fallback.run();
        },
      });
      return { paused, release: () => release() };
    },
    /** 自定义动作:`act({ run })` 里可以先做别的事,再决定返回什么。 */
    hook(rule) {
      rules.push({ times: 1, remaining: 1, mode: 'hook', ...rule });
      return this;
    },
    reset() {
      rules.length = 0;
    },
    restore() {
      rules.length = 0;
      db.collection = originals;
    },
  };
}

module.exports = { createFaults, readFailure, writeFailure };
