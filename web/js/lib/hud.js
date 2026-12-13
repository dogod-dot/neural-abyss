/* ============================================================================
   NEURAL ABYSS — HUD  ·  js/lib/hud.js
   window.NL.HUD = { mount(rootEl), update(state), toast(text), setMode(mode) }

   * classic script（非 ES module），零外部依赖、零资源加载
   * DOM 只在 mount 时用模板字符串建一次；之后只改 textContent / transform / class
   * update() 内部节流到 32Hz，数值 ~0.15s lerp 追赶，条只动 transform:scaleX
   ========================================================================== */
(function (global) {
  'use strict';

  var NL = (global.NL = global.NL || {});
  var doc = global.document;
  if (!doc) return;

  var SELF_SRC = (doc.currentScript && doc.currentScript.src) || '';

  var CFG = {
    hz: 32,               /* 内部刷新率上限 */
    lerp: 0.15,           /* 计数类数值的追赶时间常数（秒） */
    wave: 0.055,          /* 层激活的追赶时间常数：波前扫得快，0.15 会把 11 层抹平成一条 */
    tokensWide: 28,       /* 宽屏 token 上限 */
    tokensNarrow: 12,     /* 窄屏 token 上限 */
    attRows: 6,           /* 注意力行数 */
    miniCells: 8,         /* 窄屏迷你层条格数 */
    attSwapMs: 170,       /* 注意力标签最小换行间隔，压住视觉抖动 */
    idleFrames: 40        /* 连续多少帧没有 update() 才停 rAF（宿主低频推送时数值仍按 32Hz 缓动） */
  };

  /* ---------------------------------------------------------------- utils */

  function num(v, d) { v = +v; return isFinite(v) ? v : (d || 0); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function el(tag, cls) { var n = doc.createElement(tag); if (cls) n.className = cls; return n; }
  function pad2(v) { v = Math.round(num(v)); return v < 10 ? '0' + v : String(v); }

  /* 只在字符串真的变了才写 textContent（省 reflow） */
  function setText(node, str) {
    if (!node) return;
    str = String(str);
    if (node.__nlText === str) return;
    node.__nlText = str;
    node.textContent = str;
  }

  function f1(v) { return num(v).toFixed(1); }
  function f2(v) { return num(v).toFixed(2); }

  /* 812345 -> 812.3k   7401200 -> 7.40M   91234 -> 91.2k   128 -> 128 */
  function compact(v) {
    v = num(v);
    var a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(1) + 'k';
    return String(Math.round(v));
  }

  /* session-a1b2c3d4 -> a1b2c3d4… （前 8 位 + 省略号） */
  function shortId(id) {
    if (id === undefined || id === null || id === '') return '—';
    var s = String(id).replace(/^session[-_:]/i, '');
    return s.length > 8 ? s.slice(0, 8) + '…' : s;
  }

  /* 层名：优先用宿主给的 state.layerNames（真机 11 段的权威名字），
     没有才退回推断（EMBED / ATT·NN / MOE·NN / LOGITS）。 */
  function layerName(i, n, names) {
    if (names && names[i]) return String(names[i]);
    if (i === 0) return 'EMBED';
    if (i === n - 1) return n > 2 ? 'LOGITS' : 'OUT';
    var k = i - 1;
    return (k % 2 === 0 ? 'ATT·' : 'MOE·') + pad2((k - (k % 2)) / 2);
  }

  /* 收尾标点：token 之间那 0.15em 不该出现在标点前面 */
  var PUNC = '，。、；：？！）】｝〉》」』’”…—～·,.;:?!)]}';

  /* ------------------------------------------------------- lerp channels */

  function Chan(node, fmt, snap) {
    this.node = node;
    this.fmt = fmt;
    this.cur = snap ? num(snap) : 0;
    this.target = this.cur;
    this.last = null;
  }
  Chan.prototype.set = function (v) { this.target = num(v); };
  Chan.prototype.step = function (a) {
    var d = this.target - this.cur;
    if (d !== 0) this.cur += d * a;
    var s = this.fmt(this.cur);
    if (s !== this.last) {
      this.last = s;
      if (this.node) this.node.textContent = s;
    }
  };

  /* 条：只改 transform，不碰 layout */
  function Bar(node) {
    this.node = node;
    this.cur = 0;
    this.last = -1;
  }
  Bar.prototype.step = function (v, a) {
    var d = v - this.cur;
    if (d !== 0) this.cur += d * a;
    if (Math.abs(this.cur - this.last) > 0.0012) {
      this.last = this.cur;
      this.node.style.transform = 'scaleX(' + (this.cur < 0.0006 ? 0 : this.cur).toFixed(4) + ')';
    }
  };

  /* ------------------------------------------------------------------ DOM */

  var SHELL = [
    '<div class="nl-top">',
    '  <div class="nl-brand">',
    '    <b>NEURAL ABYSS</b>',
    '    <small>// DEEPSEEK INFERENCE TRACE</small>',
    '  </div>',
    '  <div class="nl-meta">',
    '    <div class="nl-model"><span class="nl-dot" data-ref="dot" data-phase="idle"></span>',
    '      <span class="nl-model__name" data-ref="model">—</span></div>',
    '    <span class="nl-sep"></span>',
    '    <div class="nl-chip"><span class="k">会话</span><span class="v" data-ref="session">—</span></div>',
    '    <div class="nl-chip nl-chip--proj"><span class="k">项目</span><span class="v" data-ref="project">—</span></div>',
    '    <span class="nl-mode" data-ref="mode" data-mode="demo">DEMO</span>',
    '    <span class="nl-conn" data-ref="conn" title="已连接"></span>',
    '    <span class="nl-fps"><span data-ref="fps">0.0</span> FPS</span>',
    '  </div>',
    '</div>',

    '<div class="nl-mini" data-ref="mini"></div>',

    '<section class="nl-panel nl-left">',
    '  <div class="nl-corners"><i></i><i></i><i></i><i></i></div>',
    '  <div class="nl-head"><span class="nl-head__pip"></span><h2>层激活</h2>',
    '    <span class="nl-head__meta" data-ref="layerMeta">—</span></div>',
    '  <div class="nl-layers" data-ref="layers" data-dense="0"></div>',
    '</section>',

    '<section class="nl-panel nl-right">',
    '  <div class="nl-corners"><i></i><i></i><i></i><i></i></div>',
    '  <div class="nl-sec">',
    '    <div class="nl-head"><span class="nl-head__pip"></span><h3>MOE 门控</h3>',
    '      <span class="nl-head__meta" data-ref="moeMeta">—</span></div>',
    '    <div class="nl-moe" data-ref="moe"></div>',
    '  </div>',
    '  <div class="nl-sec">',
    '    <div class="nl-head"><span class="nl-head__pip"></span><h3>注意力</h3>',
    '      <span class="nl-head__meta" data-ref="attMeta">—</span></div>',
    '    <div class="nl-att" data-ref="att"></div>',
    '  </div>',
    '  <div class="nl-sec">',
    '    <div class="nl-head"><span class="nl-head__pip"></span><h3>TOKEN 流</h3>',
    '      <span class="nl-head__meta" data-ref="tokMeta">—</span></div>',
    '    <div class="nl-tok" data-ref="tokens"></div>',
    '  </div>',
    '</section>',

    '<div class="nl-bottom">',
    '  <div class="nl-stat"><span class="k">调用</span><span class="v" data-ref="calls">#0</span></div>',
    '  <div class="nl-stat"><span class="k">输入</span><span class="v" data-ref="input">0</span></div>',
    '  <div class="nl-stat"><span class="k">缓存</span><span class="v" data-ref="cached">0</span></div>',
    '  <div class="nl-stat"><span class="k">输出</span><span class="v" data-ref="output">0</span></div>',
    '  <span class="nl-vsep"></span>',
    '  <div class="nl-stat nl-stat--live"><span class="v" data-ref="tps">0.0</span>',
    '    <span class="k">tok/s</span></div>',
    '  <div class="nl-stat"><span class="k">TTFT</span><span class="v" data-ref="ttft">0ms</span></div>',
    '  <div class="nl-ctx">',
    '    <span class="k">上下文</span>',
    '    <span class="nl-ctx__track" data-ref="ctxtrack"><i data-ref="ctxfill"></i></span>',
    '    <span class="v" data-ref="ctxpct">0.00%</span>',
    '  </div>',
    '</div>',

    '<div class="nl-toasts" data-ref="toasts"></div>'
  ].join('\n');

  /* --------------------------------------------------------------- state */

  var refs = {};
  var rows = [];            /* 层行 */
  var mini = [];            /* 窄屏 8 格 */
  var moe = [];             /* 8 个专家格 */
  var att = [];             /* 注意力行 */
  var tokPool = [];         /* token 节点池 */
  var chans = {};
  var ctxBar = null;
  var seen = new Map();     /* token 去重 */

  var wrap = null;
  var mounted = false;
  var latest = null;
  var raf = 0;
  var lastTick = 0;
  var pending = 0;
  var idleFrames = 0;
  var errWarned = false;

  var rowCount = -1;
  var lastNameRef = null;
  var hotIdx = -1;
  var tokMax = CFG.tokensWide;
  var forcedMode = null;
  var lastModeKey = '';
  var lastPhase = '';
  var lastConnOff = null;
  var attKey = '';
  var attSwapAt = -1e9;
  var moeHotCount = -1;
  var ctxCallIdx = null;
  var ctxHold = 0;

  var STATS = { paints: 0, frames: 0, fails: 0, lastPaintAt: 0 };

  var mqNarrow = global.matchMedia ? global.matchMedia('(max-width: 759px)') : null;

  /* ------------------------------------------------------------ builders */

  function ref(name) { return wrap.querySelector('[data-ref="' + name + '"]'); }

  function buildLayers(n, names) {
    var host = refs.layers;
    while (host.firstChild) host.removeChild(host.firstChild);
    rows = [];
    host.setAttribute('data-dense', n > 18 ? '1' : '0');
    host.setAttribute('data-airy', n > 0 && n <= 12 ? '1' : '0');

    for (var i = 0; i < n; i++) {
      var r = el('div', 'nl-layer');
      r.style.setProperty('--sd', (-(i * 0.41) % 3.4).toFixed(2) + 's');

      var name = el('span', 'nl-layer__name');
      name.textContent = layerName(i, n, names);

      var track = el('span', 'nl-layer__track');
      var fill = el('i');
      track.appendChild(fill);

      var val = el('span', 'nl-layer__val');
      val.textContent = '0.00';

      r.appendChild(name);
      r.appendChild(track);
      r.appendChild(val);
      host.appendChild(r);

      rows.push({ root: r, fill: fill, val: val, bar: new Bar(fill), vText: '' });
    }
    rowCount = n;
    if (hotIdx >= n) hotIdx = -1;
    setText(refs.layerMeta, n + ' 层');
  }

  function buildMini() {
    var host = refs.mini;
    while (host.firstChild) host.removeChild(host.firstChild);
    mini = [];
    for (var i = 0; i < CFG.miniCells; i++) {
      var c = el('span', 'nl-mini__c');
      var f = el('i');
      c.appendChild(f);
      host.appendChild(c);
      mini.push(new Bar(f));
    }
  }

  function buildMoe() {
    var host = refs.moe;
    while (host.firstChild) host.removeChild(host.firstChild);
    moe = [];
    for (var i = 0; i < 8; i++) {
      var cell = el('div', 'nl-gate');
      cell.title = '专家 E' + i;
      var box = el('span', 'nl-gate__box');
      var w = el('span', 'nl-gate__w');
      w.textContent = '0.00';
      cell.appendChild(box);
      cell.appendChild(w);
      host.appendChild(cell);
      moe.push({ root: cell, ch: new Chan(w, f2), hot: false });
    }
  }

  function buildAtt() {
    var host = refs.att;
    while (host.firstChild) host.removeChild(host.firstChild);
    att = [];
    for (var i = 0; i < CFG.attRows; i++) {
      var r = el('div', 'nl-att__row');
      var pair = el('span', 'nl-att__pair');
      var f = el('b');
      var arrow = el('em');
      arrow.textContent = '→';
      var t = el('b');
      pair.appendChild(f);
      pair.appendChild(arrow);
      pair.appendChild(t);

      var bar = el('span', 'nl-att__bar');
      var fill = el('i');
      bar.appendChild(fill);

      var w = el('span', 'nl-att__w');
      w.textContent = '0.00';

      r.appendChild(pair);
      r.appendChild(bar);
      r.appendChild(w);
      r.style.display = 'none';
      host.appendChild(r);

      att.push({ root: r, f: f, t: t, ch: new Chan(w, f2), bar: new Bar(fill), on: false });
    }
  }

  function buildChans() {
    chans.calls = new Chan(refs.calls, function (v) { return '#' + Math.round(v); });
    chans.input = new Chan(refs.input, compact);
    chans.cached = new Chan(refs.cached, compact);
    chans.output = new Chan(refs.output, compact);
    chans.tps = new Chan(refs.tps, f1);
    chans.ttft = new Chan(refs.ttft, function (v) { return Math.round(v) + 'ms'; });
    chans.ctxpct = new Chan(refs.ctxpct, function (v) { return v.toFixed(2) + '%'; });
    chans.fps = new Chan(refs.fps, f1);
    ctxBar = new Bar(refs.ctxfill);
  }

  /* ------------------------------------------------------------- writers */

  function applyMode(s) {
    var mode = String(forcedMode || (s && s.mode) || 'demo').toLowerCase();
    var off = mode === 'bridge' && !!(s && s.connected === false);
    var key = mode + '|' + (off ? 1 : 0);
    if (key === lastModeKey) return;
    lastModeKey = key;
    setText(refs.mode, off ? 'BRIDGE · 未连接' : mode.toUpperCase());
    refs.mode.setAttribute('data-mode', mode);
    if (off) refs.mode.classList.add('is-off');
    else refs.mode.classList.remove('is-off');
  }

  function trimTokens() {
    while (tokPool.length > tokMax) {
      var n = tokPool.shift();
      if (n && n.parentNode) n.parentNode.removeChild(n);
    }
    setText(refs.tokMeta, tokPool.length + ' / ' + tokMax);
  }

  function pumpTokens(list) {
    if (!list || !list.length) { trimTokens(); return; }
    for (var i = 0; i < list.length; i++) {
      var tk = list[i];
      if (!tk) continue;
      var key = tk.id + '|' + tk.t + '|' + tk.text;
      if (seen.has(key)) continue;
      seen.set(key, 1);
      var node = el('span', 'nl-tok__t');
      var txt = tk.text === undefined || tk.text === null ? '' : String(tk.text);
      node.textContent = txt;
      if (txt.length === 1 && PUNC.indexOf(txt) >= 0) node.className = 'nl-tok__t punc';
      if (num(tk.conf, 0) > 0.86) node.classList.add('hi');
      refs.tokens.appendChild(node);
      tokPool.push(node);
    }
    if (seen.size > 220) {
      var it = seen.keys();
      for (var d = 0; d < 80; d++) seen.delete(it.next().value);
    }
    trimTokens();
  }

  function pumpAtt(list, a, nowTs, frozen) {
    if (!list || !list.length) {
      for (var z = 0; z < att.length; z++) {
        if (att[z].on) { att[z].on = false; att[z].root.style.display = 'none'; }
        att[z].ch.set(0);
        att[z].ch.step(a);
        att[z].bar.step(0, a);
      }
      if (attKey !== '') { attKey = ''; setText(refs.attMeta, '—'); }
      return;
    }

    var last = list[list.length - 1];
    var key = last.from + '>' + last.to;

    /* 用帧时钟判定节流（不用 performance.now，避免和驱动方时间源不一致）。
       首次渲染（attKey 为空）即使处于暂停也要把行显示出来。 */
    if ((!frozen || attKey === '') && key !== attKey && nowTs - attSwapAt >= CFG.attSwapMs) {
      attKey = key;
      attSwapAt = nowTs;
      var take = Math.min(att.length, list.length);
      for (var i = 0; i < att.length; i++) {
        var item = i < take ? list[list.length - 1 - i] : null;
        var r = att[i];
        if (!item) {
          if (r.on) { r.on = false; r.root.style.display = 'none'; }
          continue;
        }
        if (!r.on) { r.on = true; r.root.style.display = ''; }
        setText(r.f, '#' + pad2(item.from));
        setText(r.t, '#' + pad2(item.to));
      }
      setText(refs.attMeta, take + ' / ' + CFG.attRows);
    }

    for (var j = 0; j < att.length; j++) {
      var it = j < list.length ? list[list.length - 1 - j] : null;
      var w = it ? clamp(num(it.w), 0, 1) : 0;
      att[j].ch.set(w);
      att[j].ch.step(a);
      att[j].bar.step(w, a);
    }
  }

  function pumpMoe(list, a) {
    var hotCount = 0;
    for (var i = 0; i < moe.length; i++) {
      var e = list && list[i];
      var w = e ? num(e.w) : 0;
      var hot = !!(e && e.hot);
      if (hot) hotCount++;
      if (moe[i].hot !== hot) {
        moe[i].hot = hot;
        if (hot) moe[i].root.classList.add('is-hot');
        else moe[i].root.classList.remove('is-hot');
      }
      moe[i].ch.set(w);
      moe[i].ch.step(a);
    }
    if (hotCount !== moeHotCount) {
      moeHotCount = hotCount;
      setText(refs.moeMeta, hotCount + ' 活跃');
    }
  }

  /* 把 n 层压成 8 格（窄屏迷你条） */
  function bucketCells(arr, n) {
    var out = [];
    for (var c = 0; c < CFG.miniCells; c++) {
      var i0 = Math.floor((c * n) / CFG.miniCells);
      var i1 = Math.max(i0 + 1, Math.floor(((c + 1) * n) / CFG.miniCells));
      var m = 0;
      for (var i = i0; i < i1 && i < n; i++) {
        var v = num(arr[i]);
        if (v > m) m = v;
      }
      out.push(clamp(m, 0, 1));
    }
    return out;
  }

  /* --------------------------------------------------------------- paint */

  function paint(s, dts, nowTs) {
    var frozen = !!(doc.body && doc.body.classList && doc.body.classList.contains('paused'));
    /* 暂停时不再跟新数据，但先花 ~0.6s 把数字落到真值上再定格，
       否则会定格在动画中间（例如真值 0.9、屏上是 0.60）。 */
    var a = frozen ? 0.28 : 1 - Math.exp(-dts / CFG.lerp);
    var aw = frozen ? 0.3 : 1 - Math.exp(-dts / CFG.wave);
    var mdl = s.model || {};
    var ses = s.session || {};
    var call = s.call || {};
    var tot = s.tot || {};

    /* --- top ------------------------------------------------------------ */
    setText(refs.model, mdl.name ? String(mdl.name) : '—');
    setText(refs.session, shortId(ses.id));
    setText(refs.project, ses.project ? String(ses.project) : '—');
    applyMode(s);

    var phase = String(call.phase || 'idle').toLowerCase();
    if (phase !== lastPhase) {
      lastPhase = phase;
      refs.dot.setAttribute('data-phase', phase);
      refs.dot.setAttribute('title', 'phase: ' + phase);
    }

    var connOff = s.connected === false;
    if (connOff !== lastConnOff) {
      lastConnOff = connOff;
      if (connOff) refs.conn.classList.add('is-off');
      else refs.conn.classList.remove('is-off');
      refs.conn.title = connOff ? '未连接' : '已连接';
    }

    /* --- layers --------------------------------------------------------- */
    var layers = s.layers;
    var n = layers && layers.length ? layers.length : 0;
    var names = s.layerNames;
    /* 层数变了、或宿主换了 layerNames 数组，才重建行 */
    if (n !== rowCount || (names && names !== lastNameRef)) {
      lastNameRef = names || null;
      buildLayers(n, names);
    }

    var hot = -1;
    var hotV = -1;
    for (var i = 0; i < rowCount; i++) {
      var v = clamp(num(layers[i]), 0, 1);
      var row = rows[i];
      row.bar.step(v, aw);
      /* 数值和条共用一个缓动量：一起追赶，绝不跳字 */
      var vs = row.bar.cur.toFixed(2);
      if (vs !== row.vText) { row.vText = vs; setText(row.val, vs); }
      if (v > hotV) { hotV = v; hot = i; }
    }
    if (hot !== hotIdx) {
      if (hotIdx >= 0 && rows[hotIdx]) rows[hotIdx].root.classList.remove('is-hot');
      if (hot >= 0 && rows[hot]) rows[hot].root.classList.add('is-hot');
      hotIdx = hot;
    }

    /* 窄屏迷你层条：永远跟着算，代价只有 8 个 transform */
    if (n) {
      var cells = bucketCells(layers, n);
      for (var c = 0; c < mini.length; c++) mini[c].step(cells[c], aw);
    }

    /* --- moe / attention / tokens --------------------------------------- */
    pumpMoe(s.experts, a);
    pumpAtt(s.attention, a, nowTs, frozen);
    if (frozen) trimTokens();
    else pumpTokens(s.tokens);

    /* --- bottom --------------------------------------------------------- */
    chans.calls.set(tot.calls);
    chans.input.set(tot.input);
    chans.cached.set(tot.cached);
    chans.output.set(tot.output);
    chans.tps.set(call.tps);
    chans.ttft.set(call.ttftMs);
    chans.fps.set(s.fps);

    var ctxMax = num(mdl.ctxMax, 128000) || 128000;
    /* 上下文占用 = 本次调用 cached + prompt（tot.* 是会话累计，永远不用来算百分比）。
       bridge 流式可能在中途把 cachedTokens 给成 0：同一 call.index 内只升不降，
       换调用（index 变了）才把保持值清零。 */
    if (call.index !== undefined && call.index !== ctxCallIdx) {
      ctxCallIdx = call.index;
      ctxHold = 0;
    }
    var rawUsed = num(call.cachedTokens) + num(call.promptTokens);
    if (rawUsed > ctxHold) ctxHold = rawUsed;
    var ratio = clamp(ctxHold / ctxMax, 0, 1);
    chans.ctxpct.set(ratio * 100);
    ctxBar.step(ratio, a);

    if (ratio > 0.9) refs.ctxtrack.classList.add('is-warm');
    else refs.ctxtrack.classList.remove('is-warm');

    for (var k in chans) if (chans.hasOwnProperty(k)) chans[k].step(a);

    STATS.paints++;
    STATS.lastPaintAt = nowTs;
  }

  /* ---------------------------------------------------------------- loop */

  function frame(now) {
    raf = 0;
    STATS.frames++;
    if (!latest) { lastTick = 0; return; }

    var stepMs = 1000 / CFG.hz;
    var dt = lastTick ? now - lastTick : stepMs;
    /* 时钟回拨 / 宿主换了时间源：立即重同步，别把画面冻住 */
    if (dt < 0) dt = stepMs;
    if (dt >= stepMs - 0.7) {
      lastTick = now;
      try {
        paint(latest, Math.min(dt, 120) / 1000, now);
      } catch (e) {
        STATS.fails++;
        if (!errWarned) { errWarned = true; console.warn('[NL.HUD] paint failed', e); }
      }
    }

    /* 只要还在被 update() 驱动就一直跑；连续若干帧没人驱动才停（省 CPU）。
       用帧计数而不是时钟差，避免 rAF 时间戳与 performance.now 不同源时误停。 */
    if (pending) { pending = 0; idleFrames = 0; }
    else idleFrames++;

    if (idleFrames < CFG.idleFrames) {
      raf = global.requestAnimationFrame(frame);
    } else {
      raf = 0;
      lastTick = 0;
    }
  }

  function kick() {
    pending = 1;
    if (raf) return;
    lastTick = 0;
    idleFrames = 0;
    raf = global.requestAnimationFrame(frame);
  }

  /* ------------------------------------------------------------ stylesheet */

  /* 页面忘了链 <link> 时自动补一个（找不到就静默跳过） */
  function ensureCss() {
    try {
      if (doc.querySelector('link[data-nl-hud],style[data-nl-hud]')) return;
      if (!SELF_SRC) return;
      var href = SELF_SRC.replace(/js\/lib\/hud\.js(\?.*)?$/, 'css/hud.css');
      if (href === SELF_SRC || href.indexOf('css/hud.css') < 0) return;
      var l = doc.createElement('link');
      l.rel = 'stylesheet';
      l.href = href;
      l.setAttribute('data-nl-hud', '');
      doc.head.appendChild(l);
    } catch (e) {
      console.warn('[NL.HUD] stylesheet autolink failed', e);
    }
  }

  /* ---------------------------------------------------------- public API */

  function mount(rootEl) {
    if (mounted) return API;
    try {
      ensureCss();

      var root = rootEl || doc.getElementById('hud') || doc.body;
      wrap = el('div', 'nl-hud');
      wrap.innerHTML = SHELL;
      root.appendChild(wrap);

      var names = ['dot', 'model', 'session', 'project', 'mode', 'conn', 'mini',
        'layers', 'layerMeta', 'moe', 'moeMeta', 'att', 'attMeta', 'tokens', 'tokMeta',
        'toasts', 'calls', 'input', 'cached', 'output', 'tps', 'ttft',
        'ctxtrack', 'ctxfill', 'ctxpct', 'fps'];
      for (var i = 0; i < names.length; i++) refs[names[i]] = ref(names[i]);

      buildLayers(0);
      buildMini();
      buildMoe();
      buildAtt();
      buildChans();

      tokMax = mqNarrow && mqNarrow.matches ? CFG.tokensNarrow : CFG.tokensWide;
      if (mqNarrow) {
        var onMq = function () {
          tokMax = mqNarrow.matches ? CFG.tokensNarrow : CFG.tokensWide;
          trimTokens();
        };
        if (mqNarrow.addEventListener) mqNarrow.addEventListener('change', onMq);
        else if (mqNarrow.addListener) mqNarrow.addListener(onMq);
      }
      trimTokens();
      setText(refs.moeMeta, '—');
      setText(refs.attMeta, '—');

      mounted = true;
      return API;
    } catch (e) {
      console.warn('[NL.HUD] mount failed', e);
      return API;
    }
  }

  function update(state) {
    if (!mounted || !state || typeof state !== 'object') return;
    latest = state;
    kick();
  }

  function toast(text) {
    if (!mounted || !refs.toasts) return;
    try {
      var t = el('div', 'nl-toast');
      t.textContent = String(text === undefined ? '' : text);
      refs.toasts.appendChild(t);
      if (global.requestAnimationFrame) {
        global.requestAnimationFrame(function () { t.classList.add('is-in'); });
      } else {
        t.classList.add('is-in');
      }
      global.setTimeout(function () {
        t.classList.add('is-out');
        global.setTimeout(function () {
          if (t.parentNode) t.parentNode.removeChild(t);
        }, 320);
      }, 2400);
      while (refs.toasts.children.length > 3) {
        refs.toasts.removeChild(refs.toasts.firstChild);
      }
    } catch (e) {
      console.warn('[NL.HUD] toast failed', e);
    }
  }

  function setMode(mode) {
    forcedMode = mode ? String(mode).toLowerCase() : null;
    if (!mounted) return;
    lastModeKey = '';
    applyMode(latest);
  }

  var API = {
    mount: mount,
    update: update,
    toast: toast,
    setMode: setMode,
    stats: STATS,
    version: '1.0.0'
  };

  NL.HUD = API;
})(window);
