/* NEURAL ABYSS · DSH 背景壁纸
 *
 * 做法（和"浮层上加光"完全不同）：
 *   1. 不透明 WebGL2 画布，画的就是独立页面那套 —— 深空星云 + 11 层神经环 + 脉冲 + 泛光；
 *   2. 把它插成 DSH 框架元素的**第一个子节点**、z-index:-1：
 *      负 z-index 的孩子画在父元素背景之上、其它内容之下 => 文字永远在它上面；
 *   3. 清空框架与三列的背景色（记住原值，卸载还原），壁纸才露得出来；
 *   4. 浅色主题自动反相成"纸上神经"，深色文字照样可读；
 *   5. 没调用时降到 8fps 只跑底噪脉冲，有调用时按设定帧率跟拍。
 *
 * 这份文件由 tools/build-bg-client.mjs 内联进 dsh-bg-plugin/client.js。
 */
function createAbyssLayer(React, NL) {
  var h = React.createElement;

  var DEFAULTS = { on: true, opacity: 0.92, glow: true, fps: 60, palette: 'auto', quality: 0.8 };
  var IDLE_MS = 2600;
  // 中枢可能落在 7788..7792 中的任意一个（端口被占会自动换）
  var BRIDGE_PORTS = [7788, 7789, 7790, 7791, 7792];
  var BRIDGE = 'http://127.0.0.1:7788';
  var portIdx = 0;
  var PREF_KEY = 'neural-abyss.bg.prefs';

  function loadPrefs() {
    var saved = {};
    try { saved = JSON.parse(localStorage.getItem(PREF_KEY) || '{}') || {}; } catch (e) { saved = {}; }
    var out = {};
    for (var k in DEFAULTS) out[k] = DEFAULTS[k];
    for (var k2 in saved) if (k2 in DEFAULTS) out[k2] = saved[k2];
    if (typeof out.opacity !== 'number' || !(out.opacity >= 0.05 && out.opacity <= 1)) out.opacity = DEFAULTS.opacity;
    if (typeof out.fps !== 'number' || out.fps < 0) out.fps = DEFAULTS.fps;
    if (typeof out.quality !== 'number' || !(out.quality > 0.3 && out.quality <= 1)) out.quality = DEFAULTS.quality;
    if (!('quality' in saved)) out.fps = 0;   // 老配置迁移：默认不再限 30fps
    if (out.palette !== 'dark' && out.palette !== 'paper' && out.palette !== 'auto') out.palette = 'auto';
    return out;
  }
  function savePrefs(p) {
    try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch (e) { /* ignore */ }
  }

  var CSS = [
    '.nab-ui{position:fixed;right:14px;bottom:14px;z-index:2147483000;pointer-events:none;',
    '  font:11px/1.4 ui-monospace,"Cascadia Mono",Consolas,monospace;',
    '  display:flex;flex-direction:column;align-items:flex-end;gap:8px}',
    '.nab-btn{pointer-events:auto;display:inline-flex;align-items:center;gap:7px;height:26px;padding:0 11px 0 9px;',
    '  border-radius:999px;border:1px solid rgba(120,200,230,.28);background:rgba(10,16,26,.78);',
    '  color:#a9c3d2;cursor:pointer;backdrop-filter:blur(8px);letter-spacing:.06em;',
    '  transition:color .2s,border-color .2s}',
    '.nab-btn:hover{color:#e6f8ff;border-color:rgba(79,240,255,.55)}',
    '.nab-btn[data-on="1"]{color:#cfeeff;border-color:rgba(79,240,255,.45)}',
    '.nab-dot{width:6px;height:6px;border-radius:50%;background:#5c7a8a;transition:background .2s,box-shadow .2s}',
    '.nab-btn[data-on="1"] .nab-dot{background:#4ff0ff;box-shadow:0 0 8px rgba(79,240,255,.9)}',
    '.nab-cfg{pointer-events:auto;min-width:190px;padding:10px 11px;border-radius:10px;',
    '  border:1px solid rgba(120,200,230,.22);background:rgba(9,14,23,.92);color:#a9c3d2;',
    '  backdrop-filter:blur(14px);display:grid;gap:8px}',
    '.nab-row{display:flex;align-items:center;justify-content:space-between;gap:10px}',
    '.nab-row b{font-weight:500;color:#d6ecf6}',
    '.nab-val{color:#8fd8ea}',
    '.nab-cfg input[type=range]{width:92px;accent-color:#4ff0ff}',
    '.nab-cfg select{background:transparent;color:#d6ecf6;border:1px solid rgba(120,200,230,.22);',
    '  border-radius:5px;padding:1px 3px;font:inherit}',
    '.nab-hint{opacity:.62;font-size:10px;line-height:1.5}',
    '.nab-err{color:#ffb35c}',
    /* ---- 整窗透明化：壁纸要在所有"面"下面透出来（卸载时移除 data-nab 即还原） ---- */
    'html[data-nab],html[data-nab] body{background:transparent !important}',
    'html[data-nab]{',
    '  --dsw-alias-bg-base:transparent;',
    '  --dsw-alias-bg-document-preview:transparent;',
    '  --dsw-alias-bg-module-platform:transparent;',
    '  --dsw-specific-sidebar-fill:transparent;',
    '  --dsw-specific-sidebar-glass-fill:transparent;',
    '  --dsw-specific-sidebar-glass-collapsed-fill:transparent;',
    '  --dsw-specific-sidebar-tint:transparent;',
    '  --dsw-specific-bubble:transparent;',
    '  --dsw-specific-bubble-highlight:transparent;',
    '  --dsw-specific-input-major:transparent;',
    '  --dsw-specific-guide-hero:transparent;',
    /* 菜单表面（DSH 的 MenuSurface 用 .material + 这个 token 画底）：保留不透明，否则菜单会浮在聊天文字上 */
    '  --dsw-menu-surface-fill:rgba(10,16,26,.96);',
    '  --dsw-alias-menu-group-header-fill:rgba(10,16,26,.96);',
    '}',
    /* 骨架层（body 下面两层容器）无条件透明：不同版本的框架用的 token 不一样，
       直接清掉这一层的底色，壁纸才不会又被盖住 */
    'html[data-nab] body > *,html[data-nab] body > * > *,html[data-nab] body > * > * > *{',
    '  background-color:transparent !important;',
    '}',
    /* 逐层透明化：
       - 控件（button / 各类 switch / checkbox / tab / slider …）及其**所有后代**保持原样 ——
         旋钮、滑块这些子元素以前被清成透明，导致"看得到开关看不到哪一档"。
       - 其余元素：底色 + 背景图一律清掉。页头那种大块渐变（background-image）就是插件页
         上方那块黑色的来源。 */
    'html[data-nab] *:not(img):not(canvas):not(video):not(svg):not(svg *):not(path):not(input):not(textarea):not(select):not(button):not([role="switch"]):not([role="checkbox"]):not([role="radio"]):not([role="slider"]):not([role="tab"]):not([role="menuitemradio"]):not([role="option"]):not(button *):not([role="switch"] *):not([role="checkbox"] *):not([role="radio"] *):not([role="slider"] *):not([role="tab"] *):not([role="menuitemradio"] *):not([role="option"] *){',
    '  background-color:transparent !important;',
    '  background-image:none !important;',
    '}',
    /* 伪元素（页头的大块渐变常画在 ::before / ::after 上）同样清掉；
       控件子树里的伪元素保留（开关旋钮、勾选标记要用）。 */
    'html[data-nab] *::before,html[data-nab] *::after{background-color:transparent !important;background-image:none !important}',
    'html[data-nab] :is(button,[role="switch"],[role="checkbox"],[role="radio"],[role="slider"],[role="tab"])::before,html[data-nab] :is(button,[role="switch"],[role="checkbox"],[role="radio"],[role="slider"],[role="tab"])::after{background-color:revert-layer !important;background-image:revert-layer !important}',
    /* 控件本身：恢复主题 token，保证旋钮/轨道用自己的颜色；再给一块玻璃底兜底 */
    'html[data-nab] button,html[data-nab] [role="switch"],html[data-nab] [role="checkbox"],html[data-nab] [role="radio"],html[data-nab] [role="tab"],html[data-nab] [role="slider"]{',
    '  --dsw-alias-bg-base:rgba(18,28,44,.78);',
    '  --dsw-specific-input-major:rgba(18,28,44,.78);',
    '}',
    /* 选中的档位给一个明确的强调色，避免"看不出哪一档" */
    'html[data-nab] [role="switch"][aria-checked="true"],html[data-nab] [role="checkbox"][aria-checked="true"],html[data-nab] [role="radio"][aria-checked="true"]{',
    '  background-color:rgba(64,132,240,.85) !important;',
    '}',
    'html[data-nab] [role="tab"][aria-selected="true"]{',
    '  background-color:rgba(56,116,214,.55) !important;',
    '  color:#f2f8ff !important;',
    '}',
    'html[data-nab] [role="menu"]{background-color:rgba(14,20,30,.96) !important}',
    'html[data-nab] [role="dialog"]{background-color:rgba(10,15,24,.97) !important}',
    'html[data-nab] [role="listbox"]{background-color:rgba(14,20,30,.96) !important}',
    /* 浅色主题 + 深空壁纸：把正文文字提亮，否则深底深字读不了 */
    /* 壁纸上叠一层极淡的星云色晕：空白区域不再是死黑，有了冷暖过渡 */
    '.nab-wall::after{content:"";position:absolute;inset:0;pointer-events:none;',
    '  background:',
    '    radial-gradient(115% 78% at 50% 36%, rgba(34,86,128,.16), transparent 62%),',
    '    radial-gradient(90% 62% at 80% 84%, rgba(122,64,164,.10), transparent 70%),',
    '    radial-gradient(75% 55% at 16% 80%, rgba(28,128,148,.09), transparent 72%),',
    '    radial-gradient(140% 100% at 50% 50%, transparent 55%, rgba(2,5,10,.45) 100%);',
    '}',
    /* 浮层 / 菜单面板：必须自带不透明底，否则文字会和背后的聊天内容叠在一起（子智能体面板就是这样糊掉的） */
    'html[data-nab] body [class*="_portal"],html[data-nab] body [class*="_submenu"],html[data-nab] body [class*="_popover"],html[data-nab] body [class*="_tooltip"],html[data-nab] body [class*="_toast"],html[data-nab] body [role="menu"],html[data-nab] body [role="listbox"],html[data-nab] body [role="dialog"],html[data-nab] body [role="tooltip"]{',
    '  background-color:rgba(10,16,26,.96) !important;',
    '  -webkit-backdrop-filter:blur(14px) saturate(1.1);backdrop-filter:blur(14px) saturate(1.1);',
    '  box-shadow:0 10px 36px rgba(0,0,0,.5);',
    '}',
    /* 子智能体/团队面板（aside._2ImHa_panel）与悬停卡片：同属浮层，给同样的不透明底 */
    'html[data-nab] body aside[class]:not(#a):not(#b),html[data-nab] body [class*="_2ImHa_"][class]:not(#a):not(#b){',
    '  background-color:rgba(10,16,26,.97) !important;',
    '  box-shadow:0 10px 36px rgba(0,0,0,.5);',
    '}',
    'html[data-nab] body [class*="_KGxpjW_card"][class]:not(#a):not(#b){background-color:rgba(10,16,26,.97) !important;box-shadow:0 10px 36px rgba(0,0,0,.55) !important;border-radius:10px}',
    /* 菜单里被选中的那一项 */
    'html[data-nab] body [role="menuitemcheckbox"][aria-checked="true"],html[data-nab] body [role="menuitemradio"][aria-checked="true"],html[data-nab] body [class*="_selected"]{',
    '  background-color:rgba(64,132,240,.28) !important;',
    '}',
    'html[data-nab][data-nab-ink="light"]{',
    '  --dsw-alias-label-primary:#e9f2f8;',
    '  --dsw-alias-label-secondary:#b6c8d6;',
    '  --dsw-alias-label-tertiary:#8fa3b3;',
    '  --dsw-alias-label-quaternary:#6f8494;',
    '}'
  ].join('\n');

  /* ---------------- 引擎 ---------------- */
  function setupEngine(canvas) {
    var topo = NL.Topology.build({ ring: 44, core: 9, seed: 20261213, span: 21, radius: 1.62 });
    var engine = NL.Engine.create(canvas, topo, {});   // 不透明：星云底 + 泛光，整体当壁纸
    var signal = NL.Signal.create(topo);
    return { topo: topo, engine: engine, signal: signal };
  }

  /* ---------------- 数据源：只接真实调用 ---------------- */
  function createSource() {
    var src = { mode: 'offline', connected: false, calls: 0, tokens: 0, es: null, retry: null, disposed: false, lastTokenAt: 0 };

    function connect(onToken, onStatus) {
      try { if (src.es) src.es.close(); } catch (e) { /* ignore */ }
      src.es = null;
      var base = 'http://127.0.0.1:' + BRIDGE_PORTS[portIdx % BRIDGE_PORTS.length];
      BRIDGE = base;
      var es;
      try { es = new EventSource(base + '/events'); } catch (e) { onStatus && onStatus('offline'); return; }
      src.es = es;
      es.onopen = function () {
        src.mode = 'bridge';
        src.connected = true;
        onStatus && onStatus('bridge');
      };
      es.onerror = function () {
        src.connected = false;
        if (src.es === es) { src.mode = 'offline'; onStatus && onStatus('offline'); }
        try { es.close(); } catch (e) { /* ignore */ }
        if (src.es === es) src.es = null;
        portIdx++;   // 换下一个端口再试
        if (src.retry) clearTimeout(src.retry);
        src.retry = setTimeout(function () { if (!src.disposed) connect(onToken, onStatus); }, 2500);
      };
      es.onmessage = function (ev) {
        var d;
        try { d = JSON.parse(ev.data); } catch (e) { return; }
        if (!d || !d.type) return;
        if (d.type === 'token') {
          src.tokens++;
          // 语义化配色依据：host 插件给每个 token 标了 kind（text / reasoning / tool 等）
          src.kind = String(d.kind || 'text').toLowerCase();
          src.kindAt = performance.now();
          onToken(d.text || '·');
        } else if (d.type === 'call.start') {
          src.calls++;
          src.phase = 'start';
          src.kindAt = performance.now();
        } else if (d.type === 'call.end' || d.type === 'call.usage') {
          src.phase = d.type === 'call.end' ? 'end' : src.phase;
        }
      };
    }

    src.start = connect;
    src.restart = connect;
    src.dispose = function () {
      src.disposed = true;
      if (src.retry) clearTimeout(src.retry);
      try { if (src.es) src.es.close(); } catch (e) { /* ignore */ }
    };
    return src;
  }

  /* ---------------- 找宿主框架元素 ---------------- */
  function findFrame(start) {
    var el = start;
    while (el && el !== document.body) {
      var cs = window.getComputedStyle(el);
      var bg = cs.backgroundColor;
      var opaque = bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent';
      if (opaque && el.children.length >= 2) return el;
      el = el.parentElement;
    }
    return document.body;
  }

  function luminanceOf(color) {
    var m = /rgba?\(([^)]+)\)/.exec(color || '');
    if (!m) return 0;
    var p = m[1].split(',').map(Number);
    return (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255;
  }

  /* ---------------- 组件 ---------------- */
  return function AbyssLayer() {
    var prefs = loadPrefs();
    var [st, setSt] = React.useState(prefs);
    var [openPanel, setOpenPanel] = React.useState(false);
    var [, setTick] = React.useState(0);

    var rootRef = React.useRef(null);
    var stRef = React.useRef(st);
    var statusRef = React.useRef({ mode: 'offline', connected: false, light: false, tps: 0, calls: 0 });
    var settleRef = React.useRef(null);
    var applyToggleRef = React.useRef(null);
    var sourceRef = React.useRef(null);
    var wallRef = React.useRef(null);

    function apply(patch) {
      var next = {};
      for (var k in st) next[k] = st[k];
      for (var k2 in patch) next[k2] = patch[k2];
      stRef.current = next;
      setSt(next);
      savePrefs(next);
      if (applyToggleRef.current) applyToggleRef.current(next.on);
      if (settleRef.current) settleRef.current();
    }

    React.useEffect(function () {
      var hostEl = rootRef.current;
      if (!hostEl) return;

      /* ---- 自检回执：把"这个窗口里到底发生了什么"发到本机桥接，便于远程验收 ---- */
      var diagSeq = 0;
      function report(phase, extra) {
        try {
          var payload = {
            type: 'viz.diag', phase: phase, seq: ++diagSeq,
            at: Date.now(), href: location.href.slice(0, 80)
          };
          if (extra) for (var k in extra) payload[k] = extra[k];
          if (typeof fetch === 'function') {
            fetch(BRIDGE + '/ingest', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            }).catch(function () {});
          }
        } catch (e) { /* ignore */ }
      }
      report('begin', { ua: (navigator && navigator.userAgent || '').slice(-40) });

      var onErr = function (ev) {
        report('error', {
          message: String((ev && ev.message) || '').slice(0, 160),
          stack: String((ev && ev.error && ev.error.stack) || '').slice(0, 400)
        });
      };
      window.addEventListener('error', onErr);


      /* ---- 壁纸挂到整个窗口（含左侧任务栏）：fixed + z-index:-1 ---- */
      var htmlEl = document.documentElement;
      // 应用根容器：body 的第一个元素。壁纸插进它、并让它成为堆叠上下文 ——
      // 这样 z-index:-1 的画布会画在它的背景之上、所有内容之下，覆盖整窗（含左侧栏）。
      // 不能直接用 body.firstElementChild：DSH 的 body 第一个子节点是 <svg> 图标精灵表，
      // 画布塞进去就永远不会被绘制（这正是"一直是白的"的根因）。
      // 改为挑"面积最大"的那个子容器当作应用根。
      var appRoot = document.body;
      (function () {
        var best = null, bestArea = 0;
        for (var i = 0; i < document.body.children.length; i++) {
          var el = document.body.children[i];
          var tag = (el.tagName || '').toLowerCase();
          if (tag === 'svg' || tag === 'style' || tag === 'script' || tag === 'link') continue;
          var r = el.getBoundingClientRect();
          var area = Math.max(0, r.width) * Math.max(0, r.height);
          if (area > bestArea) { bestArea = area; best = el; }
        }
        if (best) appRoot = best;
      })();
      var bodyBg = window.getComputedStyle(appRoot).backgroundColor || '';
      var wall = document.createElement('div');
      wall.className = 'nab-wall';
      wall.setAttribute('aria-hidden', 'true');
      wall.style.cssText = 'position:fixed;inset:0;z-index:-1;pointer-events:none;overflow:hidden;';
      var canvas = document.createElement('canvas');
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
      wall.appendChild(canvas);
      wallRef.current = wall;

      /* ---- token 级透明化：<html data-nab> 作用域，卸载移除即恢复 ---- */
      htmlEl.setAttribute('data-nab', '1');
      if (lightTheme && stRef.current.palette === 'dark') htmlEl.setAttribute('data-nab-ink', 'light');

      /* ---- 把 body→…→框架 这条链上所有不透明底色清掉（记住原值，卸载还原）----
         负 z-index 的壁纸会被任何"祖先的块级底色"盖住，所以逐层清最稳。 */
      var clearedChain = [];
      (function () {
        var node = document.body;
        var depth = 0;
        while (node && depth < 8) {
          try {
            var cs = window.getComputedStyle(node);
            clearedChain.push(
              (node.tagName || '?').toLowerCase() + '.' + String(node.className || '').split(' ')[0].slice(0, 18) +
              '|' + cs.backgroundColor
            );
            if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') {
              node.__nabPrevBg = node.style.backgroundColor;
              node.style.setProperty('background-color', 'transparent', 'important');
              if (node.style.backgroundImage && node.style.backgroundImage !== 'none') {
                node.__nabPrevBgImg = node.style.backgroundImage;
                node.style.setProperty('background-image', 'none', 'important');
              }
            }
          } catch (e) { /* ignore */ }
          if (node === wall.parentNode) break;
          // 顺着"第一个子元素"往下走，最后停在装着浮层的节点
          var next = node.firstElementChild;
          if (!next) break;
          if (next === wall) break;
          node = next;
          depth++;
        }
      })();
      try {
        var arCs = window.getComputedStyle(appRoot);
        if (arCs.position === 'static') {
          appRoot.__nabPrevPos = appRoot.style.position;
          appRoot.style.position = 'relative';
        }
        appRoot.__nabPrevZ = appRoot.style.zIndex;
        appRoot.style.zIndex = '0';
      } catch (e) { /* ignore */ }
      appRoot.insertBefore(wall, appRoot.firstChild);

      var frameBg = bodyBg;

      /* ---- 浅色主题：反相成"纸上神经"，深色文字依然可读 ---- */
      var lightTheme = luminanceOf(frameBg) > 0.55;
      var lightThemeNow = lightTheme;
      statusRef.current.light = lightTheme;
      function applyPalette(mode) {
        var invert = mode === 'paper' || (mode === 'auto' && lightTheme);
        canvas.style.filter = invert
          ? 'invert(1) hue-rotate(180deg) saturate(.5) brightness(1.06) contrast(.9)'
          : 'none';
      }
      applyPalette(stRef.current.palette);

      wall.style.opacity = String(stRef.current.opacity);
      try {
        console.info('[neural-abyss] wallpaper attached:', {
          anchoredTo: 'appRoot',
          appRoot: (appRoot.tagName || '') + '.' + String(appRoot.className || '').split(' ')[0].slice(0, 20),
          bodyBg: bodyBg,
          lightTheme: lightTheme,
          viewport: window.innerWidth + 'x' + window.innerHeight
        });
        report('mounted', {
          bodyBg: bodyBg, lightTheme: lightTheme,
          dataNab: document.documentElement.getAttribute('data-nab'),
          wall: document.querySelectorAll('.nab-wall').length,
          canvas: canvas.width + 'x' + canvas.height,
          viewport: window.innerWidth + 'x' + window.innerHeight
        });
      } catch (e) { /* ignore */ }

      var disposed = false;
      var raf = 0, last = 0, t = 0, flash = 0, beatAt = 0, frameCount = 0;
      var lastBeatFrames = 0, lastBeatT = 0;
      var postExp = 1.0;   // 自动曝光的起点，之后按实测亮度自己调
      var dpr = 1;

      function measure() {
        var q = Math.max(0.35, Math.min(1, stRef.current.quality || 0.8));
        dpr = Math.min(window.devicePixelRatio || 1, 2) * q;
      }
      measure();

      var built;
      try {
        built = setupEngine(canvas);
      } catch (e) {
        console.warn('[neural-abyss] WebGL2 初始化失败，背景壁纸停用', e);
        report('engine-fail', { message: String((e && e.message) || e).slice(0, 200) });
        try { if (wall.parentNode) wall.parentNode.removeChild(wall); } catch (e2) { /* ignore */ }
        try { htmlEl.removeAttribute('data-nab'); htmlEl.removeAttribute('data-nab-ink'); } catch (e2) { /* ignore */ }
        return;
      }
      var engine = built.engine, signal = built.signal;
      // 壁纸是唯一画面层（上面没有 HUD / 遮罩），曝光和泛光给足才像原方案
      try { engine.post.exposure = 1.0; engine.post.bloom = 0.82; engine.post.threshold = 0.80; } catch (e) {}
      engine.resize(window.innerWidth, window.innerHeight, dpr);

      var source = createSource();
      sourceRef.current = source;
      source.start(function (text) {
        if (disposed) return;
        source.lastTokenAt = performance.now();
        signal.onToken({ text: text, conf: 0.85 });
        flash = Math.min(1, flash + 0.5);
      }, function (status) {
        statusRef.current.mode = status === 'bridge' ? 'bridge' : 'offline';
        statusRef.current.connected = status === 'bridge';
        setTick(function (n) { return n + 1; });
      });

      function resize() {
        measure();
        engine.resize(window.innerWidth, window.innerHeight, dpr);
        last = 0;
      }
      window.addEventListener('resize', resize);
      // 鼠标视差：把指针位置归一化到 [-1, 1] 写给引擎，相机随之轻微偏转
      var onMove = function (e) {
        try {
          engine.mouse.x = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
          engine.mouse.y = (0.5 - e.clientY / Math.max(1, window.innerHeight)) * 2;
        } catch (e2) { /* ignore */ }
      };
      window.addEventListener('mousemove', onMove, { passive: true });
      settleRef.current = function () {
        try { measure(); engine.resize(window.innerWidth, window.innerHeight, dpr); } catch (e) { /* ignore */ }
        last = 0;
      };
      // 开关：关 → 移除 data-nab（界面回到原本的样子），开 → 重新透明化
      applyToggleRef.current = function (on) {
        try {
          if (on) {
            htmlEl.setAttribute('data-nab', '1');
            if (lightTheme && stRef.current.palette === 'dark') htmlEl.setAttribute('data-nab-ink', 'light');
            else htmlEl.removeAttribute('data-nab-ink');
            wall.style.display = '';
          } else {
            htmlEl.removeAttribute('data-nab');
            htmlEl.removeAttribute('data-nab-ink');
            wall.style.display = 'none';
          }
        } catch (e) { /* ignore */ }
        last = 0;
      };
      // 浮层面板（aside._2ImHa_panel：子智能体 / 团队 / 环境）内联刷不透明底，关掉时还原
      var paintTimer = setInterval(function () {
        try {
          var as = document.querySelectorAll('aside[class*="_2ImHa_"]');
          var onNow = !!stRef.current.on;
          for (var ai = 0; ai < as.length; ai++) {
            if (onNow) {
              if (!as[ai].__nabPainted) {
                as[ai].__nabPainted = as[ai].style.getPropertyValue('background-color');
                as[ai].style.setProperty('background-color', 'rgba(10,16,26,.97)', 'important');
                as[ai].style.setProperty('box-shadow', '0 10px 36px rgba(0,0,0,.5)', 'important');
              }
            } else if (as[ai].__nabPainted !== undefined) {
              as[ai].style.removeProperty('background-color');
              as[ai].style.removeProperty('box-shadow');
              delete as[ai].__nabPainted;
            }
          }
        } catch (e) { /* ignore */ }
      }, 400);
      applyToggleRef.current(stRef.current.on);

      function frameLoop(ts) {
        if (disposed) return;
        raf = requestAnimationFrame(frameLoop);
        var cfg = stRef.current;
        if (!cfg.on) { last = ts; return; }
        if (document.hidden) { last = ts; return; }
        // 有调用：按设定帧率；空闲：8fps 只跑底噪
        var idleMs = ts - (source.lastTokenAt || 0);
        var idle = idleMs > IDLE_MS;
        var effFps = idle ? Math.min(cfg.fps > 0 ? cfg.fps : 60, 45) : cfg.fps;
        var minGap = effFps > 0 ? 1000 / effFps : 0;
        if (minGap && ts - last < minGap * 0.9) return;
        var dt = last ? Math.min((ts - last) / 1000, 0.1) : 1 / 60;
        if (!(dt > 0)) dt = 1 / 60;
        last = ts;
        t += dt;
        flash = Math.max(0, flash - dt * 5.5);
        wall.style.opacity = String(cfg.opacity);
        // 浅色主题 + 深空调色板：正文提亮，否则深底深字读不了（随时跟随设置变化）
        try {
          if (lightThemeNow && cfg.palette === 'dark') htmlEl.setAttribute('data-nab-ink', 'light');
          else htmlEl.removeAttribute('data-nab-ink');
        } catch (e) { /* ignore */ }
        applyPalette(cfg.palette);
        // glow 只控制泛光强度，不再等于"关掉整条后处理链"：
        // 关掉后处理会把色调映射/伽马一起去掉，画面会近乎全黑（这正是之前"看不见"的原因）。
        var hasFx = !!engine.fx;
        engine.postEnabled = hasFx;
        engine.gain = hasFx ? 1.0 : 3.2;
        if (hasFx) {
          engine.post.bloom = cfg.glow ? 0.82 : 0.14;      // 泛光收一点：之前 1.25 偏亮
          engine.post.exposure = postExp;
          engine.post.threshold = cfg.glow ? 0.80 : 1.20;   // 阈值抬高 => 只有真正的高光才起泛光
          // 电影感调色：基础色散 / 变形光条 / 胶片颗粒 / 暗角；命中闪光时的增强由引擎按 flash 自动加
          engine.post.streak = cfg.glow ? 0.30 : 0.0;
          engine.post.aberration = 0.00055;
          engine.post.grain = 0.042;
          engine.post.vignette = 0.52;
          engine.post.scanline = 0.012;
          engine.post.abBoost = 3.0;
          engine.post.streakBoost = 1.7;
          engine.post.warp = 0.0;          // 引力透镜：已按反馈关闭
          engine.post.warpBoost = 0.0;
        }
        // 语义化配色：reasoning/thinking → 暖金；tool → 紫；正文 → 冷白青（无事件 2.6s 后回到中性）
        (function () {
          var mt = [1, 1, 1];
          var kk = source.kind, age = ts - (source.kindAt || 0);
          if (kk && age < 2600) {
            if (/reason|think/.test(kk)) mt = [1.16, 0.94, 0.70];
            else if (/tool/.test(kk)) mt = [1.10, 0.84, 1.24];
          }
          var md = engine.post.mood || (engine.post.mood = [1, 1, 1]);
          var mk = 1 - Math.exp(-dt * 3.0);
          md[0] += (mt[0] - md[0]) * mk; md[1] += (mt[1] - md[1]) * mk; md[2] += (mt[2] - md[2]) * mk;
        })();
        document.documentElement.setAttribute('data-nab-frames', String((parseInt(document.documentElement.getAttribute('data-nab-frames')||'0',10)+1)));
        frameCount++;
        signal.step(dt, t);
        if (signal.energy < 0.62) signal.energy = 0.62;   // 壁纸常亮一点，别闲置时几乎看不见
        engine.render({
          time: t, dt: dt,
          act: signal.act, layerGlow: signal.layerGlow,
          pulses: signal.pulses, waves: signal.waves,
          energy: signal.energy, flash: flash
        });
        statusRef.current.tps = signal.tokenRate;
        statusRef.current.calls = source.calls;

        // 每 8 秒回执一次"画面真的画出来了没有"（采样画布亮度）
        if (!beatAt || t - beatAt > 8) {
          if (beatAt) { lastBeatFrames = frameCount; lastBeatT = t; }
          beatAt = t;
          try {
            var samp = document.createElement('canvas');
            samp.width = 96; samp.height = 60;
            var sctx = samp.getContext('2d');
            sctx.drawImage(canvas, 0, 0, 96, 60);
            var px = sctx.getImageData(0, 0, 96, 60).data;
            var sum = 0, mx = 0;
            for (var pi = 0; pi < px.length; pi += 4) {
              var v = (px[pi] + px[pi + 1] + px[pi + 2]) / 3;
              sum += v;
              if (v > mx) mx = v;
            }
            var mean = sum / (px.length / 4);
            // 自动曝光：不同窗口尺寸/DPR 下画面亮度差很多，按实测均值自己收放，
            // 保证"看得见"又不至于糊成一片白。
            var target = 19;
            if (mean < target * 0.7 && postExp < 2.2) {
              postExp = Math.min(2.2, postExp * 1.22);
            } else if (mean > target * 2.0 && postExp > 0.25) {
              postExp = Math.max(0.25, postExp * 0.88);
            }
            try { engine.post.exposure = postExp; } catch (e) { /* ignore */ }
            report('beat', {
              mean: +mean.toFixed(1),
              max: mx | 0,
              exposure: +postExp.toFixed(2),
              chain: clearedChain,
              stack: (function () {
                try {
                  var out = [];
                  var el = document.elementFromPoint(Math.round(window.innerWidth / 2), Math.round(window.innerHeight / 2));
                  out.push('anchor=' + (appRoot.tagName || '').toLowerCase() + '.' + String(appRoot.className || '').split(' ')[0].slice(0, 16) + '|' + window.getComputedStyle(appRoot).backgroundColor);
                  for (var si = 0; si < 6 && el && el !== document.documentElement; si++) {
                    var cs = window.getComputedStyle(el);
                    out.push((el.tagName || '?').toLowerCase() + '.' +
                      String(el.className || '').split(' ')[0].slice(0, 18) + '|' + cs.backgroundColor);
                    el = el.parentElement;
                  }
                  return out;
                } catch (e) { return ['probe-fail']; }
              })(),
              frames: frameCount,
              fps: lastBeatT ? +(((frameCount - lastBeatFrames) / Math.max(0.5, t - lastBeatT))).toFixed(1) : null,
              post: !!engine.postEnabled,
              fx: !!engine.fx,
              gain: engine.gain,
              canvas: canvas.width + 'x' + canvas.height,
              idle: ts - (source.lastTokenAt || 0) > IDLE_MS,
              opacity: stRef.current.opacity,
              palette: stRef.current.palette,
              dataNab: document.documentElement.getAttribute('data-nab'),
              wall: document.querySelectorAll('.nab-wall').length
            });
          } catch (e) { /* ignore */ }
        }
      }
      raf = requestAnimationFrame(frameLoop);

      return function cleanup() {
        disposed = true;
        if (raf) cancelAnimationFrame(raf);
        window.removeEventListener('resize', resize);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('error', onErr);
        try { clearInterval(paintTimer); } catch (e) { /* ignore */ }
        try { source.dispose(); } catch (e) { /* ignore */ }
        try {
          var gl = canvas.getContext('webgl2');
          var lose = gl && gl.getExtension('WEBGL_lose_context');
          if (lose) lose.loseContext();
        } catch (e) { /* ignore */ }
        try { if (wall.parentNode) wall.parentNode.removeChild(wall); } catch (e) { /* ignore */ }
        try {
          if ('__nabPrevPos' in appRoot) { appRoot.style.position = appRoot.__nabPrevPos; delete appRoot.__nabPrevPos; }
          if ('__nabPrevZ' in appRoot) { appRoot.style.zIndex = appRoot.__nabPrevZ; delete appRoot.__nabPrevZ; }
        } catch (e) { /* ignore */ }
        try { htmlEl.removeAttribute('data-nab'); htmlEl.removeAttribute('data-nab-ink'); } catch (e) { /* ignore */ }
        try {
          var cn = document.body;
          var cd = 0;
          while (cn && cd < 8) {
            if ('__nabPrevBg' in cn) { cn.style.backgroundColor = cn.__nabPrevBg; delete cn.__nabPrevBg; }
            if ('__nabPrevBgImg' in cn) { cn.style.backgroundImage = cn.__nabPrevBgImg; delete cn.__nabPrevBgImg; }
            var nx = cn.firstElementChild;
            if (!nx || nx === wall) break;
            cn = nx; cd++;
          }
        } catch (e) { /* ignore */ }
        settleRef.current = null;
        sourceRef.current = null;
        wallRef.current = null;
      };
    }, []);

    var visible = st.on;
    var status = statusRef.current;
    var pct = Math.round(st.opacity * 100);

    function reconnect() {
      var src = sourceRef.current;
      if (!src) return;
      src.restart(function () {}, function (s) {
        statusRef.current.mode = s === 'bridge' ? 'bridge' : 'offline';
        setTick(function (n) { return n + 1; });
      });
    }

    return h(React.Fragment, null,
      h('style', { key: 'css' }, CSS),

      h('div', { key: 'ui', className: 'nab-ui', ref: rootRef },
        openPanel ? h('div', { className: 'nab-cfg', role: 'dialog', 'aria-label': 'Neural background settings' },
          h('div', { className: 'nab-row' },
            h('b', null, 'Status'),
            h('span', { className: 'nab-val' },
              !visible ? 'Off' : (status.mode === 'bridge' ? 'Live · connected' : 'Idle · no bridge'))
          ),
          h('label', { className: 'nab-row' },
            h('span', null, 'Brightness'),
            h('span', { style: { display: 'flex', alignItems: 'center' } },
              h('input', {
                type: 'range', min: '5', max: '100', step: '1', value: String(pct),
                'aria-label': 'Background brightness',
                onChange: function (e) { apply({ opacity: Number(e.target.value) / 100 }); }
              }),
              h('span', { className: 'nab-val', style: { marginLeft: '7px', minWidth: '34px', textAlign: 'right' } }, pct + '%')
            )
          ),
          h('label', { className: 'nab-row' },
            h('span', null, 'Glow (bloom)'),
            h('input', {
              type: 'checkbox', checked: !!st.glow,
              onChange: function (e) { apply({ glow: e.target.checked }); }
            })
          ),
          h('label', { className: 'nab-row' },
            h('span', null, 'Quality'),
            h('select', {
              value: String(st.quality), 'aria-label': 'Quality',
              onChange: function (e) { apply({ quality: Number(e.target.value) }); }
            },
              h('option', { value: '1' }, 'sharp'),
              h('option', { value: '0.8' }, 'balanced'),
              h('option', { value: '0.6' }, 'smooth'),
              h('option', { value: '0.45' }, 'fastest')
            )
          ),
          h('label', { className: 'nab-row' },
            h('span', null, 'Frame rate'),
            h('select', {
              value: String(st.fps), 'aria-label': 'Frame rate',
              onChange: function (e) { apply({ fps: Number(e.target.value) }); }
            },
              h('option', { value: '15' }, '15'),
              h('option', { value: '30' }, '30'),
              h('option', { value: '60' }, '60'),
              h('option', { value: '0' }, 'max')
            )
          ),
          h('label', { className: 'nab-row' },
            h('span', null, 'Palette'),
            h('select', {
              value: st.palette, 'aria-label': 'Palette',
              onChange: function (e) { apply({ palette: e.target.value }); }
            },
              h('option', { value: 'auto' }, 'auto'),
              h('option', { value: 'dark' }, 'deep space'),
              h('option', { value: 'paper' }, 'paper ink')
            )
          ),
          h('div', { className: 'nab-row' },
            h('span', { className: 'nab-hint' },
              (status.tps ? status.tps.toFixed(1) : '0') + ' tok/s · ' + status.calls + ' calls'),
            h('button', {
              className: 'nab-btn', style: { height: '22px', padding: '0 9px' },
              onClick: reconnect
            }, 'Reconnect')
          ),
          h('div', { className: status.mode === 'bridge' ? 'nab-hint' : 'nab-hint nab-err' },
            status.mode === 'bridge'
              ? 'Live from ' + BRIDGE + ' — lights up on every model call'
              : 'Bridge offline: idle shimmer only. Start neural-live/bridge/server.mjs.'
          ),
          status.light ? h('div', { className: 'nab-hint' },
            'Light theme detected — scene inverted to stay readable. Switch DSH to dark for the original deep-space look.') : null
        ) : null,

        h('button', {
          className: 'nab-btn', 'data-on': visible ? '1' : '0',
          'aria-pressed': visible,
          title: 'Neural background — click to toggle, right-click for settings',
          onClick: function (e) { e.preventDefault(); apply({ on: !visible }); },
          onContextMenu: function (e) { e.preventDefault(); setOpenPanel(function (v) { return !v; }); },
          onDoubleClick: function (e) { e.preventDefault(); setOpenPanel(function (v) { return !v; }); }
        },
          h('span', { className: 'nab-dot' }),
          'Neural BG'
        )
      )
    );
  };
}
