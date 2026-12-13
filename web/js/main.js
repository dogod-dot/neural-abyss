/* NEURAL ABYSS — main.js
 * 组装：拓扑 → 引擎 → 脉冲 → 数据源 → HUD/音频。主循环与交互都在这里。
 */
(function () {
  'use strict';
  var NL = (window.NL = window.NL || {});
  var U = NL.util;

  var state = {
    t: 0, dt: 0.016, running: true, mode: 'demo', connected: false,
    model: { name: 'deepseek-v3', ctxMax: 128000 },
    session: { id: 'session-local-demo', project: 'default-workspace', label: '本地合成' },
    call: {
      index: 0, active: false, phase: 'idle',
      promptTokens: 0, cachedTokens: 0, outTokens: 0,
      tps: 0, ttftMs: 0, elapsedMs: 0
    },
    tot: { calls: 0, input: 0, cached: 0, output: 0 },
    layers: null, experts: [], tokens: [], attention: [],
    pulses: [], energy: 0.2, fps: 0,
    paused: false, muted: true
  };

  var el = {
    canvas: document.getElementById('gl'),
    boot: document.getElementById('boot'),
    bootBtn: document.getElementById('boot-enter'),
    hud: document.getElementById('hud'),
    modePill: document.getElementById('mode-pill'),
    fpsTag: document.getElementById('fps-tag'),
    err: document.getElementById('err')
  };

  function fail(msg, err) {
    console.error('[abyss] ' + msg, err || '');
    if (el.err) {
      el.err.style.display = 'block';
      el.err.innerHTML = '<b>渲染失败</b><br>' + msg +
        (err ? '<br><span style="opacity:.6">' + String(err.message || err) + '</span>' : '') +
        '<br><span style="opacity:.5;font-size:11px">需要支持 WebGL2 的浏览器（Chrome / Edge 最新版）。</span>';
    }
  }

  /* ---------------- 启动 ---------------- */
  var topo, engine, signal, tokens, hud, audio;
  try {
    topo = NL.Topology.build({ ring: 44, core: 9, seed: 20261213, span: 21, radius: 1.62 });
    state.layerNames = topo.layers.map(function (l) { return l.name; });
    engine = NL.Engine.create(el.canvas, topo, {});
    signal = NL.Signal.create(topo);
    state.layers = new Float32Array(topo.nLayers);
    for (var i = 0; i < 8; i++) state.experts.push({ i: i, w: 0.1 + Math.random() * 0.2, hot: false });
    U.note('topology', topo.nLayers + ' layers,', topo.nNodes + ' nodes,', topo.nEdges + ' edges');
  } catch (err) {
    fail('WebGL2 初始化失败', err);
    return;
  }

  audio = (NL.Audio && NL.Audio.init) ? NL.Audio : null;
  if (NL.HUD && NL.HUD.mount) {
    hud = NL.HUD;
    try { hud.mount(el.hud); } catch (err) { console.warn('[abyss] HUD mount failed', err); hud = null; }
  }
  if (!hud) {
    // 极简兜底 HUD：保证信息不丢
    el.hud.innerHTML =
      '<div class="fallback-hud">' +
      '<div class="fh-title">NEURAL ABYSS <span>// DEEPSEEK INFERENCE TRACE</span></div>' +
      '<div class="fh-row"><span id="fh-mode">DEMO</span><span id="fh-tps">0 tok/s</span><span id="fh-call">#0</span></div>' +
      '</div>';
  }

  /* ---------------- 数据源 ---------------- */
  var curCall = null, callStartedAt = 0, lastTokenAt = -9, tokenSeq = 0;
  var attTimer = 0;

  tokens = NL.Tokens.create({
    mode: 'demo',
    model: state.model.name,
    session: { id: state.session.id, project: state.session.project }
  });

  tokens.setHandlers({
    onCallStart: function (info) {
      curCall = info;
      callStartedAt = state.t;
      lastTokenAt = -9;
      state.call = {
        index: info.index, active: true, phase: 'prefill',
        promptTokens: info.promptTokens || 0, cachedTokens: info.cachedTokens || 0,
        outTokens: 0, tps: info.tps || 0, ttftMs: info.ttftMs || 0, elapsedMs: 0
      };
      if (info.model) state.model.name = info.model;
      signal.onCallStart(info);
      if (audio && audio.wave) audio.wave();
      if (hud && hud.toast) hud.toast('调用 #' + info.index + ' · ' + (info.promptTokens || 0) + ' prompt');
    },
    onToken: function (tok) {
      lastTokenAt = state.t;
      tokenSeq++;
      state.call.active = true;
      state.call.phase = 'emit';
      state.call.outTokens++;
      state.tokens.push({ id: tokenSeq, text: tok.text, t: state.t, conf: tok.conf || 0.8 });
      if (state.tokens.length > 28) state.tokens.shift();
      if (tok.meta && tok.meta.phase) {
        // bridge 事件自带 thinking / emit 语义，优先使用
        state.call.hintPhase = String(tok.meta.phase);
        state.call.hintAt = state.t;
      }
      signal.onToken(tok);

      // 注意力：新 token 回看最近的若干位置
      var n = state.call.outTokens;
      var arcs = 3 + ((Math.random() * 3) | 0);
      for (var k = 0; k < arcs; k++) {
        var back = 1 + Math.floor(Math.pow(Math.random(), 1.8) * Math.min(n - 1, 26));
        state.attention.push({
          from: Math.max(0, n - 1 - back), to: n,
          w: 0.2 + Math.pow(Math.random(), 2) * 0.8, born: state.t
        });
      }
      if (state.attention.length > 48) state.attention.splice(0, state.attention.length - 48);

      // MoE 门控：随机游走 + 每次跳 2~3 个专家
      var hot1 = (Math.random() * 8) | 0, hot2 = (hot1 + 2 + ((Math.random() * 3) | 0)) % 8;
      for (var e = 0; e < 8; e++) {
        var x = state.experts[e];
        var tgt = (e === hot1) ? 0.72 + Math.random() * 0.26
          : (e === hot2) ? 0.30 + Math.random() * 0.34
            : Math.random() * 0.14;
        x.w = U.lerp(x.w, tgt, 0.55);
        x.hot = x.w > 0.42;
      }
      state.flash = Math.min(1, (state.flash || 0) + 0.55);
      if (audio && audio.pulse) {
        var hue = (state.call.outTokens % 24) / 24;
        audio.pulse(hue * 0.25 + 0.5, U.clamp(0.45 + tok.conf * 0.5, 0.3, 1));
      }
    },
    onCallEnd: function (info) {
      state.call.active = false;
      state.call.phase = 'done';
      if (info && info.tps) state.call.tps = info.tps;
      if (signal.onCallEnd) signal.onCallEnd(info);
      if (audio && audio.wave) audio.wave();
    },
    onStatus: function (s) {
      if (s === 'bridge-online') { state.connected = true; hud && hud.toast && hud.toast('桥接已连接'); }
      if (s === 'bridge-offline') { state.connected = false; hud && hud.toast && hud.toast('桥接断开 · 重试中'); }
      if (s === 'trace-missing') { hud && hud.toast && hud.toast('trace.json 不可用 · 已退回 DEMO'); }
    },
    onUsage: function (u) {
      // 真实 usage 到场：校正本次调用的 prompt / 缓存长度与累计值
      if (!u) return;
      var dIn = (u.promptTokens || 0) - state.call.promptTokens;
      var dCache = (u.cachedTokens || 0) - state.call.cachedTokens;
      var dOut = (u.outTokens || 0) - state.call.outTokens;
      if (u.promptTokens) { state.call.promptTokens = u.promptTokens; state.tot.input += dIn; }
      if (u.cachedTokens) { state.call.cachedTokens = u.cachedTokens; state.tot.cached += dCache; }
      if (u.outTokens) { state.call.outTokens = u.outTokens; state.tot.output += dOut; }
    }
  });

  /* ---------------- 主循环 ---------------- */
  var last = performance.now() / 1000;
  var fpsAcc = 0, fpsN = 0, fpsShown = 0, hudAcc = 0, hudErrShown = false;
  var bridgeIdleTold = false;
  var frameNo = 0;

  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    engine.resize(window.innerWidth, window.innerHeight, dpr);
  }
  window.addEventListener('resize', resize, { passive: true });
  resize();

  function loop(nowMs) {
    var now = nowMs / 1000;
    // 首帧与时间源不匹配时给一个安全 dt；永远不允许负数（否则衰减会反向指数放大）
    var raw = now - last;
    if (!isFinite(raw) || raw <= 0) raw = 1 / 60;
    var dt = Math.min(raw, 0.06);
    last = now;

    if (!state.paused) {
      state.t += dt;
      state.dt = dt;
      signal.step(dt, state.t);
      tokenTick(dt);
      frameNo++;
    }

    // fps 用真实帧间隔统计（不能被 clamp 后的 dt 污染）
    fpsAcc += Math.max(0, raw > 0.5 ? 1 / 60 : raw);
    fpsN++;
    if (fpsAcc > 0.5) { fpsShown = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }

    // 汇总到 state
    state.fps = fpsShown;
    state.energy = signal.energy;
    state.flash = Math.max(0, (state.flash || 0) - dt * 5.5);
    state.tot = tokens.tot;
    state.mode = tokens.mode;
    state.connected = tokens.connected;
    state.session = tokens.session;
    state.model.name = tokens.model;
    if (tokens.ctxMax) state.model.ctxMax = tokens.ctxMax;
    for (var l = 0; l < topo.nLayers; l++) {
      state.layers[l] = U.clamp(signal.layerGlow[l] * 0.85, 0, 1);
    }
    if (state.call.active) {
      state.call.elapsedMs = (state.t - callStartedAt) * 1000;
      var quiet = state.t - lastTokenAt;
      state.call.phase = quiet > 0.9 ? 'thinking' : (state.call.outTokens === 0 ? 'prefill' : 'emit');
      // bridge 的 phase 提示在 1.2s 内有效
      if (state.call.hintPhase && state.t - state.call.hintAt < 1.2) {
        var hp = state.call.hintPhase;
        var mapping = { thinking: 'thinking', reasoning: 'thinking', emit: 'emit', text: 'emit', tool: 'emit', prompt: 'prefill' };
        if (mapping[hp]) state.call.phase = mapping[hp];
      }
      state.call.tps = U.damp(state.call.tps, signal.tokenRate, 3, dt);
    } else {
      state.call.phase = state.t - lastTokenAt < 1.6 ? 'done' : 'idle';
    }
    // 实况模式下闲下来时给一句解释，避免"为什么画面没动静"
    if (state.mode === 'bridge') {
      var quiet2 = state.t - lastTokenAt;
      if (state.connected && quiet2 > 4 && state.tot.calls > 0 && !bridgeIdleTold) {
        bridgeIdleTold = true;
        hud && hud.toast && hud.toast('待机 · 等待下一次模型调用');
      } else if (quiet2 < 1 && bridgeIdleTold) {
        bridgeIdleTold = false;
      }
    }

    // 渲染（可限帧；限帧时模拟仍然按真实 dt 推进）
    var doRender = !capMin || (now - lastRender >= capMin * 0.9);
    if (doRender) {
      lastRender = now;
      engine.render({
        time: state.t, dt: dt,
        act: signal.act,
        layerGlow: signal.layerGlow,
        pulses: signal.pulses,
        waves: signal.waves,
        energy: signal.energy
      });
    }

    // HUD
    hudAcc += dt;
    if (hud && hudAcc > 1 / 32) {
      hudAcc = 0;
      try { hud.update(state); } catch (err) {
        if (!hudErrShown) {
          hudErrShown = true;
          console.error('[abyss] hud update failed', err);
          if (el.err) {
            el.err.style.display = 'block';
            el.err.style.zIndex = 60;
            el.err.innerHTML = '<b>HUD 更新异常</b><br><span style="opacity:.7">' +
              String(err && err.message || err) + '</span>';
          }
        }
      }
    } else if (!hud) {
      var m = document.getElementById('fh-mode');
      if (m) {
        m.textContent = state.mode.toUpperCase();
        document.getElementById('fh-tps').textContent = state.call.tps.toFixed(1) + ' tok/s';
        document.getElementById('fh-call').textContent = '#' + state.tot.calls;
      }
    }
    if (audio && audio.setEnergy) audio.setEnergy(signal.energy);
    if (audio && audio.layer) {
      for (var li = 0; li < topo.nLayers; li++) {
        if (signal.layerGlow[li] > 0.55) audio.layer(li, U.clamp(signal.layerGlow[li], 0, 1));
      }
    }

    requestAnimationFrame(loop);
  }

  // 注意力与 token 表的衰减清理
  function tokenTick(dt) {
    var kept = [];
    for (var i = 0; i < state.attention.length; i++) {
      var a = state.attention[i];
      if (state.t - a.born < 2.6) {
        a.w *= Math.exp(-dt * 0.55);
        kept.push(a);
      }
    }
    state.attention = kept;
  }

  /* ---------------- 交互 ---------------- */
  var dragging = false, lastX = 0, lastY = 0;

  el.canvas.addEventListener('pointerdown', function (e) {
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    el.canvas.classList.add('drag');
    el.canvas.setPointerCapture && el.canvas.setPointerCapture(e.pointerId);
  });
  el.canvas.addEventListener('pointermove', function (e) {
    if (!dragging) {
      // 未拖拽时的轻微视差
      var dx = (e.clientX / window.innerWidth - 0.5);
      var dy = (e.clientY / window.innerHeight - 0.5);
      engine.orbit(dx * 0.6, dy * 0.6);
      return;
    }
    engine.orbit((e.clientX - lastX) * 2.4, (e.clientY - lastY) * 2.4);
    lastX = e.clientX; lastY = e.clientY;
  });
  window.addEventListener('pointerup', function () {
    dragging = false;
    el.canvas.classList.remove('drag');
  });
  el.canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    engine.zoom(e.deltaY);
  }, { passive: false });

  window.addEventListener('keydown', function (e) {
    var k = e.key.toLowerCase();
    if (k === '1') switchMode('demo');
    else if (k === '2') switchMode('trace');
    else if (k === '3') switchMode('bridge');
    else if (k === 'm') toggleMute();
    else if (k === 'h') document.body.classList.toggle('hide-ui');
    else if (k === ' ') { e.preventDefault(); state.paused = !state.paused; document.body.classList.toggle('paused', state.paused); }
    else if (k === 'f') {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
      else document.exitFullscreen && document.exitFullscreen();
    }
  });

  var MODE_LABEL = { demo: 'DEMO', trace: 'TRACE', bridge: 'BRIDGE' };
  function switchMode(m) {
    if (m === tokens.mode && tokens.running) return;
    signal.reset();
    state.tokens.length = 0;
    state.attention.length = 0;
    wantMode = m;
    rememberMode(m);
    tokens.start(m);
    if (el.modePill) el.modePill.textContent = MODE_LABEL[m];
    document.body.setAttribute('data-mode', m);
    hud && hud.setMode && hud.setMode(m);
    hud && hud.toast && hud.toast('模式 · ' + MODE_LABEL[m]);
  }

  function toggleMute() {
    state.muted = !state.muted;
    if (!audio) return;
    if (!state.muted && !audio.__inited) audio.init();
    audio.setEnabled(!state.muted);
    document.body.classList.toggle('muted', state.muted);
    hud && hud.toast && hud.toast(state.muted ? '声音关闭' : '声音开启');
  }

  /* ---------------- 进入 ---------------- */
  var MODE_LABEL = { demo: 'DEMO', trace: 'TRACE', bridge: 'BRIDGE' };
  var wantMode = 'demo';       // 进入时用哪个源
  var autoProbed = false;

  function rememberMode(m) {
    try { localStorage.setItem('abyss.mode', m); } catch (e) {}
  }
  function recallMode() {
    try { return localStorage.getItem('abyss.mode'); } catch (e) { return null; }
  }

  // 决定默认数据源：URL > 上次选择 > 桥接探测 > DEMO
  function decideMode() {
    var q = (location.search.match(/mode=(demo|trace|bridge)/) || [])[1];
    if (q) return Promise.resolve(q);
    var saved = recallMode();
    return tokens.probeBridge().then(function (h) {
      autoProbed = true;
      // 只要桥接服务在，就默认接实况（刚启动、还没收到事件时也算——它只是还没等到调用）
      if (h.ok) return saved === 'demo' ? 'demo' : 'bridge';
      if (saved === 'trace' && location.protocol !== 'file:') return 'trace';
      return 'demo';
    });
  }

  function enter() {
    if (el.boot) {
      el.boot.classList.add('gone');
      setTimeout(function () { if (el.boot) el.boot.style.display = 'none'; }, 1200);
    }
    document.body.classList.remove('intro');
    if (audio && audio.init) {
      try { audio.init(); audio.setEnabled(!state.muted); } catch (err) { console.warn('[abyss] audio init', err); }
    }
    // 操作提示 9 秒后自动淡出；任意按键立即收起
    var hb = document.getElementById('hintbar');
    if (hb) {
      hb.classList.remove('nl-hide');
      setTimeout(function () { hb.classList.add('gone'); }, 9000);
      window.addEventListener('keydown', function once() {
        hb.classList.add('gone');
        window.removeEventListener('keydown', once);
      });
    }
    decideMode().then(function (m) {
      wantMode = m;
      rememberMode(m);
      document.body.setAttribute('data-mode', m);
      if (el.modePill) el.modePill.textContent = MODE_LABEL[m];
      if (hud && hud.setMode) hud.setMode(m);
      tokens.start(m);
      if (m === 'bridge' && hud && hud.toast) hud.toast('已接入 DSH 实况 · 等待模型调用');
      if (m === 'demo' && autoProbed && hud && hud.toast) hud.toast('未检测到桥接 · DEMO');
    });
  }

  if (el.bootBtn) el.bootBtn.addEventListener('click', enter);
  window.addEventListener('keydown', function (e) {
    if (el.boot && !el.boot.classList.contains('gone') && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault(); enter();
    }
  });

  document.addEventListener('visibilitychange', function () {
    state.paused = document.hidden;
    document.body.classList.toggle('paused', state.paused);
  });

  // 允许 bridge 模式开场（URL ?mode=bridge / ?mode=trace）
  var q = (location.search.match(/mode=(demo|trace|bridge)/) || [])[1];
  if (q && q !== 'demo') document.body.setAttribute('data-pending-mode', q);

  // ?fx=0 关掉后处理（排查/低端机），?cap=60 限制渲染帧率，?diag=1 打开自检面板
  if (/[?&]fx=0/.test(location.search) && engine) engine.postEnabled = false;
  var fpsCap = parseFloat((location.search.match(/[?&]cap=(\d+(?:\.\d+)?)/) || [])[1] || '0');
  if (!(fpsCap > 0)) fpsCap = 0;
  var capMin = fpsCap > 0 ? 1 / fpsCap : 0;
  var lastRender = -1e9;

  // 自动进入：给自动化/截图留个开关，避免必须点按钮（enter() 内部会自己决定数据源）
  var auto = /[?&]auto=1/.test(location.search);
  if (auto) setTimeout(enter, 120);

  // 开机屏上先把"将要接入哪个源"写清楚（此时还没进入）
  tokens.probeBridge().then(function (h) {
    autoProbed = true;
    var tip = document.querySelector('#boot .tip');
    var q2 = (location.search.match(/mode=(demo|trace|bridge)/) || [])[1];
    var willBe = q2 || (h.ok ? 'bridge' : 'demo');
    if (tip) {
      tip.textContent = willBe === 'bridge'
        ? (h.ingest > 0
          ? '检测到本机桥接（已收 ' + h.ingest + ' 条事件）· 进入后直接接入 DSH 实况'
          : '桥接已就绪 · 进入后等待 DSH 的下一次模型调用')
        : (location.protocol === 'file:' ? '本地文件模式 · 进入后为 DEMO 演示' : '未检测到桥接服务 · 进入后为 DEMO 演示');
    }
    document.body.setAttribute('data-probed', willBe);
  });

  requestAnimationFrame(loop);
  U.note('ready — 按 1/2/3 切换数据源，M 静音，空格暂停，F 全屏');

  // ?diag=1：把内部指标写到画面左上角（无头截图/远程排查用）
  if (/[?&]diag=1/.test(location.search)) {
    var box = document.createElement('pre');
    box.style.cssText = 'position:fixed;left:12px;top:56px;z-index:70;font:10px ui-monospace,monospace;' +
      'color:#7fffd4;background:rgba(0,0,0,.72);padding:8px 10px;border:1px solid rgba(120,255,220,.25);' +
      'max-width:44ch;white-space:pre-wrap;line-height:1.5';
    document.body.appendChild(box);
    setInterval(function () {
      var st = hud && hud.stats ? hud.stats : {};
      var snap = {
        fps: +state.fps.toFixed(1), mode: state.mode, energy: +state.energy.toFixed(2),
        hudPaints: st.paints || 0, hudFrames: st.frames || 0,
        layers: state.layers.length, actOn: (function () {
          var c = 0; for (var i = 0; i < signal.act.length; i++) if (signal.act[i] > 0.05) c++; return c;
        })(),
        pulses: signal.pulses.n, tok: state.tokens.length, att: state.attention.length,
        calls: state.tot.calls, out: state.call.outTokens, tps: +state.call.tps.toFixed(1),
        phase: state.call.phase, post: engine.postEnabled, err: hudErrShown
      };
      box.textContent = JSON.stringify(snap, null, 1);
    }, 400);
  }

  // 暴露给调试与外部驱动
  window.ABYSS = {
    state: state, engine: engine, signal: signal, tokens: tokens, topo: topo,
    mode: switchMode, enter: enter, mute: toggleMute,
    lastError: null,
    frameNo: function () { return frameNo; },
    snapshot: function () {
      return {
        fps: +state.fps.toFixed(1), mode: state.mode, energy: +state.energy.toFixed(3),
        call: state.call, tot: state.tot, tokens: state.tokens.length,
        pulses: signal.pulses.n, layers: Array.prototype.slice.call(state.layers)
      };
    }
  };
})();
