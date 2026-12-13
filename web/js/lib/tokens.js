/* NEURAL ABYSS — tokens.js
 * 三种数据源，统一回调：
 *   demo   —— 本地合成（默认，双击文件即可跑）
 *   trace  —— data/trace.json 真实会话回放（需 http 服务）
 *   bridge —— SSE 实况（bridge/server.mjs + DSH 钩子）
 */
(function () {
  'use strict';
  var NL = (window.NL = window.NL || {});
  var U = NL.util;

  // 输出 token 素材：中文 + 代码 + 标点，像一个真模型在吐字
  var CORPUS = ('的 是 在 我 有 和 就 不 人 都 一 一个 上 也 很 到 说 要 去 你 会 着 没有 看 好 自己 这 那 因为 所以 但是 ' +
    '如果 那么 其实 可以 需要 应该 注意 关键 问题 结果 数据 计算 模型 推理 注意力 缓存 上下文 延迟 吞吐 批次 张量 权重 ' +
    '向量 矩阵 梯度 激活 归一化 残差 路由 专家 门控 采样 温度 概率 分布 序列 位置 编码 解码 层 头 维 段 ' +
    'the a of to and in is for with on that this it as be by from at or we you they not but if then else ' +
    'function const let var return if for while import export class async await new true false null ' +
    'const x = 1; return x * 2; for (let i = 0; i < n; i++) { sum += a[i]; } ' +
    'def forward(self, x): return self.norm(x + self.attn(x)) ' +
    '→ ⇒ ≤ ≥ ≈ ± × ÷ 0 1 2 3 4 5 6 7 8 9 . , ; : ( ) [ ] { } " \' ` ~ ! ? ' +
    '是的 对的 没错 我们 可以 看到 这个 时候 然后 接着 最后 首先 其次 总之 因此 也就是说 ' +
    'DeepSeek 推理 引擎 神经元 脉冲 张量并行 专家激活 稀疏 稠密 蒸馏 对齐 强化 学习 反馈 迭代').split(/\s+/).filter(Boolean);

  var CONF_POOL = [0.62, 0.71, 0.78, 0.84, 0.88, 0.91, 0.94, 0.97, 0.99];

  function create(opts) {
    opts = opts || {};
    var T = {
      mode: opts.mode || 'demo',
      connected: false,
      model: opts.model || 'deepseek-v3',
      session: opts.session || { id: 'session-local-demo', project: 'default-workspace', label: '本地合成' },
      running: false,
      timer: null,
      es: null,
      trace: null,
      traceIdx: 0,
      callIndex: 0,
      tot: { calls: 0, input: 0, cached: 0, output: 0 },
      stats: null
    };

    function emitToken(text, conf, meta) {
      T.onToken && T.onToken({
        text: text, conf: conf == null ? U.pick(CONF_POOL) : conf,
        t: performance.now() / 1000,
        meta: meta || null
      });
    }

    /* ---------------- demo ---------------- */
    var demoTimers = [];
    function clearDemo() { demoTimers.forEach(clearTimeout); demoTimers = []; }
    function later(fn, ms) { demoTimers.push(setTimeout(fn, ms)); }

    function demoCall() {
      if (T.mode !== 'demo') return;
      T.callIndex++;
      var prompt = 300 + Math.floor(Math.random() * 2600);
      var cached = Math.floor(prompt * (1.5 + Math.random() * 3.5));
      var outN = 60 + Math.floor(Math.random() * 220);
      var tps = 28 + Math.random() * 32;
      var info = {
        index: T.callIndex, model: T.model, promptTokens: prompt, cachedTokens: cached,
        outTokens: outN, tps: tps, ttftMs: 180 + Math.random() * 520
      };
      T.tot.calls++; T.tot.input += prompt; T.tot.cached += cached;
      T.onCallStart && T.onCallStart(info);

      var gap = 1000 / tps;
      var t = 0, emitted = 0;
      function tick() {
        if (T.mode !== 'demo') return;
        var jitter = gap * (0.55 + Math.random() * 0.95);
        t += jitter;
        // 偶尔爆一小簇（真实流式常成簇到达）
        var burst = Math.random() < 0.16 ? 2 + ((Math.random() * 3) | 0) : 1;
        for (var b = 0; b < burst && emitted < outN; b++) {
          emitted++;
          emitToken(U.pick(CORPUS));
        }
        T.tot.output += burst;
        if (emitted < outN) later(tick, jitter);
        else {
          later(function () {
            T.onCallEnd && T.onCallEnd({
              index: T.callIndex, outTokens: outN, tps: tps, ttftMs: info.ttftMs,
              promptTokens: prompt, cachedTokens: cached
            });
            later(demoCall, 260 + Math.random() * 620);
          }, 260);
        }
      }
      later(tick, info.ttftMs);
    }

    /* ---------------- trace ---------------- */
    function loadTrace() {
      return fetch('data/trace.json', { cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (j) { T.trace = j; T.stats = j.stats || null; return j; });
    }

    function traceRun() {
      if (!T.trace) return;
      var calls = T.trace.calls;
      var idx = 0;
      // 真实数据里 cached 是会话累计口径，直接除 128k 会恒定 100%；
      // 这里用「本次调用峰值」推导一个合理的上下文上限，进度条才有意义。
      var peak = 0;
      for (var pk = 0; pk < calls.length; pk++) {
        var used = (calls[pk].cached || 0) + (calls[pk].input || 0);
        if (used > peak) peak = used;
      }
      T.ctxMax = Math.max(128000, Math.round(peak * 1.08 / 1000) * 1000);
      T.session = {
        id: T.trace.session || 'session-trace',
        project: T.trace.project || 'trace',
        label: '真实回放'
      };
      T.model = T.trace.model || T.model;
      T.tot = { calls: 0, input: 0, cached: 0, output: 0 };

      function step() {
        if (T.mode !== 'trace') return;
        var c = calls[idx % calls.length];
        idx++;
        T.callIndex++;
        var outN = Math.max(4, Math.min(c.output || 8, 260));
        var gapMs = c.gapMs || 1200;
        var info = {
          index: T.callIndex, model: T.model, promptTokens: c.input, cachedTokens: c.cached,
          outTokens: c.output, tps: outN / Math.max(0.4, Math.min(gapMs / 1000, 8)),
          ttftMs: U.clamp(gapMs * 0.12, 120, 900)
        };
        T.tot.calls++; T.tot.input += c.input || 0; T.tot.cached += c.cached || 0;
        T.onCallStart && T.onCallStart(info);

        var per = U.clamp(gapMs / outN, 16, 220);
        var emitted = 0;
        function tick() {
          if (T.mode !== 'trace') return;
          var burst = Math.random() < 0.2 ? 2 : 1;
          for (var b = 0; b < burst && emitted < outN; b++) { emitted++; emitToken(U.pick(CORPUS)); }
          T.tot.output += burst;
          if (emitted < outN) later(tick, per);
          else {
            later(function () {
              T.onCallEnd && T.onCallEnd(info);
              later(step, U.clamp(gapMs * 0.20, 320, 1400));
            }, 200);
          }
        }
        later(tick, info.ttftMs);
      }
      step();
    }

    /* ---------------- bridge ---------------- */
    // 探测本机桥接服务：页面同源时直接读 /health
    T.probeBridge = function () {
      if (typeof fetch !== 'function' || location.protocol === 'file:') {
        return Promise.resolve({ ok: false, reason: 'file:// 下无法探测' });
      }
      return fetch('health', { cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (j) {
          var fresh = j.lastEvent && j.lastEvent._rx && (Date.now() - j.lastEvent._rx) < 3600 * 1000;
          return { ok: !!j.ok, ingest: j.ingest || 0, last: j.lastEvent || null, fresh: !!fresh };
        })
        .catch(function (e) { return { ok: false, reason: String(e && e.message || e) }; });
    };

    function bridgeRun() {
      try { T.es && T.es.close(); } catch (e) {}
      T.seen = 0;
      // 回执：每 5 秒把"画面自己收到了多少"发回桥接，便于不打开页面也能确认链路
      if (T._reportTimer) clearInterval(T._reportTimer);
      T._reportTimer = setInterval(function () {
        if (T.mode !== 'bridge') return;
        var payload = JSON.stringify({
          type: 'viz.stats', mode: T.mode, connected: !!T.connected,
          calls: T.tot.calls, tokens: T.tot.output, seen: T.seen || 0,
          lastType: T.lastType || null, at: Date.now(),
          rs: T.es ? T.es.readyState : -1, opens: T.opens || 0, errs: T.errs || 0
        });
        try {
          if (typeof fetch === 'function') {
            fetch('/ingest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload })
              .catch(function () {});
          }
        } catch (e) {}
      }, 10000);
      var es = new EventSource('/events');
      T.es = es;
      es.onopen = function () {
        T.connected = true;
        T.opens = (T.opens || 0) + 1;
        T.onStatus && T.onStatus('bridge-online');
        console.log('[abyss] bridge connected');
      };
      es.onerror = function () {
        T.connected = false;
        T.errs = (T.errs || 0) + 1;
        T.onStatus && T.onStatus('bridge-offline');
      };
      es.onmessage = function (ev) {
        var d;
        try { d = JSON.parse(ev.data); } catch (e) { return; }
        if (!d || !d.type) return;
        T.lastType = d.type;
        T.seen = (T.seen || 0) + 1;
        if (d.type === 'call.start') {
          T.callIndex++;
          T._callAt = performance.now();
          T._firstTokAt = 0;
          if (d.model) T.model = d.model;
          if (d.session) T.session = { id: d.session, project: d.project || T.session.project, label: 'live' };
          T.tot.calls++;
          T.tot.input += d.promptTokens || 0;
          T.tot.cached += d.cachedTokens || 0;
          T.onCallStart && T.onCallStart({
            index: T.callIndex, model: T.model,
            promptTokens: d.promptTokens || 0, cachedTokens: d.cachedTokens || 0,
            outTokens: d.outTokens || 0, tps: 0, ttftMs: 0
          });
        } else if (d.type === 'token') {
          if (!T._firstTokAt) T._firstTokAt = performance.now();
          T.tot.output++;
          T.onToken && T.onToken({
            text: d.text || '·', conf: d.conf, t: performance.now() / 1000,
            meta: { phase: d.phase, kind: d.kind, i: d.i, topk: d.topk, layerFlash: d.layerFlash }
          });
        } else if (d.type === 'call.usage') {
          // 流式协议只在末尾给 usage：这里补上真实 prompt / 缓存长度
          if (T.onUsage) {
            T.onUsage({
              promptTokens: d.inputTokens || 0,
              cachedTokens: d.cachedTokens || 0,
              outTokens: d.outputTokens || 0,
              totalTokens: d.totalTokens || 0
            });
          }
        } else if (d.type === 'call.end') {
          T.onCallEnd && T.onCallEnd({
            index: T.callIndex, outTokens: d.outTokens || 0, tps: d.tps || 0,
            ttftMs: d.ttftMs || (T._firstTokAt && T._callAt ? T._firstTokAt - T._callAt : 0),
            promptTokens: d.promptTokens || 0, cachedTokens: d.cachedTokens || 0,
            elapsedMs: d.elapsedMs || 0
          });
        }
      };
    }

    /* ---------------- 控制 ---------------- */
    T.start = function (mode) {
      T.stop();
      T.mode = mode;
      T.running = true;
      if (mode === 'demo') { T.connected = true; demoCall(); }
      else if (mode === 'trace') {
        loadTrace().then(function () {
          T.connected = true;
          if (T.stats) console.log('[abyss] trace stats', T.stats);
          traceRun();
        }).catch(function (err) {
          console.warn('[abyss] trace load failed → demo', err);
          T.connected = false;
          T.onStatus && T.onStatus('trace-missing');
          T.start('demo');
        });
      } else if (mode === 'bridge') { bridgeRun(); }
    };

    T.stop = function () {
      T.running = false;
      clearDemo();
      if (T.es) { try { T.es.close(); } catch (e) {} T.es = null; }
      T.connected = false;
    };

    T.setHandlers = function (h) {
      T.onCallStart = h.onCallStart; T.onToken = h.onToken;
      T.onCallEnd = h.onCallEnd; T.onStatus = h.onStatus; T.onUsage = h.onUsage;
    };

    T.poke = function () {
      // 手动触发一次"伪调用"（按空格时用）
      if (T.mode !== 'demo') { T.start(T.mode); return; }
      clearDemo();
      demoCall();
    };

    return T;
  }

  NL.Tokens = { create: create, CORPUS: CORPUS };
})();
