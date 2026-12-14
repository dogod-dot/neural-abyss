/* dsh-neural-abyss-bg · client bundle — 由 tools/build-bg-client.mjs 生成，请勿手改。
 *
 * 内联：util.js + topology.js + fx.js + engine.js + signal.js
 * 用途：在 DSH Web 界面里挂一张透明 WebGL2 画布当背景（神经纤维 / 脉冲 / 冲击波），
 *      右下角一个「神经背景」按钮开关，右键打开设置；数据默认接本机桥接
 *      http://127.0.0.1:7788/events，连不上时用本地合成的画面。
 */
window.__ModuleLoader__.load({
  id: "dsh-neural-abyss-bg",
  factory: function (require) {
    var React = require('react');

    /* ---------- 内联运行时：写进局部 NL，不碰宿主的 window ---------- */
    var NL = (function (window) {

      /* ======================= util.js ======================= */
      /* NEURAL ABYSS — util.js
       * 数学 / 矩阵 / 随机 / DOM / 格式化。全局 NL.util（classic script，无依赖）。
       */
      (function () {
        'use strict';
        var NL = (window.NL = window.NL || {});
        var U = {};
      
        /* ---------- 标量 ---------- */
        U.clamp = function (x, a, b) { return x < a ? a : x > b ? b : x; };
        U.lerp = function (a, b, t) { return a + (b - a) * t; };
        U.smoothstep = function (e0, e1, x) {
          var t = U.clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
          return t * t * (3 - 2 * t);
        };
        U.damp = function (a, b, lambda, dt) { return U.lerp(a, b, 1 - Math.exp(-lambda * dt)); };
        U.mix = U.lerp;
        U.TAU = Math.PI * 2;
        U.deg = Math.PI / 180;
      
        /* ---------- 随机（可复现） ---------- */
        U.mulberry32 = function (seed) {
          var a = seed >>> 0;
          return function () {
            a = (a + 0x6d2b79f5) >>> 0;
            var t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
          };
        };
        U.hash = function (x) {
          var n = Math.sin(x * 127.1) * 43758.5453123;
          return n - Math.floor(n);
        };
        U.rand = Math.random;
        U.randRange = function (a, b) { return a + Math.random() * (b - a); };
        U.pick = function (arr) { return arr[(Math.random() * arr.length) | 0]; };
      
        /* ---------- 4x4 矩阵（列主序，WebGL 约定） ---------- */
        var M = (U.mat4 = {});
        M.create = function () {
          var m = new Float32Array(16);
          m[0] = m[5] = m[10] = m[15] = 1;
          return m;
        };
        M.identity = function (m) {
          m[0] = 1; m[1] = 0; m[2] = 0; m[3] = 0;
          m[4] = 0; m[5] = 1; m[6] = 0; m[7] = 0;
          m[8] = 0; m[9] = 0; m[10] = 1; m[11] = 0;
          m[12] = 0; m[13] = 0; m[14] = 0; m[15] = 1;
          return m;
        };
        M.perspective = function (out, fovy, aspect, near, far) {
          var f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
          out[0] = f / aspect; out[1] = 0; out[2] = 0; out[3] = 0;
          out[4] = 0; out[5] = f; out[6] = 0; out[7] = 0;
          out[8] = 0; out[9] = 0; out[10] = (far + near) * nf; out[11] = -1;
          out[12] = 0; out[13] = 0; out[14] = 2 * far * near * nf; out[15] = 0;
          return out;
        };
        M.lookAt = function (out, eye, center, up) {
          var zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
          var zl = Math.hypot(zx, zy, zz) || 1;
          zx /= zl; zy /= zl; zz /= zl;
          var xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
          var xl = Math.hypot(xx, xy, xz) || 1;
          xx /= xl; xy /= xl; xz /= xl;
          var yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
          out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
          out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
          out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
          out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
          out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
          out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
          out[15] = 1;
          return out;
        };
        M.multiply = function (out, a, b) {
          for (var c = 0; c < 4; c++) {
            var b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
            out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
            out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
            out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
            out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
          }
          return out;
        };
        M.project = function (vp, p, out) {
          var x = p[0], y = p[1], z = p[2];
          var w = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
          out[0] = (vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / w;
          out[1] = (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / w;
          out[2] = (vp[2] * x + vp[6] * y + vp[10] * z + vp[14]) / w;
          out[3] = w;
          return out;
        };
      
        /* ---------- 颜色 ---------- */
        // hue 0..1（HSL）→ [r,g,b]，s/l 可选
        U.hsl = function (h, s, l, out) {
          h = ((h % 1) + 1) % 1;
          var a = s * Math.min(l, 1 - l);
          function f(n) {
            var k = (n + h * 12) % 12;
            return l - a * Math.max(-1, Math.min(Math.min(k - 3, 9 - k), 1));
          }
          out = out || [0, 0, 0];
          out[0] = f(0); out[1] = f(8); out[2] = f(4);
          return out;
        };
        U.hueToRgb = function (hue, out) { return U.hsl(hue, 0.95, 0.62, out); };
      
        /* ---------- DOM ---------- */
        U.el = function (tag, attrs, kids) {
          var e = document.createElement(tag);
          if (attrs) for (var k in attrs) {
            if (k === 'class') e.className = attrs[k];
            else if (k === 'html') e.innerHTML = attrs[k];
            else if (k === 'text') e.textContent = attrs[k];
            else e.setAttribute(k, attrs[k]);
          }
          if (kids) (Array.isArray(kids) ? kids : [kids]).forEach(function (c) {
            if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
          });
          return e;
        };
        U.raf = function (fn) {
          var id = requestAnimationFrame(function loop(t) { fn(t); id = 0; });
          return function () { if (id) cancelAnimationFrame(id); };
        };
      
        /* ---------- 格式化 ---------- */
        U.fmtK = function (n) {
          if (!isFinite(n)) return '—';
          if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
          if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
          if (n >= 1e4) return (n / 1e3).toFixed(1) + 'k';
          if (n >= 1e3) return (n / 1e3).toFixed(2) + 'k';
          return String(Math.round(n));
        };
        U.fmtInt = function (n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
        U.fmtPct = function (x) { return (x * 100).toFixed(0) + '%'; };
      
        /* ---------- 其它 ---------- */
        U.throttle = function (fn, ms) {
          var last = 0;
          return function () {
            var now = (performance || Date).now ? performance.now() : Date.now();
            if (now - last < ms) return;
            last = now;
            return fn.apply(this, arguments);
          };
        };
        U.note = function () {
          var msg = Array.prototype.join.call(arguments, ' ');
          console.log('%c[abyss] %c' + msg, 'color:#4ff0ff', 'color:#8fb6c8');
        };
      
        NL.util = U;
      })();


      /* ======================= topology.js ======================= */
      /* NEURAL ABYSS — topology.js
       * 生成"推理核心"的神经拓扑：L 层环状神经元 + 层内递归边 + 稀疏跨层边 + 跳跃残差边。
       * 输出扁平 typed array，供 WebGL 直接吃，零 GC。
       */
      (function () {
        'use strict';
        var NL = (window.NL = window.NL || {});
      
        var LAYER_PLAN = [
          { name: 'EMBED', kind: 'embed' },
          { name: 'ATT·0', kind: 'attn' },
          { name: 'MOE·1', kind: 'moe' },
          { name: 'ATT·2', kind: 'attn' },
          { name: 'MLA·3', kind: 'attn' },
          { name: 'MOE·4', kind: 'moe' },
          { name: 'ATT·5', kind: 'attn' },
          { name: 'MTP·6', kind: 'moe' },
          { name: 'DECODE', kind: 'decode' },
          { name: 'LOGITS', kind: 'logits' },
          { name: 'OUT', kind: 'out' }
        ];
      
        function build(opt) {
          opt = opt || {};
          var plan = opt.plan || LAYER_PLAN;
          var ring = opt.ring || 56;        // 每层环上神经元
          var coreN = opt.core || 10;       // 每层内核神经元
          var R = opt.radius || 1.72;       // 环半径
          var span = opt.span || 12.6;      // 层间总跨度
          var rnd = NL.util.mulberry32(opt.seed || 20261213);
      
          var nL = plan.length;
          var perLayer = ring + coreN;
          var nNodes = nL * perLayer;
      
          var pos = new Float32Array(nNodes * 3);
          var radius = new Float32Array(nNodes);
          var hue = new Float32Array(nNodes);
          var layerOf = new Uint16Array(nNodes);
          var kindOf = new Uint8Array(nNodes); // 0=ring 1=core
          var indexInLayer = new Uint16Array(nNodes);
      
          var layers = [];
          var x0 = -span / 2, step = span / (nL - 1);
      
          var KIND = { embed: 0, attn: 1, moe: 2, decode: 3, logits: 4, out: 5 };
      
          for (var i = 0; i < nL; i++) {
            var L = plan[i];
            var lx = x0 + i * step;
            // 中间层半径略鼓，两端收束 —— 整体像一个纺锤形核心
            var u = nL > 1 ? i / (nL - 1) : 0.5;
            var bulge = 0.86 + 0.16 * Math.sin(Math.PI * Math.pow(u, 0.92));
            var rad = R * bulge * (0.94 + 0.12 * rnd());
            layers.push({
              i: i, name: L.name, kind: L.kind, kindId: KIND[L.kind] || 0,
              x: lx, radius: rad, first: i * perLayer, count: perLayer,
              ringStart: i * perLayer, ringCount: ring
            });
      
            // 环
            for (var k = 0; k < ring; k++) {
              var a = (k / ring) * Math.PI * 2 + i * 0.21;
              var rr = rad * (0.965 + 0.07 * rnd());
              var id = i * perLayer + k;
              pos[id * 3] = lx + (rnd() - 0.5) * 0.16;
              pos[id * 3 + 1] = Math.cos(a) * rr;
              pos[id * 3 + 2] = Math.sin(a) * rr;
              radius[id] = 0.036 + rnd() * 0.022;
              layerOf[id] = i;
              kindOf[id] = 0;
              indexInLayer[id] = k;
              // 色相沿层推进：青(0.50) → 紫(0.74) → 洋红(0.90)
              hue[id] = 0.495 + 0.330 * u + (rnd() - 0.5) * 0.040;
            }
            // 内核
            for (var c = 0; c < coreN; c++) {
              var id2 = i * perLayer + ring + c;
              var ang = (c / coreN) * Math.PI * 2;
              var r2 = rad * 0.24 * (0.5 + rnd());
              pos[id2 * 3] = lx + (rnd() - 0.5) * 0.36;
              pos[id2 * 3 + 1] = Math.cos(ang) * r2 * 0.7;
              pos[id2 * 3 + 2] = Math.sin(ang) * r2;
              radius[id2] = 0.05 + rnd() * 0.035;
              layerOf[id2] = i;
              kindOf[id2] = 1;
              indexInLayer[id2] = ring + c;
              hue[id2] = 0.55 + 0.26 * u + (rnd() - 0.5) * 0.08;
            }
          }
      
          /* ---------- 边 ---------- */
          var ea = [], eb = [], i;
          function push(a, b, w, kind) { ea.push(a); eb.push(b); w.push(kind); }
          var ew = []; // 打包：w 与 kind 分开存，勿混
      
          var eA = [], eB = [], eW = [], eK = [];
          function addEdge(a, b, w, k) { eA.push(a); eB.push(b); eW.push(w); eK.push(k); }
      
          for (var li = 0; li < nL; li++) {
            var l = layers[li], base = l.first;
            // 层内环：每个节点连到后 1、后 3 —— 形成顺时针的"电流"
            for (var j = 0; j < ring; j++) {
              var s = base + j;
              addEdge(s, base + ((j + 1) % ring), 0.55 + rnd() * 0.25, 0);
              if (j % 2 === 0) addEdge(s, base + ((j + 3) % ring), 0.3, 0);
              // 环 ↔ 内核
              if (j % 4 === 0) addEdge(s, base + ring + (j / 4) % coreN, 0.42, 2);
            }
            // 内核互连成小环
            for (var j2 = 0; j2 < coreN; j2++) {
              addEdge(base + ring + j2, base + ring + ((j2 + 1) % coreN), 0.6, 2);
            }
            // 跨层：稀疏扇形投射到下一层（3 条）+ 内核主轴
            if (li < nL - 1) {
              var nb = layers[li + 1].first;
              for (var j3 = 0; j3 < ring; j3++) {
                var src = base + j3;
                var fan = 2 + (j3 % 2);
                for (var f = 0; f < fan; f++) {
                  var tgt = (j3 * 3 + f * 7 + li * 5 + ((rnd() * 3) | 0)) % ring;
                  addEdge(src, nb + tgt, 0.30 + rnd() * 0.4, 1);
                }
              }
              for (var k4 = 0; k4 < coreN; k4++) {
                addEdge(base + ring + k4, nb + ring + ((k4 + 1) % coreN), 0.8, 3);
              }
              // 每 3 个环节点有一条长跳残差（跳两层）
              if (li < nL - 2) {
                var n2 = layers[li + 2].first;
                for (var j4 = 0; j4 < ring; j4 += 3) {
                  addEdge(base + j4, n2 + ((j4 + 13) % ring), 0.14, 4);
                }
              }
            }
          }
      
          // 入口 / 出口：把流入流出画成"束"
          var inBase = layers[0].first, outBase = layers[nL - 1].first;
      
          var nE = eA.length;
          var edges = {
            n: nE,
            a: new Uint32Array(nE),
            b: new Uint32Array(nE),
            w: new Float32Array(nE),
            kind: new Uint8Array(nE)
          };
          for (var e = 0; e < nE; e++) {
            edges.a[e] = eA[e]; edges.b[e] = eB[e];
            edges.w[e] = eW[e]; edges.kind[e] = eK[e];
          }
      
          // 每个节点出发的边（脉冲调度用）
          var outStart = new Uint32Array(nNodes + 1);
          for (var e2 = 0; e2 < nE; e2++) outStart[edges.a[e2] + 1]++;
          for (var n2 = 0; n2 < nNodes; n2++) outStart[n2 + 1] += outStart[n2];
          var outEdges = new Uint32Array(nE);
          var cursor = outStart.slice(0, nNodes);
          for (var e3 = 0; e3 < nE; e3++) outEdges[cursor[edges.a[e3]]++] = e3;
      
          return {
            nLayers: nL, nNodes: nNodes, nEdges: nE,
            perLayer: perLayer, ring: ring, core: coreN, span: span,
            layers: layers,
            pos: pos, radius: radius, hue: hue, layerOf: layerOf,
            kindOf: kindOf, indexInLayer: indexInLayer,
            edges: edges, outStart: outStart, outEdges: outEdges,
            entryNode: inBase, exitNode: outBase + (ring >> 1)
          };
        }
      
        // 节点在两帧间的稳定伪随机相位（用于闪烁）
        function nodePhase(topo) {
          var ph = new Float32Array(topo.nNodes);
          for (var i = 0; i < topo.nNodes; i++) ph[i] = NL.util.hash(i * 1.7 + 0.3) * Math.PI * 2;
          return ph;
        }
      
        NL.Topology = { build: build, nodePhase: nodePhase, LAYER_PLAN: LAYER_PLAN };
      })();


      /* ======================= fx.js ======================= */
      /*!
       * neural-live/js/lib/fx.js — NL.fx :: WebGL2 后处理（泛光 / 色散 / 扫描线 / 颗粒 / 暗角 / 色调映射 / 抖动）
       * 契约见 neural-live/CONTRACT.md §E。classic script，无外部依赖，只写 window.NL.fx。
       *
       *   var fx = NL.fx.create(gl, {w: w, h: h});
       *   fx.resize(w, h);
       *   fx.begin();               // 绑定场景 FBO（RGBA16F 优先，退化 RGBA8）+ 清透明黑
       *   ... 场景绘制 ...
       *   fx.end({bloom:1.0, threshold:0.62, exposure:1.05, aberration:0.0016,
       *           grain:0.055, vignette:0.42, scanline:0.035, heat:0.5, time:12.34});
       *   // 额外可选：dither(0..1 抖动强度，默认 1)、lens(桶形畸变，默认随 heat 0.008~0.018，上限 0.02)
       *   fx.dispose();
       *
       * 设计要点：
       *  - 场景离屏 target：RGBA16F（EXT_color_buffer_float / EXT_color_buffer_half_float，
       *    并且做一次「写-读回」探测确认驱动真的能吃 16F），否则降级 RGBA8 并 console.warn；
       *    始终带 DEPTH_COMPONENT24。
       *  - 泛光链 = 5 级 dual-kawase 风格：bright(1/2) → 13-tap 逐级降到 1/32 → 9-tap tent 逐级加性上采样。
       *  - 合成在全分辨率做，texel 尺寸由 textureSize() 求，不进 uniform；每帧 uniform 调用只有 4 次。
       *  - 帧内零分配：begin()/end() 不 new 对象，不调 getParameter（避免返回数组）。
       *  - 纹理绑定与 program 绑定不做跨调用缓存：调用方（NL.Engine）会在 begin()/end() 之间
       *    自己 activeTexture / bindTexture / useProgram，缓存命中会串图（历史 bug：把激活贴图
       *    当成场景贴图采样，整屏粉色方块）。
       *  - 着色器编译失败时打印带行号的 infoLog 并抛出可读异常（绝不静默黑屏）。
       */
      (function (global) {
        'use strict';
      
        var NL = global.NL || (global.NL = {});
        var VERSION = '1.1.0';
        var LEVELS = 5;               // 泛光降采样级数（含 1/2 的首级）
      
        /* ============================================================ GLSL ==== */
      
        var VS_QUAD = `#version 300 es
      precision highp float;
      layout(location = 0) in vec2 aPos;
      out vec2 vUv;
      void main() {
        vUv = aPos * 0.5 + 0.5;
        gl_Position = vec4(aPos, 0.0, 1.0);
      }
      `;
      
        var FS_BRIGHT = `#version 300 es
      precision highp float;
      precision highp sampler2D;
      in vec2 vUv;
      uniform sampler2D uSrc;
      uniform vec2 uThresh;
      out vec4 oColor;
      void main() {
        vec3 c = max(texture(uSrc, vUv).rgb, vec3(0.0));
        float br = max(c.r, max(c.g, c.b));
        float knee = max(uThresh.x * uThresh.y, 1e-4);
        float soft = clamp(br - uThresh.x + knee, 0.0, 2.0 * knee);
        soft = soft * soft / (4.0 * knee);
        float w = max(soft, br - uThresh.x) / max(br, 1e-4);
        oColor = vec4(c * w, 1.0);
      }
      `;
      
        var FS_DOWN = `#version 300 es
      precision highp float;
      precision highp sampler2D;
      in vec2 vUv;
      uniform sampler2D uSrc;
      out vec4 oColor;
      void main() {
        vec2 t = 1.0 / vec2(textureSize(uSrc, 0));
        vec3 a = texture(uSrc, vUv + t * vec2(-1.0, -1.0)).rgb;
        vec3 b = texture(uSrc, vUv + t * vec2( 1.0, -1.0)).rgb;
        vec3 c = texture(uSrc, vUv + t * vec2(-1.0,  1.0)).rgb;
        vec3 d = texture(uSrc, vUv + t * vec2( 1.0,  1.0)).rgb;
        vec3 e = texture(uSrc, vUv).rgb;
        vec3 f = texture(uSrc, vUv + t * vec2(-2.0, -2.0)).rgb;
        vec3 g = texture(uSrc, vUv + t * vec2( 2.0, -2.0)).rgb;
        vec3 h = texture(uSrc, vUv + t * vec2(-2.0,  2.0)).rgb;
        vec3 i = texture(uSrc, vUv + t * vec2( 2.0,  2.0)).rgb;
        vec3 j = texture(uSrc, vUv + t * vec2(-2.0,  0.0)).rgb;
        vec3 k = texture(uSrc, vUv + t * vec2( 0.0, -2.0)).rgb;
        vec3 l = texture(uSrc, vUv + t * vec2( 0.0,  2.0)).rgb;
        vec3 m = texture(uSrc, vUv + t * vec2( 2.0,  0.0)).rgb;
        vec3 o = e * 0.125;
        o += (a + b + c + d) * 0.125;
        o += (f + g + h + i) * 0.03125;
        o += (j + k + l + m) * 0.0625;
        oColor = vec4(o, 1.0);
      }
      `;
      
        var FS_UP = `#version 300 es
      precision highp float;
      precision highp sampler2D;
      in vec2 vUv;
      uniform sampler2D uSrc;
      out vec4 oColor;
      void main() {
        vec2 t = 1.0 / vec2(textureSize(uSrc, 0));
        vec3 c = texture(uSrc, vUv + vec2(-t.x, -t.y)).rgb;
        c += texture(uSrc, vUv + vec2( 0.0, -t.y)).rgb * 2.0;
        c += texture(uSrc, vUv + vec2( t.x, -t.y)).rgb;
        c += texture(uSrc, vUv + vec2(-t.x,  0.0)).rgb * 2.0;
        c += texture(uSrc, vUv).rgb * 4.0;
        c += texture(uSrc, vUv + vec2( t.x,  0.0)).rgb * 2.0;
        c += texture(uSrc, vUv + vec2(-t.x,  t.y)).rgb;
        c += texture(uSrc, vUv + vec2( 0.0,  t.y)).rgb * 2.0;
        c += texture(uSrc, vUv + vec2( t.x,  t.y)).rgb;
        oColor = vec4(c * 0.0625, 1.0);
      }
      `;
      
        var FS_COMPOSITE = `#version 300 es
      precision highp float;
      precision highp sampler2D;
      in vec2 vUv;
      uniform sampler2D uScene;
      uniform sampler2D uBloom;
      uniform vec4 uBloomExp;
      uniform vec4 uScreen;
      uniform vec4 uTimeAspect;
      uniform float uWarp;
      uniform vec3 uMood;
      out vec4 oColor;
      
      const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
      
      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      
      vec3 acesApprox(vec3 x) {
        const float a = 2.51;
        const float b = 0.03;
        const float c = 2.43;
        const float d = 0.59;
        const float e = 0.14;
        return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
      }
      
      void main() {
        float aspect = max(uTimeAspect.y, 1e-4);
        float time = uTimeAspect.x;
        float bloom = uBloomExp.x;
        float exposure = uBloomExp.y;
        float grain = uBloomExp.w;
        float vignette = uScreen.x;
        float scanline = uScreen.y;
        float heat = uScreen.z;
        float lens = uScreen.w;
        float ab = uBloomExp.z * (1.0 + 0.35 * heat);
      
        vec2 p = vUv - 0.5;
        p.x *= aspect;
        float r2 = dot(p, p);
      
        vec2 q = p * (1.0 - lens * r2);
        // 冲击波引力透镜：峰值时整幅画面沿径向被"吸"一下（中心强、边缘衰减），200ms 内衰减回位
        float wp = uWarp * exp(-r2 * 1.7);
        q *= 1.0 + wp * 0.16;
        q.x /= aspect;
        vec2 uv = vec2(0.5) + q;
      
        vec2 dir = vec2(0.0);
        if (r2 > 1e-7) {
          dir = p * inversesqrt(r2);
        }
        vec2 off = vec2(dir.x / aspect, dir.y) * ab * (0.25 + 1.6 * r2);
      
        vec3 col;
        col.r = texture(uScene, uv + off).r;
        col.g = texture(uScene, uv).g;
        col.b = texture(uScene, uv - off).b;
      
        vec2 bts = 1.0 / vec2(textureSize(uBloom, 0));
        vec2 bo = bts * 0.85;
        vec3 bl = texture(uBloom, uv + vec2(bo.x, bo.y)).rgb;
        bl += texture(uBloom, uv + vec2(-bo.x, bo.y)).rgb;
        bl += texture(uBloom, uv + vec2(bo.x, -bo.y)).rgb;
        bl += texture(uBloom, uv + vec2(-bo.x, -bo.y)).rgb;
        bl += texture(uBloom, uv).rgb * 2.0;
        col += bl * (bloom * 0.1666667);
      
        // 变形镜头光条（anamorphic streak）：把泛光沿水平方向拉成一条细长的冷蓝光带。
        // 只在 uTimeAspect.w（streak 强度）> 0 时才跑这 17 次采样。
        float streak = uTimeAspect.w;
        if (streak > 0.001) {
          vec2 sdir = vec2(1.0 / vec2(textureSize(uBloom, 0)).x, 0.0);
          vec3 st = vec3(0.0);
          float wsum = 0.0;
          for (int i = -8; i <= 8; i++) {
            float fi = float(i);
            float w = exp(-fi * fi / 26.0);
            st += texture(uBloom, uv + sdir * fi * 7.0).rgb * w;
            wsum += w;
          }
          st /= wsum;
          col += st * streak * vec3(0.45, 0.78, 1.35);
        }
      
        col *= exposure;
        col *= uMood;
      
        float lum = dot(col, LUMA);
        col += vec3(0.030, 0.0, 0.042) * heat * smoothstep(0.02, 0.55, lum);
      
        col = acesApprox(max(col, vec3(0.0)));
        col = pow(col, vec3(1.0 / 2.2));
      
        float scan = 0.5 + 0.5 * sin(gl_FragCoord.y * 2.0943951 + time * 1.35);
        col *= mix(1.0, 1.0 - scanline, scan);
      
        float vr = length(p);
        float vig = 1.0 - smoothstep(0.28, 1.30, vr);
        col *= mix(1.0, vig, vignette);
      
        float dl = dot(col, LUMA);
        vec2 gp = gl_FragCoord.xy + vec2(time * 137.13, time * 91.71);
        float n1 = hash12(gp);
        float n2 = hash12(gp * 1.3713 + 17.0);
        float n = n1 + n2 - 1.0;
        float gm = grain * (0.25 + 0.75 * (1.0 - dl)) * smoothstep(0.012, 0.16, dl);
        col += n * gm;
      
        float dith = hash12(gl_FragCoord.xy + fract(time * 3.0) * vec2(57.0, 31.0));
        col += (dith - 0.5) * (1.0 / 255.0) * uTimeAspect.z;
      
        oColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }
      `;
      
        var SHADER_NAMES = [
          'VS_QUAD(quad.vert)',
          'FS_BRIGHT(bloom-bright.frag)',
          'FS_DOWN(bloom-down13.frag)',
          'FS_UP(bloom-up-tent.frag)',
          'FS_COMPOSITE(composite.frag)'
        ];
      
        var DEFAULTS = {
          bloom: 1.0,
          threshold: 0.62,
          exposure: 1.05,
          aberration: 0.0016,
          streak: 0.0,
          warp: 0.0,
          mood: [1, 1, 1],
          grain: 0.055,
          vignette: 0.42,
          scanline: 0.035,
          heat: 0.5,
          time: 0,
          dither: 1
        };
      
        var warnedFmt = false;
      
        /* ========================================================= helpers ==== */
      
        function num(v, d) {
          return (typeof v === 'number' && v === v && Math.abs(v) !== Infinity) ? v : d;
        }
      
        function clampf(v, a, b) {
          return v < a ? a : (v > b ? b : v);
        }
      
        function warn(msg) {
          if (global.console && global.console.warn) global.console.warn('[NL.fx] ' + msg);
        }
      
        /** 把 ANGLE 的 "ERROR: 0:12: ..." 翻译成带源码行号的报告。 */
        function annotate(src, log) {
          var lines = String(src).split('\n');
          var out = [];
          var re = /(ERROR|WARNING):\s*\d+:(\d+):\s*([^\n]*)/g;
          var m, seen = {}, guard = 0;
          while ((m = re.exec(String(log))) && guard++ < 64) {
            var ln = parseInt(m[2], 10);
            var key = m[1] + '|' + ln;
            if (seen[key]) continue;
            seen[key] = 1;
            out.push('  ' + m[1] + ' @ line ' + ln + ': ' + m[3]);
            for (var i = Math.max(1, ln - 2); i <= Math.min(lines.length, ln + 2); i++) {
              out.push((i === ln ? '  >> ' : '     ') + ('    ' + i).slice(-4) + ' | ' + lines[i - 1]);
            }
          }
          if (!out.length) {
            out.push('  infoLog: ' + String(log).replace(/\s+$/, ''));
            var n = Math.min(lines.length, 80);
            for (var k = 0; k < n; k++) out.push('     ' + ('    ' + (k + 1)).slice(-4) + ' | ' + lines[k]);
            if (lines.length > n) out.push('     ... (' + (lines.length - n) + ' more lines)');
          }
          return out.join('\n');
        }
      
        function compileShader(gl, type, src, name) {
          var sh = gl.createShader(type);
          if (!sh) throw new Error('[NL.fx] gl.createShader 返回 null（上下文丢失？）: ' + name);
          gl.shaderSource(sh, src);
          gl.compileShader(sh);
          if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
            var log = gl.getShaderInfoLog(sh) || '(empty infoLog)';
            var text = '[NL.fx] 着色器编译失败: ' + name + '\n' + annotate(src, log);
            var e = new Error(text);
            e.name = 'NL.FxShaderError';
            e.shaderName = name;
            e.infoLog = log;
            gl.deleteShader(sh);
            if (global.console && global.console.error) global.console.error(text);
            throw e;
          }
          return sh;
        }
      
        function linkProgram(gl, vsSrc, fsSrc, name) {
          var vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc, name + '.vert');
          var fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc, name + '.frag');
          var prog = gl.createProgram();
          gl.attachShader(prog, vs);
          gl.attachShader(prog, fs);
          gl.linkProgram(prog);
          if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            var log = gl.getProgramInfoLog(prog) || '(empty infoLog)';
            gl.deleteProgram(prog);
            var err = new Error('[NL.fx] 着色器链接失败: ' + name + '\n  infoLog: ' + log);
            err.name = 'NL.FxLinkError';
            if (global.console && global.console.error) global.console.error(err.message);
            throw err;
          }
          gl.deleteShader(vs);
          gl.deleteShader(fs);
          // 编译期缓存所有 uniform 位置 + 记录 sampler 名，运行期只做 uniform 值写入。
          var info = { name: name, prog: prog, u: {}, samplers: [] };
          var n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
          for (var i = 0; i < n; i++) {
            var au = gl.getActiveUniform(prog, i);
            if (!au) continue;
            info.u[au.name] = gl.getUniformLocation(prog, au.name);
            if (au.type === gl.SAMPLER_2D) info.samplers.push(au.name);
          }
          return info;
        }
      
        /* ========================================================= factory ==== */
      
        function create(gl, opts) {
          opts = opts || {};
          if (!gl || typeof gl.createShader !== 'function') {
            throw new Error('[NL.fx] create(gl) 需要一个已创建的 WebGL2 上下文');
          }
          if (typeof gl.texImage3D !== 'function' || typeof gl.createVertexArray !== 'function') {
            throw new Error('[NL.fx] 需要 WebGL2 上下文（检测不到 texImage3D / createVertexArray）');
          }
      
          var W = 0;
          var H = 0;
          var disposed = false;
          var failed = false;
          var warned = false;
          var hdr = false;
          var fmt = null;
          var SCENE = null;
          var LV = new Array(LEVELS);
          var curProg = null;
          var probeBuf = new Float32Array(4);
      
          for (var li = 0; li < LEVELS; li++) LV[li] = null;
      
          /* ---------- 全屏三角形 ---------- */
          var vao = gl.createVertexArray();
          var vbo = gl.createBuffer();
          gl.bindVertexArray(vao);
          gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
          gl.enableVertexAttribArray(0);
          gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
          gl.bindVertexArray(null);
      
          /* ---------- programs（编译失败直接抛可读异常） ---------- */
          var P = {
            bright: linkProgram(gl, VS_QUAD, FS_BRIGHT, 'bloom-bright'),
            down: linkProgram(gl, VS_QUAD, FS_DOWN, 'bloom-down13'),
            up: linkProgram(gl, VS_QUAD, FS_UP, 'bloom-up-tent'),
            comp: linkProgram(gl, VS_QUAD, FS_COMPOSITE, 'composite')
          };
          for (var k in P) {
            if (!Object.prototype.hasOwnProperty.call(P, k)) continue;
            gl.useProgram(P[k].prog);
            for (var si = 0; si < P[k].samplers.length; si++) {
              var sn = P[k].samplers[si];
              gl.uniform1i(P[k].u[sn], sn === 'uBloom' ? 1 : 0);
            }
          }
          gl.useProgram(null);
          curProg = null;
      
          /* ---------- target 管理 ---------- */
          function makeTex(w, h) {
            var t = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, t);
            gl.texImage2D(gl.TEXTURE_2D, 0, fmt.internal, w, h, 0, fmt.format, fmt.type, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 0);
            return t;
          }
      
          function makeTarget(w, h, withDepth) {
            var tex = makeTex(w, h);
            var fbo = gl.createFramebuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
            var depth = null;
            if (withDepth) {
              depth = gl.createRenderbuffer();
              gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
              gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
              gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
              gl.bindRenderbuffer(gl.RENDERBUFFER, null);
            }
            var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            return { tex: tex, fbo: fbo, depth: depth, w: w, h: h, ok: ok };
          }
      
          function freeTarget(t) {
            if (!t) return;
            if (t.depth) gl.deleteRenderbuffer(t.depth);
            if (t.tex) gl.deleteTexture(t.tex);
            if (t.fbo) gl.deleteFramebuffer(t.fbo);
          }
      
          function setFmt(half) {
            fmt = half
              ? { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, hdr: true }
              : { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, hdr: false };
          }
      
          function dropAll() {
            freeTarget(SCENE);
            SCENE = null;
            for (var i = 0; i < LEVELS; i++) { freeTarget(LV[i]); LV[i] = null; }
          }
      
          function supportsHDR() {
            if (NL.fx.forceRGBA8) return false;            // QA：强制走 8bit 回退路径
            return !!(gl.getExtension('EXT_color_buffer_float') ||
                      gl.getExtension('EXT_color_buffer_half_float'));
          }
      
          /**
           * 扩展存在 ≠ 驱动真的能用 16F 附件。清一个已知色再读回来验证一次；
           * 不一致（或 readPixels 抛错）就降级 RGBA8，而不是黑屏/花屏。
           */
          function probeHDRTarget() {
            try {
              gl.bindFramebuffer(gl.FRAMEBUFFER, SCENE.fbo);
              gl.viewport(0, 0, Math.min(W, 4), Math.min(H, 4));
              gl.disable(gl.BLEND);
              gl.colorMask(true, true, true, true);
              gl.clearColor(0.5, 0.25, 1.0, 1.0);
              gl.clear(gl.COLOR_BUFFER_BIT);
              gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, probeBuf);
              gl.bindFramebuffer(gl.FRAMEBUFFER, null);
              return Math.abs(probeBuf[0] - 0.5) < 0.02 &&
                     Math.abs(probeBuf[1] - 0.25) < 0.02 &&
                     Math.abs(probeBuf[2] - 1.0) < 0.02;
            } catch (e) {
              try { gl.bindFramebuffer(gl.FRAMEBUFFER, null); } catch (e2) { /* ignore */ }
              return false;
            }
          }
      
          function build(w, h) {
            W = Math.max(1, w | 0);
            H = Math.max(1, h | 0);
            dropAll();
      
            var wantHDR = supportsHDR();
            setFmt(wantHDR);
            SCENE = makeTarget(W, H, true);
      
            if (fmt.hdr && (!SCENE.ok || !probeHDRTarget())) {
              freeTarget(SCENE);
              SCENE = null;
              setFmt(false);
              SCENE = makeTarget(W, H, true);
              if (!warnedFmt) {
                warnedFmt = true;
                warn('RGBA16F 不可用或读写不一致，泛光链降级为 RGBA8（高光会在 1.0 饱和，泛光略平但不会黑屏）');
              }
            } else if (!fmt.hdr && !warnedFmt) {
              warnedFmt = true;
              warn('缺少 EXT_color_buffer_float，泛光链使用 RGBA8（高光会在 1.0 饱和）');
            }
      
            if (!SCENE.ok) {
              throw new Error('[NL.fx] 场景 FBO 不完整（' + W + 'x' + H + '），RGBA8 也不支持');
            }
            hdr = fmt.hdr;
      
            var lw = Math.max(1, W >> 1);
            var lh = Math.max(1, H >> 1);
            for (var i = 0; i < LEVELS; i++) {
              LV[i] = makeTarget(lw, lh, false);
              if (!LV[i].ok) {
                throw new Error('[NL.fx] 泛光 level ' + i + ' FBO 不完整（' + lw + 'x' + lh + '）');
              }
              lw = Math.max(1, lw >> 1);
              lh = Math.max(1, lh >> 1);
            }
          }
      
          function resize(w, h) {
            if (disposed) return false;
            w = Math.max(1, w | 0);
            h = Math.max(1, h | 0);
            if (SCENE && w === W && h === H) return true;
            try {
              build(w, h);
              api.width = W; api.height = H;
              api.sceneTexture = SCENE.tex;
              api.sceneFramebuffer = SCENE.fbo;
              api.hdr = hdr;
              return true;
            } catch (e) {
              return degrade(e);
            }
          }
      
          function degrade(e) {
            if (!warned) {
              warned = true;
              warn('降级停用：' + (e && e.message ? e.message : e));
            }
            failed = true;
            try { gl.bindFramebuffer(gl.FRAMEBUFFER, null); } catch (e2) { /* ignore */ }
            return false;
          }
      
          function bindProg(p) {
            if (curProg !== p) { gl.useProgram(p.prog); curProg = p; }
          }
      
          // 纹理绑定不做缓存：调用方会在 begin()/end() 之间自己 bindTexture（engine.js 把激活贴图
          // 绑在 TEXTURE0），缓存命中会让我们静默采样到别人的贴图 —— 上一版就是这样串出整屏粉块。
          function bindTex0(t) {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, t);
          }
      
          function bindTex1(t) {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, t);
          }
      
          function pass(fbo, w, h, additive) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.viewport(0, 0, w, h);
            if (additive) {
              gl.enable(gl.BLEND);
              gl.blendFunc(gl.ONE, gl.ONE);
            } else {
              gl.disable(gl.BLEND);
            }
            gl.drawArrays(gl.TRIANGLES, 0, 3);
          }
      
          /* ------------------------------ API ------------------------------ */
      
          function begin() {
            if (disposed || failed) return false;
            // 调用方两帧之间可能自己 useProgram，program 缓存必须失效
            curProg = null;
            try {
              gl.bindFramebuffer(gl.FRAMEBUFFER, SCENE.fbo);
              gl.viewport(0, 0, W, H);
              gl.disable(gl.SCISSOR_TEST);
              gl.colorMask(true, true, true, true);
              gl.depthMask(true);
              gl.clearColor(0, 0, 0, 0);
              gl.clearDepth(1);
              gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
              return true;
            } catch (e) {
              return degrade(e);
            }
          }
      
          function end(params) {
            if (disposed || failed) return false;
            if (!SCENE) return false;
            var p = params || DEFAULTS;
      
            var bloom = clampf(num(p.bloom, DEFAULTS.bloom), 0, 4);
            var threshold = clampf(num(p.threshold, DEFAULTS.threshold), 0, 4);
            var exposure = clampf(num(p.exposure, DEFAULTS.exposure), 0, 8);
            var aberration = clampf(num(p.aberration, DEFAULTS.aberration), 0, 0.05);
            var streak = clampf(num(p.streak, DEFAULTS.streak), 0, 3);
            var grain = clampf(num(p.grain, DEFAULTS.grain), 0, 0.3);
            var vignette = clampf(num(p.vignette, DEFAULTS.vignette), 0, 1);
            var scanline = clampf(num(p.scanline, DEFAULTS.scanline), 0, 0.4);
            var heat = clampf(num(p.heat, DEFAULTS.heat), 0, 1);
            var time = num(p.time, DEFAULTS.time);
            var dither = clampf(num(p.dither, 1), 0, 1);
            var lens = clampf(num(p.lens, 0.008 + 0.010 * heat), 0, 0.02);
            var warp = clampf(num(p.warp, DEFAULTS.warp), 0, 1.5);
            var mood = (p.mood && p.mood.length === 3) ? p.mood : DEFAULTS.mood;
      
            // 可选 QA 覆盖：NL.fx.override = {bloom:…, threshold:…, …} 会盖在调用方参数之上，
            // 用来在不改集成代码的前提下对真实页面 A/B 参数。默认 null，生产路径零影响。
            var ov = NL.fx.override;
            if (ov) {
              bloom = clampf(num(ov.bloom, bloom), 0, 4);
              threshold = clampf(num(ov.threshold, threshold), 0, 4);
              exposure = clampf(num(ov.exposure, exposure), 0, 8);
              aberration = clampf(num(ov.aberration, aberration), 0, 0.05);
              streak = clampf(num(ov.streak, streak), 0, 3);
              grain = clampf(num(ov.grain, grain), 0, 0.3);
              vignette = clampf(num(ov.vignette, vignette), 0, 1);
              scanline = clampf(num(ov.scanline, scanline), 0, 0.4);
              heat = clampf(num(ov.heat, heat), 0, 1);
            }
      
            // 热度高 → 阈值下降（更容易起泛光）
            var thr = clampf(threshold * (1 - 0.40 * heat), 0.02, 4);
      
            // 场景渲染动过 program / 纹理单元，进合成链前先作废 program 缓存
            curProg = null;
      
            try {
              gl.disable(gl.DEPTH_TEST);
              gl.disable(gl.CULL_FACE);
              gl.disable(gl.SCISSOR_TEST);
              gl.disable(gl.BLEND);
              gl.bindVertexArray(vao);
      
              if (bloom > 0.0005) {
                // 1) 亮部提取（1/2 分辨率，软膝）
                bindProg(P.bright);
                bindTex0(SCENE.tex);
                gl.uniform2f(P.bright.u.uThresh, thr, 0.5);
                pass(LV[0].fbo, LV[0].w, LV[0].h, false);
      
                // 2) 逐级 1/2 降采样（13-tap）
                bindProg(P.down);
                for (var i = 1; i < LEVELS; i++) {
                  bindTex0(LV[i - 1].tex);
                  pass(LV[i].fbo, LV[i].w, LV[i].h, false);
                }
      
                // 3) 逐级 9-tap tent 上采样 + 加性叠加（写 LV[i-1]，读 LV[i]，无同纹理反馈）
                bindProg(P.up);
                for (var u = LEVELS - 1; u >= 1; u--) {
                  bindTex0(LV[u].tex);
                  pass(LV[u - 1].fbo, LV[u - 1].w, LV[u - 1].h, true);
                }
              }
      
              // 4) 全分辨率合成 → 默认 framebuffer
              bindProg(P.comp);
              bindTex0(SCENE.tex);
              bindTex1(LV[0].tex);
              gl.uniform4f(P.comp.u.uBloomExp, bloom, exposure, aberration, grain);
              gl.uniform4f(P.comp.u.uScreen, vignette, scanline, heat, lens);
              gl.uniform4f(P.comp.u.uTimeAspect, time, W / Math.max(1, H), dither, streak);
              gl.uniform1f(P.comp.u.uWarp, warp);
              gl.uniform3f(P.comp.u.uMood, mood[0], mood[1], mood[2]);
              pass(null, gl.drawingBufferWidth, gl.drawingBufferHeight, false);
      
              gl.bindVertexArray(null);
              gl.disable(gl.BLEND);
              return true;
            } catch (e) {
              try { gl.bindVertexArray(null); } catch (e2) { /* ignore */ }
              return degrade(e);
            }
          }
      
          function dispose() {
            if (disposed) return;
            disposed = true;
            if (gl.isContextLost && gl.isContextLost()) return;
            dropAll();
            var names = ['bright', 'down', 'up', 'comp'];
            for (var i = 0; i < names.length; i++) {
              if (P[names[i]] && P[names[i]].prog) gl.deleteProgram(P[names[i]].prog);
              if (P[names[i]]) P[names[i]].prog = null;
            }
            gl.deleteBuffer(vbo);
            gl.deleteVertexArray(vao);
            curProg = null;
            api.sceneTexture = null;
            api.sceneFramebuffer = null;
          }
      
          var api = {
            version: VERSION,
            gl: gl,
            width: 0,
            height: 0,
            hdr: false,
            levelCount: LEVELS,
            sceneTexture: null,
            sceneFramebuffer: null,
            get failed() { return failed; },
            begin: begin,
            end: end,
            resize: resize,
            dispose: dispose
          };
      
          var w0 = num(opts.w, 0) || (gl.drawingBufferWidth | 0) || 1;
          var h0 = num(opts.h, 0) || (gl.drawingBufferHeight | 0) || 1;
          build(w0, h0);
          api.width = W;
          api.height = H;
          api.hdr = hdr;
          api.sceneTexture = SCENE.tex;
          api.sceneFramebuffer = SCENE.fbo;
      
          return api;
        }
      
        /* ========================================================= export ==== */
      
        NL.fx = NL.fx || {};
        NL.fx.create = create;
        NL.fx.version = VERSION;
        NL.fx.levels = LEVELS;
        NL.fx.defaults = DEFAULTS;
        NL.fx.shaders = SHADER_NAMES;
      
      })(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));


      /* ======================= engine.js ======================= */
      /* NEURAL ABYSS — engine.js  (v5)
       * WebGL2 渲染器。
       *  - 神经纤维：曲线束（每根 10 段折线），颜色/亮度全在 vertex shader 里由
       *    「层激活 + 节点激活纹理 + 时间相位」算出，CPU 每帧只上传一张 tiny 的激活纹理。
       *  - 神经元：实例化 billboard，激活值同样来自那张纹理。
       *  - 脉冲彗星：实例化，CPU 只写位置（数量少，尺寸有硬上限）。
       *  - 背景：深渊星云 + 尘埃 + 轴心光带；后处理交给 NL.fx。
       */
      (function () {
        'use strict';
        var NL = (window.NL = window.NL || {});
        var U = NL.util;
      
        var MAX_PULSE = 2200;
        var DUST = 1600;
        var SEG = 10;              // 每根纤维的折线段数
        var ACT_W = 64;            // 激活纹理宽
      
        /* ======================= shaders ======================= */
        var VS_QUAD2 = ['#version 300 es', 'in vec2 aPos;', 'void main(){ gl_Position = vec4(aPos, 0.999, 1.0); }'].join('\n');
      
        var FS_BG = [
          '#version 300 es',
          'precision highp float;',
          'uniform vec2 uRes; uniform float uTime; uniform float uEnergy; uniform float uFocus;',
          'out vec4 outColor;',
          'float h21(vec2 p){ p = fract(p*vec2(233.34,851.73)); p += dot(p,p+23.45); return fract(p.x*p.y); }',
          'vec2 h22(vec2 p){ return vec2(h21(p), h21(p+vec2(37.1,91.7))); }',
          'float vn(vec2 p){',
          '  vec2 i = floor(p), f = fract(p);',
          '  f = f*f*(3.0-2.0*f);',
          '  float a = h21(i), b = h21(i+vec2(1,0)), c = h21(i+vec2(0,1)), d = h21(i+vec2(1,1));',
          '  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);',
          '}',
          'float fbm(vec2 p){ float s=0.0, a=0.55; for(int i=0;i<4;i++){ s+=a*vn(p); p=p*2.04+vec2(13.1,7.3); a*=0.5; } return s; }',
          'float fbm3(vec2 p){ float s=0.0, a=0.55; for(int i=0;i<3;i++){ s+=a*vn(p); p=p*2.07+vec2(7.7,3.1); a*=0.5; } return s; }',
          /* 一层星点：每个网格最多一颗，返回带色温的亮度（蓝白 → 暖白） */
          'vec3 stars(vec2 p, float scale, float density, float rad, float t){',
          '  vec2 sp = p*scale;',
          '  vec2 id = floor(sp);',
          '  vec2 f = fract(sp) - 0.5;',
          '  float s = h21(id);',
          '  float on = step(1.0 - density, s);',
          '  vec2 off = (h22(id+3.7) - 0.5) * 0.6;',
          '  float d = length(f - off);',
          '  float dotv = smoothstep(rad, 0.0, d) * on;',
          '  float tw = 0.55 + 0.45*sin(t*(0.6 + 2.4*h21(id+7.1)) + s*61.0);',
          '  float temp = h21(id+11.3);',
          '  vec3 tint = mix(vec3(0.62,0.78,1.0), vec3(1.0,0.86,0.70), smoothstep(0.72,0.95,temp));',
          '  return tint * dotv * tw;',
          '}',
          'void main(){',
          '  vec2 uv = gl_FragCoord.xy / uRes;',
          '  vec2 p = (gl_FragCoord.xy - 0.5*uRes) / uRes.y;',
          '  float r = length(p);',
          /* 深空底色：上深下略暖的冷蓝，留出足够暗部让星云浮出来 */
          '  vec3 col = mix(vec3(0.0026,0.0058,0.0130), vec3(0.0004,0.0011,0.0030), smoothstep(0.0,1.0,uv.y));',
          '  col += vec3(0.006,0.018,0.032) * smoothstep(1.20,0.02,r) * (0.50+uEnergy*0.45);',
          /* 银河几何：一条略弯的斜带，分"薄核 + 宽晕"两层 */
          '  float ang = -0.34;',
          '  vec2 bp = vec2(p.x*cos(ang) - p.y*sin(ang), p.x*sin(ang) + p.y*cos(ang));',
          '  float y = bp.y - (0.085 + 0.040*sin(bp.x*1.55 + 0.6) + 0.018*sin(bp.x*3.7 + 2.1));',
          '  float extent = smoothstep(-1.05,-0.25,bp.x) * (1.0 - smoothstep(0.45,1.05,bp.x));',
          '  float core = exp(-y*y*52.0);',
          '  float halo = exp(-y*y*8.5);',
          '  float band = (core*0.72 + halo*0.34) * extent;',
          /* 漂移 + 域扭曲：让星云像有体积的云，而不是均匀的噪声 */
          '  vec2 drift = vec2(uTime*0.005, -uTime*0.0035);',
          '  vec2 q = p*2.15 + drift;',
          '  float warp = fbm(q*0.62 + 3.7);',
          '  float n1 = fbm(q + warp*1.10);',
          '  float n2 = fbm(q*2.3 - drift*1.8 + vec2(4.2,1.9));',
          '  float clouds = smoothstep(0.30, 0.86, n1);',
          '  float fine = fbm3(bp*8.5 + drift*2.2 + warp*0.6);',
          /* 色带：青蓝 → 紫 → 少量暖铜，贴近真实深空照片的冷主调配暖核 */
          '  vec3 cool = vec3(0.085,0.235,0.44);',
          '  vec3 violet = vec3(0.34,0.165,0.56);',
          '  vec3 warm = vec3(0.66,0.44,0.24);',
          '  vec3 gcol = mix(cool, violet, smoothstep(0.32,0.80,n2));',
          '  gcol = mix(gcol, warm, smoothstep(0.62,0.98,n1)*0.24);',
          /* 发光：宽晕只给一点底光，亮的部分由云絮调制，再叠一层细颗粒 */
          '  float em = band * (0.07 + 0.52*clouds*clouds) * (0.45 + 0.65*fine);',
          '  col += gcol * em * 0.40;',
          /* 尘埃带：脊状噪声切出丝状暗纹 —— 真实银河最标志性的细节 */
          '  float ridge = 1.0 - abs(fbm3(bp*5.6 + drift*2.6 + vec2(1.7,8.2))*2.0 - 1.0);',
          '  float lanes = smoothstep(0.58, 0.93, ridge) * smoothstep(0.15,0.75,halo) * extent;',
          '  col *= 1.0 - lanes * 0.66;',
          /* 银心核球：暖色、集中、量小 */
          '  float bulge = exp(-pow((bp.x + 0.22)*2.8, 2.0)) * exp(-y*y*90.0);',
          '  col += warm * bulge * 0.085;',
          /* 星点四层：极细星尘（只在银河带里） / 细尘 / 中星 / 亮星 */
          '  vec3 st = stars(p + vec2(0.017,0.011), 900.0, 0.022, 0.50, uTime) * (0.02 + band*0.30);',
          '  st += stars(p + vec2(0.013,0.007), 640.0, 0.0060, 0.55, uTime) * 0.20;',
          '  st += stars(p, 240.0, 0.0062, 0.42, uTime) * 0.42;',
          '  st += stars(p, 46.0, 0.0095, 0.16, uTime) * (0.50 + band*0.65);',
          '  col += st * vec3(0.72,0.84,1.0) * smoothstep(1.45,0.10,r) * 0.75;',
          '  col += vec3(0.012,0.045,0.075) * exp(-r*r*3.4) * (0.25 + uFocus*0.6);',
          '  col += (h21(gl_FragCoord.xy + uTime) - 0.5) * 0.007;',
          '  outColor = vec4(max(col,0.0), 1.0);',
          '}'
        ].join('\n');
      
        /* ---- 纤维：颜色与亮度全部在 vertex shader 里算 ---- */
        var VS_FIBER = [
          '#version 300 es',
          'in vec3 aPos;',
          'in vec2 aMeta;',   // x = 沿边参数 t, y = seed
          'in vec4 aInfo;',   // x = layer, y = kindMul, z = midX, w = weight
          'in vec2 aNodes;',  // x = nodeA, y = nodeB
          'in float aRadial;', // 该顶点到轴心的半径
          'uniform mat4 uVP;',
          'uniform vec3 uEye;',
          'uniform float uTime; uniform float uScanX; uniform float uScanGain; uniform float uGain;',
          'uniform float uGlow[16];',
          'uniform highp sampler2D uActs; uniform int uActW;',
          'out vec4 vCol;',
          'float fetchAct(float idx){',
          '  int i = int(idx);',
          '  return texelFetch(uActs, ivec2(i % uActW, i / uActW), 0).r;',
          '}',
          'vec3 hue2rgb(float h){',
          '  vec3 k = fract(h + vec3(0.0, 0.6666667, 0.3333333));',
          '  return clamp(abs(k*6.0 - 3.0) - 1.0, 0.0, 1.0);',
          '}',
          'void main(){',
          '  float layer = aInfo.x;',
          '  float g = uGlow[int(layer)];',
          '  float aA = fetchAct(aNodes.x);',
          '  float aB = fetchAct(aNodes.y);',
          '  float actMax = max(aA, aB);',
          '  float t = aMeta.x;',
          '  float seed = aMeta.y;',
          '  float travel = pow(0.5 + 0.5 * sin(t * 5.2 - uTime * 3.1 + seed * 6.2831), 6.0);',
          '  float flow = pow(0.5 + 0.5 * sin(uTime * 1.35 + seed * 6.2831 + layer * 0.9), 4.0);',
          '  float scan = uScanGain * exp(-pow((aInfo.z - uScanX) * 1.25, 2.0));',
          '  float tip = smoothstep(0.0, 0.18, t) * (1.0 - smoothstep(0.82, 1.0, t));',
          '  float base = aInfo.w * aInfo.y;',
          '  float axial = 1.0 / (1.0 + aRadial * aRadial * 0.55);',
          '  // 只有一部分纤维通电：缓慢漂移的窗口，避免整片变成均匀渔网',
          '  float wind = smoothstep(0.15, 0.95, 0.5 + 0.5 * sin(seed * 41.7 + uTime * 0.55 + layer * 1.7));',
          '  base *= (0.42 + 0.92 * wind) * (0.40 + 1.40 * axial);',
          '  float a = base * (0.020',
          '    + 0.022 * g',
          '    + 0.22 * actMax * actMax * (0.45 + 0.9 * actMax)',
          '    + 0.055 * flow * (0.20 + g)',
          '    + 0.120 * travel * (0.20 + g + actMax)',
          '    + scan * 3.2);',
          '  a *= (0.55 + 0.75 * tip) * (0.35 + 0.65 * mix(aA, aB, t)) * uGain;',
          '  a = max(a, base * 0.042);', // 底线：即使整层都暗着，骨架也要看得见
          '  vec3 col = mix(vec3(0.55, 0.88, 1.0), hue2rgb(0.49 + 0.32 * layer / 10.0), 0.55);',
          '  col = mix(col, vec3(1.0), clamp(actMax - 0.65, 0.0, 1.0) * 0.55 + travel * 0.25);',
          '  float fog = 1.0 / (1.0 + 0.004 * pow(distance(aPos, uEye), 2.0));',
          '  float g2 = max(fog, 0.18);',
          '  vCol = vec4(col * a * g2, clamp(a * g2, 0.0, 1.0));',
          '  gl_Position = uVP * vec4(aPos, 1.0);',
          '}'
        ].join('\n');
      
        var FS_FIBER = [
          '#version 300 es',
          'precision highp float;',
          'in vec4 vCol; out vec4 outColor;',
          'void main(){ outColor = vCol; }'
        ].join('\n');
      
        /* ---- 神经元 ---- */
        var VS_NODE = [
          '#version 300 es',
          'in vec2 aCorner;',
          'in vec3 iPos; in vec3 iCol; in vec2 iMeta; in float iPhase;',
          'uniform mat4 uVP; uniform float uTanHalf; uniform float uTime; uniform vec3 uEye; uniform float uGain;',
          'uniform highp sampler2D uActs; uniform int uActW;',
          'out vec2 vUV; out vec3 vCol; out float vAct; out float vFog;',
          'void main(){',
          '  int idx = gl_InstanceID;',
          '  float act = clamp(texelFetch(uActs, ivec2(idx % uActW, idx / uActW), 0).r, 0.0, 1.0);',
          '  vec4 c = uVP * vec4(iPos, 1.0);',
          '  float w = c.w;',
          '  float grow = 1.0 + 0.55 * act;',
          '  float breathe = 1.0 + 0.18 * sin(uTime * 1.7 + iPhase) * (0.4 + act);',
          '  float off = min(iMeta.x * grow * breathe / (uTanHalf * max(w, 3.0)), 0.045);',
          '  c.xy += aCorner * off;',
          '  if (w < 0.6) c = vec4(3.0, 3.0, 3.0, 1.0);',
          '  gl_Position = c;',
          '  float d = distance(iPos, uEye);',
          '  vFog = 1.0 / (1.0 + 0.0035 * d * d);',
          '  vUV = aCorner; vCol = iCol; vAct = act;',
          '}'
        ].join('\n');
      
        var FS_NODE = [
          '#version 300 es',
          'precision highp float;',
          'in vec2 vUV; in vec3 vCol; in float vAct; in float vFog;',
          'uniform float uGain;',
          'out vec4 outColor;',
          'void main(){',
          '  float d = length(vUV);',
          '  if (d > 1.0) discard;',
          '  float core = exp(-d*d*18.0);',
          '  float halo = exp(-d*3.0) * 0.22;',
          '  float a = (core * 1.9 + halo * 1.4 + vAct * 1.2 * exp(-d*d*2.6)) * vFog * uGain;',
          '  vec3 col = vCol * (0.78 + vAct * 1.8);',
          '  col = mix(col, vec3(1.0, 0.99, 1.0), clamp(vAct - 0.7, 0.0, 1.0) * 0.6);',
          '  outColor = vec4(col * a, clamp(a, 0.0, 1.0));',
          '}'
        ].join('\n');
      
        /* ---- 体积核心：沿轴的柔光柱，让泛光有"体量" ---- */
        var VS_CORE = [
          '#version 300 es',
          'in vec2 aCorner;',
          'in vec3 iPos; in vec3 iCol; in vec2 iMeta;', // iMeta: x=半径, y=亮度
          'uniform mat4 uVP; uniform float uTanHalf;',
          'out vec2 vUV; out vec3 vCol; out float vA;',
          'void main(){',
          '  vec4 c = uVP * vec4(iPos, 1.0);',
          '  float w = max(c.w, 0.1);',
          '  float sz = iMeta.x / (uTanHalf * max(w, 1.0));',
          '  c.xy += aCorner * sz;',
          '  gl_Position = c;',
          '  vUV = aCorner; vCol = iCol; vA = iMeta.y;',
          '}'
        ].join('\n');
      
        var FS_CORE = [
          '#version 300 es',
          'precision highp float;',
          'in vec2 vUV; in vec3 vCol; in float vA;',
          'uniform float uTime; uniform float uGain;',
          'out vec4 outColor;',
          'void main(){',
          '  float d = length(vUV);',
          '  if (d > 1.0) discard;',
          '  float core = exp(-d*d*3.4);',
          '  float halo = exp(-d*2.0) * 0.35;',
          // 极淡的流动纹理，避免"塑料圆盘"感
          '  float n = sin(vUV.x * 9.0 + uTime * 2.3) * sin(vUV.y * 7.0 - uTime * 1.7);',
          '  float a = (core + halo) * vA * (0.78 + 0.22 * n) * uGain;',
          '  outColor = vec4(vCol * a, clamp(a, 0.0, 1.0));',
          '}'
        ].join('\n');
      
        /* ---- 脉冲 ---- */
        var VS_PULSE = [
          '#version 300 es',
          'in vec2 aCorner;',
          'in vec3 iA; in vec3 iB; in vec3 iCol; in vec3 iMeta;',
          'uniform mat4 uVP; uniform float uTanHalf; uniform float uGain;',
          'out vec2 vUV; out vec3 vCol; out float vE;',
          'void main(){',
          '  vec4 ca = uVP * vec4(iA, 1.0);',
          '  vec4 cb = uVP * vec4(iB, 1.0);',
          '  vec4 c = mix(ca, cb, clamp(iMeta.x, 0.0, 1.0));',
          '  float w = c.w;',
          '  vec2 pa = ca.xy / max(ca.w, 0.5), pb = cb.xy / max(cb.w, 0.5);',
          '  vec2 dir = pb - pa;',
          '  dir = length(dir) > 1e-5 ? normalize(dir) : vec2(1.0, 0.0);',
          '  vec2 perp = vec2(-dir.y, dir.x);',
          '  // 尺寸有硬上限：任何情况下都不会变成铺满画面的巨幅四边形',
          '  float sz = min(iMeta.y / (uTanHalf * max(w, 4.0)), 0.085);',
          '  c.xy += (dir * (aCorner.x * 2.8) + perp * (aCorner.y * 0.95)) * sz;',
          '  if (w < 0.8) c = vec4(3.0, 3.0, 3.0, 1.0);',
          '  gl_Position = c;',
          '  vUV = aCorner; vCol = iCol; vE = iMeta.z;',
          '}'
        ].join('\n');
      
        var FS_PULSE = [
          '#version 300 es',
          'precision highp float;',
          'in vec2 vUV; in vec3 vCol; in float vE;',
          'uniform float uGain;',
          'out vec4 outColor;',
          'void main(){',
          '  float x = vUV.x, y = vUV.y;',
          '  float lat = exp(-y*y*5.0);',
          '  float along = smoothstep(-1.0, 0.30, x) * (1.0 - smoothstep(0.40, 1.0, x));',
          '  float core = exp(-(pow((x-0.10)/0.60, 2.0) + y*y*3.6) * 2.2);',
          '  float a = (core*2.3 + lat*along*0.60) * (0.38 + vE*1.7) * uGain;',
          '  vec3 col = mix(vCol, vec3(1.0), clamp(vE-0.6,0.0,1.0)*0.5);',
          '  outColor = vec4(col*a, clamp(a, 0.0, 1.0));',
          '}'
        ].join('\n');
      
        /* ---- 尘埃 ---- */
        var VS_DUST = [
          '#version 300 es',
          'in vec2 aCorner;',
          'in vec3 iBase; in vec4 iSeed;',
          'uniform mat4 uVP; uniform float uTanHalf; uniform float uTime; uniform float uSpan;',
          'out vec2 vUV; out float vA;',
          'void main(){',
          '  vec3 p = iBase;',
          '  float drift = uTime * (0.20 + iSeed.w*0.8);',
          '  p.x = mod(p.x + uSpan*0.5 + drift*0.30, uSpan) - uSpan*0.5;',
          '  p.y += sin(uTime*(0.35+iSeed.x*0.5) + iSeed.y*6.28) * 0.18;',
          '  p.z += cos(uTime*(0.30+iSeed.y*0.4) + iSeed.z*6.28) * 0.18;',
          '  vec4 c = uVP * vec4(p, 1.0);',
          '  float w = c.w;',
          '  float sz = min((0.005 + iSeed.w*0.010) / (uTanHalf * max(w, 4.0)), 0.004);',
          '  c.xy += aCorner * sz;',
          '  if (w < 0.8) c = vec4(3.0, 3.0, 3.0, 1.0);',
          '  gl_Position = c;',
          '  vUV = aCorner;',
          '  vA = (0.55 + 0.45*sin(uTime*2.2 + iSeed.x*11.0)) / (1.0 + 0.030*w*w);',
          '}'
        ].join('\n');
      
        var FS_DUST = [
          '#version 300 es',
          'precision highp float;',
          'in vec2 vUV; in float vA;',
          'out vec4 outColor;',
          'void main(){',
          '  float d = length(vUV);',
          '  if (d > 1.0) discard;',
          '  float a = exp(-d*d*4.5) * vA * 0.13;',
          '  outColor = vec4(vec3(0.42,0.78,1.0)*a, clamp(a, 0.0, 1.0));',
          '}'
        ].join('\n');
      
        /* ---- 通用静态线（层环 / 轴心光带） ---- */
        var VS_LINE = [
          '#version 300 es',
          'in vec3 aPos; in vec4 aCol;',
          'uniform mat4 uVP; uniform vec3 uEye; uniform vec2 uFog; uniform float uGain;',
          'out vec4 vCol;',
          'void main(){',
          '  float d = distance(aPos, uEye);',
          '  float al = aCol.a * max(1.0 / (1.0 + uFog.x * d * d), uFog.y) * uGain;',
          '  vCol = vec4(aCol.rgb * al, clamp(al, 0.0, 1.0));',
          '  gl_Position = uVP * vec4(aPos, 1.0);',
          '}'
        ].join('\n');
      
        var FS_LINE = [
          '#version 300 es',
          'precision highp float;',
          'in vec4 vCol; out vec4 outColor;',
          'void main(){ outColor = vCol; }'
        ].join('\n');
      
        /* ======================= helpers ======================= */
        function compile(gl, type, src, name) {
          var s = gl.createShader(type);
          gl.shaderSource(s, src);
          gl.compileShader(s);
          if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
            var log = gl.getShaderInfoLog(s) || '';
            var lines = src.split('\n').map(function (l, i) { return (i + 1) + '| ' + l; }).join('\n');
            console.error('[abyss] shader compile failed: ' + name + '\n' + log + '\n' + lines);
            throw new Error('shader ' + name + ': ' + log);
          }
          return s;
        }
        function program(gl, vs, fs, name, attribs) {
          var p = gl.createProgram();
          gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs, name + '.vs'));
          gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs, name + '.fs'));
          if (attribs) attribs.forEach(function (a, i) { gl.bindAttribLocation(p, i, a); });
          gl.linkProgram(p);
          if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link ' + name + ': ' + gl.getProgramInfoLog(p));
          var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
          for (var i = 0; i < n; i++) {
            var info = gl.getActiveUniform(p, i);
            u[info.name] = gl.getUniformLocation(p, info.name);
          }
          return { p: p, u: u };
        }
      
        /* ======================= engine ======================= */
        function create(canvas, topo, opt) {
          opt = opt || {};
          // transparent: 用作页面背景层时，画布保持透明（不画星云底、不接后处理），
          // 由调用方用第二张模糊画布叠加出泛光，这样不会盖住宿主页面。
          var transparent = !!(opt && opt.transparent);
          var gl = canvas.getContext('webgl2', {
            alpha: transparent, antialias: false, depth: true, stencil: false,
            premultipliedAlpha: transparent, powerPreference: 'high-performance',
            preserveDrawingBuffer: true
          });
          if (!gl) throw new Error('WebGL2 unavailable');
      
          var E = {
            gl: gl, canvas: canvas, topo: topo,
            cssW: 1, cssH: 1, dpr: 1, tanHalf: Math.tan(0.5 * 45 * U.deg),
            cam: { yaw: 1.34, pitch: 0.31, dist: 19.0, target: [0, 0, 0], drift: true, yawV: 0, pitchV: 0, panX: 0.16 },
            time: 0
          };
      
          // 调试开关：?nofiber / ?nopulse / ?nodust / ?nonode / ?noring
          var flags = (typeof location !== 'undefined' && location.search) ? location.search : '';
          E.off = {
            fiber: /nofiber/.test(flags), pulse: /nopulse/.test(flags),
            dust: /nodust/.test(flags), node: /nonode/.test(flags), ring: /noring/.test(flags),
            wave: /nowave/.test(flags), core: /nocore/.test(flags)
          };
      
          E.pBg = program(gl, VS_QUAD2, FS_BG, 'bg', ['aPos']);
          E.pFiber = program(gl, VS_FIBER, FS_FIBER, 'fiber', ['aPos', 'aMeta', 'aInfo', 'aNodes', 'aRadial']);
          E.pNode = program(gl, VS_NODE, FS_NODE, 'node', ['aCorner', 'iPos', 'iCol', 'iMeta', 'iPhase']);
          E.pPulse = program(gl, VS_PULSE, FS_PULSE, 'pulse', ['aCorner', 'iA', 'iB', 'iCol', 'iMeta']);
          E.pDust = program(gl, VS_DUST, FS_DUST, 'dust', ['aCorner', 'iBase', 'iSeed']);
          E.pCore = program(gl, VS_CORE, FS_CORE, 'core', ['aCorner', 'iPos', 'iCol', 'iMeta']);
          E.pLine = program(gl, VS_LINE, FS_LINE, 'line', ['aPos', 'aCol']);
      
          /* 全屏三角 */
          E.vaoBg = gl.createVertexArray();
          gl.bindVertexArray(E.vaoBg);
          var vboQuad = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, vboQuad);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
          gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      
          /* billboard 角点 */
          var vboCorner = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, vboCorner);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
          function bindCorner() {
            gl.bindBuffer(gl.ARRAY_BUFFER, vboCorner);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
          }
          function mkAttr(loc, size, arr) {
            var b = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, b);
            gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
            return b;
          }
      
          /* ---------------- 激活纹理 ---------------- */
          var nN = topo.nNodes;
          var actH = Math.ceil(nN / ACT_W);
          E.actTex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, E.actTex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, ACT_W, actH, 0, gl.RED, gl.FLOAT, new Float32Array(ACT_W * actH));
      
          /* ---------------- 曲线纤维 ---------------- */
          var nE = topo.nEdges;
          var vPerEdge = SEG * 2;
          var fVert = nE * vPerEdge;
          var fPos = new Float32Array(fVert * 3);
          var fMeta = new Float32Array(fVert * 2);
          var fInfo = new Float32Array(fVert * 4);
          var fNodes = new Float32Array(fVert * 2);
          var fRadial = new Float32Array(fVert);
          var rndF = U.mulberry32(9173);
      
          for (var e = 0; e < nE; e++) {
            var aI = topo.edges.a[e], bI = topo.edges.b[e];
            var ax = topo.pos[aI * 3], ay = topo.pos[aI * 3 + 1], az = topo.pos[aI * 3 + 2];
            var bx = topo.pos[bI * 3], by = topo.pos[bI * 3 + 1], bz = topo.pos[bI * 3 + 2];
            var mx = (ax + bx) * 0.5, my = (ay + by) * 0.5, mz = (az + bz) * 0.5;
            var dx = bx - ax, dy = by - ay, dz = bz - az;
            var lenE = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-4;
            // 控制点：中点沿一个伪随机的垂直方向推出，形成神经纤维的弧度
            var rx = aI * 0.7 + e * 0.31;
            var px = Math.sin(rx * 12.9898) * 43758.5453; px = px - Math.floor(px);
            var py = Math.sin(rx * 78.233) * 12345.6789; py = py - Math.floor(py);
            var nrmx = dy * py - dz * px, nrmy = dz * px - dx * py, nrmz = dx * py - dy * px;
            var nlen = Math.sqrt(nrmx * nrmx + nrmy * nrmy + nrmz * nrmz) || 1e-4;
            var bow = (rndF() - 0.5) * 0.50 * lenE;
            var cx = mx + nrmx / nlen * bow, cy = my + nrmy / nlen * bow, cz = mz + nrmz / nlen * bow;
            var kind = topo.edges.kind[e];
            var kMul = kind === 1 ? 1.0 : kind === 3 ? 1.7 : kind === 4 ? 0.30 : 0.62;
            var layer = topo.layerOf[aI];
            var seed = rndF();
            var baseI = e * vPerEdge;
      
            for (var s = 0; s < SEG; s++) {
              for (var j = 0; j < 2; j++) {
                var tt = (s + j) / SEG;
                var it = 1 - tt;
                var vi = baseI + s * 2 + j;
                fPos[vi * 3] = it * it * ax + 2 * it * tt * cx + tt * tt * bx;
                fPos[vi * 3 + 1] = it * it * ay + 2 * it * tt * cy + tt * tt * by;
                fPos[vi * 3 + 2] = it * it * az + 2 * it * tt * cz + tt * tt * bz;
                fMeta[vi * 2] = tt;
                fMeta[vi * 2 + 1] = seed;
                fInfo[vi * 4] = layer;
                fInfo[vi * 4 + 1] = kMul;
                fInfo[vi * 4 + 2] = mx;
                fInfo[vi * 4 + 3] = topo.edges.w[e];
                fNodes[vi * 2] = aI;
                fNodes[vi * 2 + 1] = bI;
                var yy = fPos[vi * 3 + 1], zz = fPos[vi * 3 + 2];
                fRadial[vi] = Math.sqrt(yy * yy + zz * zz);
              }
            }
          }
      
          E.vaoFiber = gl.createVertexArray();
          gl.bindVertexArray(E.vaoFiber);
          mkAttr(0, 3, fPos);
          mkAttr(1, 2, fMeta);
          mkAttr(2, 4, fInfo);
          mkAttr(3, 2, fNodes);
          mkAttr(4, 1, fRadial);
      
          /* ---------------- 神经元 ---------------- */
          var nodeInst = new Float32Array(nN * 9);
          var nodePhase = NL.Topology.nodePhase(topo);
          var rgb = [0, 0, 0];
          for (var n = 0; n < nN; n++) {
            U.hueToRgb(topo.hue[n], rgb);
            var oo = n * 9;
            nodeInst[oo] = topo.pos[n * 3];
            nodeInst[oo + 1] = topo.pos[n * 3 + 1];
            nodeInst[oo + 2] = topo.pos[n * 3 + 2];
            nodeInst[oo + 3] = 0.62 + rgb[0] * 0.38;
            nodeInst[oo + 4] = 0.86 + rgb[1] * 0.14;
            nodeInst[oo + 5] = 1.00;
            nodeInst[oo + 6] = topo.radius[n] * 3.2;
            nodeInst[oo + 7] = 0;
            nodeInst[oo + 8] = nodePhase[n];
          }
          E.vaoNode = gl.createVertexArray();
          gl.bindVertexArray(E.vaoNode);
          bindCorner();
          var vboNode = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, vboNode);
          gl.bufferData(gl.ARRAY_BUFFER, nodeInst, gl.DYNAMIC_DRAW);
          var stride = 9 * 4;
          gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 0); gl.vertexAttribDivisor(1, 1);
          gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 12); gl.vertexAttribDivisor(2, 1);
          gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, stride, 24); gl.vertexAttribDivisor(3, 1);
          gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 1, gl.FLOAT, false, stride, 32); gl.vertexAttribDivisor(4, 1);
      
          /* ---------------- 脉冲 ---------------- */
          var pulseInst = new Float32Array(MAX_PULSE * 12);
          E.vaoPulse = gl.createVertexArray();
          gl.bindVertexArray(E.vaoPulse);
          bindCorner();
          var vboPulse = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, vboPulse);
          gl.bufferData(gl.ARRAY_BUFFER, pulseInst, gl.DYNAMIC_DRAW);
          var ps = 12 * 4;
          gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, ps, 0); gl.vertexAttribDivisor(1, 1);
          gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, ps, 12); gl.vertexAttribDivisor(2, 1);
          gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, ps, 24); gl.vertexAttribDivisor(3, 1);
          gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 3, gl.FLOAT, false, ps, 36); gl.vertexAttribDivisor(4, 1);
      
          /* ---------------- 体积核心 ---------------- */
          var CORE_N = 46;
          var coreInst = new Float32Array(CORE_N * 8); // pos3 col3 rad bright
          E.vaoCore = gl.createVertexArray();
          gl.bindVertexArray(E.vaoCore);
          bindCorner();
          var vboCore = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, vboCore);
          gl.bufferData(gl.ARRAY_BUFFER, coreInst, gl.DYNAMIC_DRAW);
          var cStride = 8 * 4;
          gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, cStride, 0); gl.vertexAttribDivisor(1, 1);
          gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, cStride, 12); gl.vertexAttribDivisor(2, 1);
          gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, cStride, 24); gl.vertexAttribDivisor(3, 1);
      
          /* ---------------- 尘埃 ---------------- */
          var dustBase = new Float32Array(DUST * 3);
          var dustSeed = new Float32Array(DUST * 4);
          var rnd = U.mulberry32(7331);
          for (var d = 0; d < DUST; d++) {
            var ang = rnd() * U.TAU;
            var rad = 0.3 + Math.pow(rnd(), 0.6) * 3.1;
            dustBase[d * 3] = (rnd() - 0.5) * topo.span * 1.2;
            dustBase[d * 3 + 1] = Math.cos(ang) * rad;
            dustBase[d * 3 + 2] = Math.sin(ang) * rad;
            dustSeed[d * 4] = rnd(); dustSeed[d * 4 + 1] = rnd();
            dustSeed[d * 4 + 2] = rnd(); dustSeed[d * 4 + 3] = rnd();
          }
          E.vaoDust = gl.createVertexArray();
          gl.bindVertexArray(E.vaoDust);
          bindCorner();
          mkAttr(1, 3, dustBase); gl.vertexAttribDivisor(1, 1);
          mkAttr(2, 4, dustSeed); gl.vertexAttribDivisor(2, 1);
      
          /* ---------------- 冲击波环 ---------------- */
          var WSEG = 96, WMAX = 28;
          var wPos = new Float32Array(WMAX * WSEG * 3);
          var wCol = new Float32Array(WMAX * WSEG * 4);
          E.vaoWave = gl.createVertexArray();
          gl.bindVertexArray(E.vaoWave);
          var vboWavePos = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, vboWavePos);
          gl.bufferData(gl.ARRAY_BUFFER, wPos, gl.DYNAMIC_DRAW);
          gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
          var vboWaveCol = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, vboWaveCol);
          gl.bufferData(gl.ARRAY_BUFFER, wCol, gl.DYNAMIC_DRAW);
          gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
      
          /* ---------------- 层环 ---------------- */
          var RSEG = 140;
          var nRingVerts = topo.nLayers * RSEG;
          var ringPos = new Float32Array(nRingVerts * 3);
          var ringCol = new Float32Array(nRingVerts * 4);
          E.vaoRing = gl.createVertexArray();
          gl.bindVertexArray(E.vaoRing);
          var vboRingPos = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, vboRingPos);
          gl.bufferData(gl.ARRAY_BUFFER, ringPos, gl.DYNAMIC_DRAW);
          gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
          var vboRingCol = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, vboRingCol);
          gl.bufferData(gl.ARRAY_BUFFER, ringCol, gl.DYNAMIC_DRAW);
          gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
      
          /* ---------------- 层环刻度（仪器感）：每层 24 根径向短刻线，每 4 根加长 ---------------- */
          var TICKS = 24;
          var tickPos = new Float32Array(topo.nLayers * TICKS * 2 * 3);
          var tickCol = new Float32Array(topo.nLayers * TICKS * 2 * 4);
          (function () {
            var ti = 0, rgbT = [0, 0, 0];
            for (var l = 0; l < topo.nLayers; l++) {
              var Lt = topo.layers[l];
              U.hueToRgb(0.50 + 0.32 * (l / Math.max(1, topo.nLayers - 1)), rgbT);
              for (var k = 0; k < TICKS; k++) {
                var a = (k / TICKS) * U.TAU;
                var major = (k % 4) === 0;
                var r0 = Lt.radius * 1.022;
                var r1 = Lt.radius * (major ? 1.095 : 1.058);
                for (var e = 0; e < 2; e++) {
                  tickPos[ti * 3] = Lt.x;
                  tickPos[ti * 3 + 1] = Math.cos(a) * (e ? r1 : r0);
                  tickPos[ti * 3 + 2] = Math.sin(a) * (e ? r1 : r0);
                  tickCol[ti * 4] = rgbT[0]; tickCol[ti * 4 + 1] = rgbT[1]; tickCol[ti * 4 + 2] = rgbT[2];
                  tickCol[ti * 4 + 3] = major ? 0.62 : 0.26;
                  ti++;
                }
              }
            }
          })();
          E.vaoTick = gl.createVertexArray();
          gl.bindVertexArray(E.vaoTick);
          var vboTickPos = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, vboTickPos);
          gl.bufferData(gl.ARRAY_BUFFER, tickPos, gl.STATIC_DRAW);
          gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
          var vboTickCol = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, vboTickCol);
          gl.bufferData(gl.ARRAY_BUFFER, tickCol, gl.STATIC_DRAW);
          gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
      
          /* ---------------- 轴心光带 ---------------- */
          var spineN = 80;
          var spinePos = new Float32Array(spineN * 2 * 3);
          var spineCol = new Float32Array(spineN * 2 * 4);
          E.vaoSpine = gl.createVertexArray();
          gl.bindVertexArray(E.vaoSpine);
          var vboSpinePos = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, vboSpinePos);
          gl.bufferData(gl.ARRAY_BUFFER, spinePos, gl.DYNAMIC_DRAW);
          gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
          var vboSpineCol = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, vboSpineCol);
          gl.bufferData(gl.ARRAY_BUFFER, spineCol, gl.DYNAMIC_DRAW);
          gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
      
          gl.bindVertexArray(null);
      
          /* ---------------- post fx ---------------- */
          E.fx = null;
          if (NL.fx && NL.fx.create) {
            try { E.fx = NL.fx.create(gl, { w: 8, h: 8 }); }
            catch (err) { console.warn('[abyss] fx init failed', err); E.fx = null; }
          }
          E.transparent = transparent;
          E.gain = (opt && opt.gain) || (transparent ? 2.6 : 1.0);
          E.postEnabled = !!E.fx && !transparent;
      
          E.proj = U.mat4.create();
          E.view = U.mat4.create();
          E.vp = U.mat4.create();
          E.eye = [0, 0, 18];
          E.actUpload = new Float32Array(ACT_W * actH);
          E.glowArr = new Float32Array(16);
      
          // 后处理参数可在 URL 上覆盖（调色/调泛光时不用改代码）：?bloom=1.2&thr=0.5&exp=1.05&ab=0.0006&grain=0.05&vig=0.5&scan=0.02
          function qnum(key, dflt) {
            var m = flags.match(new RegExp('[?&]' + key + '=(-?\\d+(?:\\.\\d+)?)'));
            return m ? parseFloat(m[1]) : dflt;
          }
          E.post = {
            bloom: qnum('bloom', 0.56), threshold: qnum('thr', 0.95), exposure: qnum('exp', 0.44),
            aberration: qnum('ab', 0.0004), grain: qnum('grain', 0.032),
            vignette: qnum('vig', 0.45), scanline: qnum('scan', 0.015),
            streak: qnum('streak', 0.18),          // 变形镜头光条的基础强度
            abBoost: qnum('abBoost', 2.4),         // 每单位 flash 额外加的色散量
            streakBoost: qnum('streakBoost', 1.9), // 每 unit flash 额外加的光条
            warp: qnum('warp', 0.0),               // 引力透镜（已关）
            warpBoost: qnum('warpBoost', 0.0),     // 每单位 flash 额外加的透镜扭曲
            mood: [1, 1, 1]                        // 语义化染色（由宿主按事件类型写入）
          };
      
          E.resize = function (cssW, cssH, dpr) {
            dpr = Math.min(dpr || 1, 2);
            E.cssW = cssW; E.cssH = cssH; E.dpr = dpr;
            var w = Math.max(2, Math.round(cssW * dpr)), h = Math.max(2, Math.round(cssH * dpr));
            if (canvas.width !== w) canvas.width = w;
            if (canvas.height !== h) canvas.height = h;
            if (E.fx && E.fx.resize) {
              try { E.fx.resize(w, h); } catch (err) { console.warn('[abyss] fx resize failed', err); }
            }
          };
      
          E.orbit = function (dx, dy) {
            E.cam.yawV += dx * 0.0035;
            E.cam.pitchV += dy * 0.0028;
          };
          E.zoom = function (dz) {
            E.cam.dist = U.clamp(E.cam.dist * (1 + dz * 0.0011), 7, 46);
          };
          E.mouse = { x: 0, y: 0 };   // 归一化 [-1, 1]，由宿主（页面 / 插件）写入；视差用
          E.dolly = 1;
      
          function updateCamera(dt) {
            var c = E.cam;
            c.yaw += c.yawV; c.pitch += c.pitchV;
            c.yawV *= 0.90; c.pitchV *= 0.90;
            if (c.drift) {
              c.yaw += dt * 0.026;
              c.pitch = U.lerp(c.pitch, 0.15 + 0.10 * Math.sin(E.time * 0.14), 0.015);
            }
            c.pitch = U.clamp(c.pitch, -1.05, 1.05);
            // 视差：鼠标偏离中心时视线轻微偏转（±~5°），推镜时距离乘 dolly 系数
            var yawE = c.yaw + (E.mxs || 0) * 0.09;
            var pitchE = U.clamp(c.pitch + (E.mys || 0) * 0.05, -1.05, 1.05);
            var distE = c.dist * (E.dolly || 1);
            var cy = Math.cos(pitchE), sy = Math.sin(pitchE);
            E.eye[0] = c.target[0] + Math.cos(yawE) * cy * distE;
            E.eye[1] = c.target[1] + sy * distE;
            E.eye[2] = c.target[2] + Math.sin(yawE) * cy * distE;
            var aspect = E.cssW / Math.max(1, E.cssH);
            U.mat4.perspective(E.proj, 45 * U.deg, aspect, 0.1, 140);
            E.proj[8] = c.panX || 0; // 水平构图偏移：把主体推到画面黄金分割位
            U.mat4.lookAt(E.view, E.eye, c.target, [0, 1, 0]);
            U.mat4.multiply(E.vp, E.proj, E.view);
          }
      
          function useLine(fog) {
            gl.useProgram(E.pLine.p);
            gl.uniformMatrix4fv(E.pLine.u.uVP, false, E.vp);
            gl.uniform3f(E.pLine.u.uEye, E.eye[0], E.eye[1], E.eye[2]);
            gl.uniform2f(E.pLine.u.uFog, fog[0], fog[1]);
            gl.uniform1f(E.pLine.u.uGain, E.gain);
          }
      
          /* ======================= render ======================= */
          E.render = function (frame) {
            var t = frame.time, dt = frame.dt || 0.016;
            E.time = t;
            // 推镜（flash 到峰值时相机向前推进 ~8%，再平滑回位）＋ 鼠标视差缓动
            var fk = 1 - Math.exp(-dt * 5.0);
            E.dolly = (E.dolly || 1) + ((1 - 0.08 * (frame.flash || 0)) - (E.dolly || 1)) * fk;
            E.mxs = (E.mxs || 0) + ((E.mouse ? E.mouse.x : 0) - (E.mxs || 0)) * (1 - Math.exp(-dt * 3.2));
            E.mys = (E.mys || 0) + ((E.mouse ? E.mouse.y : 0) - (E.mys || 0)) * (1 - Math.exp(-dt * 3.2));
            updateCamera(dt);
            var W = canvas.width, H = canvas.height;
      
            if (E.postEnabled && E.fx.begin) {
              try { E.fx.begin(); } catch (err) { E.postEnabled = false; console.warn('[abyss] fx.begin failed', err); }
            }
            if (!E.postEnabled) {
              gl.viewport(0, 0, W, H);
              gl.bindFramebuffer(gl.FRAMEBUFFER, null);
              if (E.transparent) gl.clearColor(0, 0, 0, 0);
              else gl.clearColor(0.006, 0.010, 0.020, 1);
              gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            }
      
            /* 激活纹理（每帧一次 tiny 上传） */
            var au = E.actUpload, act = frame.act;
            for (var i = 0; i < nN; i++) au[i] = act[i] * (1 + 0.22 * Math.sin(t * 3.1 + i * 0.7));
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, E.actTex);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ACT_W, actH, gl.RED, gl.FLOAT, au);
      
            /* 背景 */
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.BLEND);
            if (!E.transparent) {
            gl.useProgram(E.pBg.p);
            gl.bindVertexArray(E.vaoBg);
            gl.uniform2f(E.pBg.u.uRes, W, H);
            gl.uniform1f(E.pBg.u.uTime, t);
            gl.uniform1f(E.pBg.u.uEnergy, frame.energy || 0);
            gl.uniform1f(E.pBg.u.uFocus, U.clamp((frame.energy || 0) * 0.8 + 0.15, 0, 1));
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            }
      
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE);
            gl.depthMask(false);
      
            /* 体积核心：沿轴的柔光柱 */
            if (!E.off.core) {
              var cg = frame.layerGlow;
              var x0c = topo.layers[0].x, x1c = topo.layers[topo.nLayers - 1].x;
              for (var ci = 0; ci < CORE_N; ci++) {
                var cu = ci / (CORE_N - 1);
                var cx = U.lerp(x0c - 0.8, x1c + 0.8, cu);
                var liF = cu * (topo.nLayers - 1);
                var li0 = Math.max(0, Math.min(topo.nLayers - 1, Math.floor(liF)));
                var li1 = Math.max(0, Math.min(topo.nLayers - 1, li0 + 1));
                var gMix = U.lerp(cg[li0], cg[li1], liF - li0);
                var taper = Math.sin(Math.PI * Math.pow(cu, 0.75));
                U.hueToRgb(0.50 + 0.34 * cu, rgb);
                var o4 = ci * 8;
                coreInst[o4] = cx;
                coreInst[o4 + 1] = Math.sin(cu * 13.0 + t * 1.1) * 0.035;
                coreInst[o4 + 2] = Math.cos(cu * 11.0 - t * 0.9) * 0.035;
                coreInst[o4 + 3] = rgb[0] * 0.55 + 0.25;
                coreInst[o4 + 4] = rgb[1] * 0.55 + 0.30;
                coreInst[o4 + 5] = rgb[2] * 0.55 + 0.35;
                coreInst[o4 + 6] = (0.95 + 0.55 * gMix) * (0.45 + 0.75 * taper);
                coreInst[o4 + 7] = (0.045 + 0.20 * gMix) * (0.35 + 0.85 * taper);
              }
              gl.bindVertexArray(E.vaoCore);
              gl.bindBuffer(gl.ARRAY_BUFFER, vboCore);
              gl.bufferSubData(gl.ARRAY_BUFFER, 0, coreInst);
              gl.useProgram(E.pCore.p);
              gl.uniformMatrix4fv(E.pCore.u.uVP, false, E.vp);
              gl.uniform1f(E.pCore.u.uTanHalf, E.tanHalf);
              gl.uniform1f(E.pCore.u.uTime, t);
              gl.uniform1f(E.pCore.u.uGain, E.gain);
              gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, CORE_N);
            }
      
            /* 尘埃 */
            if (!E.off.dust) {
              gl.bindVertexArray(E.vaoDust);
              gl.useProgram(E.pDust.p);
              gl.uniformMatrix4fv(E.pDust.u.uVP, false, E.vp);
              gl.uniform1f(E.pDust.u.uTanHalf, E.tanHalf);
              gl.uniform1f(E.pDust.u.uTime, t);
              gl.uniform1f(E.pDust.u.uSpan, topo.span * 1.2);
              gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, DUST);
            }
      
            /* 轴心光带 */
            (function () {
              var x0 = -topo.span / 2 - 1.6, x1 = topo.span / 2 + 2.0, heat = frame.energy || 0;
              for (var i2 = 0; i2 < spineN; i2++) {
                var u = i2 / (spineN - 1);
                var x = U.lerp(x0, x1, u);
                var wob = 0.026 * Math.sin(u * 19 + t * 2.1);
                spinePos[i2 * 6] = x; spinePos[i2 * 6 + 1] = wob; spinePos[i2 * 6 + 2] = 0;
                spinePos[i2 * 6 + 3] = x; spinePos[i2 * 6 + 4] = 0.008; spinePos[i2 * 6 + 5] = 0;
                var fade = Math.sin(Math.PI * Math.pow(u, 0.85));
                var al = fade * (0.030 + heat * 0.10) * (0.55 + 0.45 * Math.sin(u * 10 - t * 2.6));
                spineCol[i2 * 8] = 0.30; spineCol[i2 * 8 + 1] = 0.85; spineCol[i2 * 8 + 2] = 1.0; spineCol[i2 * 8 + 3] = al;
                spineCol[i2 * 8 + 4] = 0.30; spineCol[i2 * 8 + 5] = 0.85; spineCol[i2 * 8 + 6] = 1.0; spineCol[i2 * 8 + 7] = al;
              }
              gl.bindVertexArray(E.vaoSpine);
              gl.bindBuffer(gl.ARRAY_BUFFER, vboSpinePos); gl.bufferSubData(gl.ARRAY_BUFFER, 0, spinePos);
              gl.bindBuffer(gl.ARRAY_BUFFER, vboSpineCol); gl.bufferSubData(gl.ARRAY_BUFFER, 0, spineCol);
              useLine([0.004, 0.25]);
              gl.drawArrays(gl.LINES, 0, spineN * 2);
            })();
      
            /* 神经纤维 */
            if (!E.off.fiber) {
              var glow = frame.layerGlow;
              gl.bindVertexArray(E.vaoFiber);
              gl.useProgram(E.pFiber.p);
              gl.uniformMatrix4fv(E.pFiber.u.uVP, false, E.vp);
              gl.uniform3f(E.pFiber.u.uEye, E.eye[0], E.eye[1], E.eye[2]);
              gl.uniform1f(E.pFiber.u.uTime, t);
              var spanS = topo.span, scanU = (t * 0.16) % 1;
              gl.uniform1f(E.pFiber.u.uScanX, -spanS / 2 + scanU * spanS);
              gl.uniform1f(E.pFiber.u.uScanGain, 0.075 * Math.sin(Math.PI * scanU));
              gl.uniform1f(E.pFiber.u.uGain, E.gain);
              gl.uniform1i(E.pFiber.u.uActW, ACT_W);
              gl.uniform1i(E.pFiber.u.uActs, 1);
              gl.activeTexture(gl.TEXTURE1);
              gl.bindTexture(gl.TEXTURE_2D, E.actTex);
              for (var k = 0; k < 16; k++) E.glowArr[k] = k < topo.nLayers ? glow[k] : 0;
              gl.uniform1fv(E.pFiber.u.uGlow, E.glowArr);
              gl.drawArrays(gl.LINES, 0, fVert);
            }
      
            /* 冲击波环：token 吐出去的那一下 */
            if (!E.off.wave) {
              var WV = frame.waves;
              if (WV && WV.n) {
                var nw = Math.min(WV.n, WMAX);
                for (var wz = 0; wz < nw; wz++) {
                  var life = WV.life[wz];
                  var fade = Math.max(0, 1 - life / 0.9);
                  var fade2 = fade * fade;
                  var r = WV.r[wz];
                  U.hueToRgb(WV.hue[wz], rgb);
                  var amp = 0.55 * fade2 * (0.5 + WV.pw[wz] * 0.7);
                  for (var ws = 0; ws < WSEG; ws++) {
                    var wAng = (ws / WSEG) * U.TAU;
                    var vi3 = wz * WSEG + ws;
                    // 横截面在 YZ 平面，沿 X 轴推进一点点，像"弹出去"的一道波
                    wPos[vi3 * 3] = WV.x[wz] + life * 1.6;
                    wPos[vi3 * 3 + 1] = Math.cos(wAng) * r;
                    wPos[vi3 * 3 + 2] = Math.sin(wAng) * r;
                    // 只有环的"上半圈"更亮，避免看起来像同心圆模板
                    var lift = 0.35 + 0.65 * (0.5 + 0.5 * Math.cos(wAng - t * 2.0));
                    wCol[vi3 * 4] = rgb[0] + 0.25; wCol[vi3 * 4 + 1] = rgb[1] + 0.2;
                    wCol[vi3 * 4 + 2] = rgb[2] + 0.15; wCol[vi3 * 4 + 3] = amp * lift;
                  }
                }
                gl.bindVertexArray(E.vaoWave);
                gl.bindBuffer(gl.ARRAY_BUFFER, vboWavePos);
                gl.bufferSubData(gl.ARRAY_BUFFER, 0, wPos, 0, nw * WSEG * 3);
                gl.bindBuffer(gl.ARRAY_BUFFER, vboWaveCol);
                gl.bufferSubData(gl.ARRAY_BUFFER, 0, wCol, 0, nw * WSEG * 4);
                useLine([0.004, 0.22]);
                for (var wz2 = 0; wz2 < nw; wz2++) gl.drawArrays(gl.LINE_LOOP, wz2 * WSEG, WSEG);
              }
            }
      
            /* 层环 */
            if (!E.off.ring) {
              var g2 = frame.layerGlow, vi2 = 0;
              for (var li = 0; li < topo.nLayers; li++) {
                var L = topo.layers[li];
                var gl2 = g2[li];
                var rad = L.radius * (1.0 + 0.05 * gl2);
                U.hueToRgb(0.50 + 0.32 * (li / Math.max(1, topo.nLayers - 1)), rgb);
                for (var sr = 0; sr < RSEG; sr++) {
                  var ang = (sr / RSEG) * U.TAU;
                  ringPos[vi2 * 3] = L.x + Math.sin(ang * 3 + t * 1.2 + li) * 0.014;
                  ringPos[vi2 * 3 + 1] = Math.cos(ang) * rad;
                  ringPos[vi2 * 3 + 2] = Math.sin(ang) * rad;
                  var alr = (0.016 + 0.50 * gl2) * (0.55 + 0.45 * Math.sin(ang * 2 + t * 1.9));
                  ringCol[vi2 * 4] = rgb[0]; ringCol[vi2 * 4 + 1] = rgb[1];
                  ringCol[vi2 * 4 + 2] = rgb[2]; ringCol[vi2 * 4 + 3] = alr;
                  vi2++;
                }
              }
              gl.bindVertexArray(E.vaoRing);
              gl.bindBuffer(gl.ARRAY_BUFFER, vboRingPos); gl.bufferSubData(gl.ARRAY_BUFFER, 0, ringPos);
              gl.bindBuffer(gl.ARRAY_BUFFER, vboRingCol); gl.bufferSubData(gl.ARRAY_BUFFER, 0, ringCol);
              useLine([0.006, 0.18]);
              for (var li2 = 0; li2 < topo.nLayers; li2++) gl.drawArrays(gl.LINE_LOOP, li2 * RSEG, RSEG);
      
              // 外圈光晕：同一组顶点放大 1.05 倍、亮度压到 42% 再画一遍 —— 单线描边立刻有"环体"厚度
              for (var li3 = 0; li3 < topo.nLayers; li3++) {
                for (var sr3 = 0; sr3 < RSEG; sr3++) {
                  var vi3 = li3 * RSEG + sr3;
                  ringPos[vi3 * 3 + 1] *= 1.05; ringPos[vi3 * 3 + 2] *= 1.05;
                  ringCol[vi3 * 4 + 3] *= 0.42;
                }
              }
              gl.bindBuffer(gl.ARRAY_BUFFER, vboRingPos); gl.bufferSubData(gl.ARRAY_BUFFER, 0, ringPos);
              gl.bindBuffer(gl.ARRAY_BUFFER, vboRingCol); gl.bufferSubData(gl.ARRAY_BUFFER, 0, ringCol);
              useLine([0.004, 0.10]);
              for (var li4 = 0; li4 < topo.nLayers; li4++) gl.drawArrays(gl.LINE_LOOP, li4 * RSEG, RSEG);
      
              // 刻度：静态几何，一次画完 11 层 × 24 根
              gl.bindVertexArray(E.vaoTick);
              useLine([0.004, 0.16]);
              gl.drawArrays(gl.LINES, 0, topo.nLayers * TICKS * 2);
            }
      
            /* 脉冲 */
            if (!E.off.pulse) {
              var P = frame.pulses;
              if (P && P.n) {
                var np = Math.min(P.n, MAX_PULSE);
                for (var i3 = 0; i3 < np; i3++) {
                  var o = i3 * 12;
                  pulseInst[o] = P.a[i3 * 3]; pulseInst[o + 1] = P.a[i3 * 3 + 1]; pulseInst[o + 2] = P.a[i3 * 3 + 2];
                  pulseInst[o + 3] = P.b[i3 * 3]; pulseInst[o + 4] = P.b[i3 * 3 + 1]; pulseInst[o + 5] = P.b[i3 * 3 + 2];
                  pulseInst[o + 6] = P.col[i3 * 3]; pulseInst[o + 7] = P.col[i3 * 3 + 1]; pulseInst[o + 8] = P.col[i3 * 3 + 2];
                  pulseInst[o + 9] = P.t[i3];
                  pulseInst[o + 10] = P.size[i3];
                  pulseInst[o + 11] = P.energy[i3];
                }
                gl.bindVertexArray(E.vaoPulse);
                gl.bindBuffer(gl.ARRAY_BUFFER, vboPulse);
                gl.bufferSubData(gl.ARRAY_BUFFER, 0, pulseInst, 0, np * 12);
                gl.useProgram(E.pPulse.p);
                gl.uniformMatrix4fv(E.pPulse.u.uVP, false, E.vp);
                gl.uniform1f(E.pPulse.u.uTanHalf, E.tanHalf);
                gl.uniform1f(E.pPulse.u.uGain, E.gain);
                gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, np);
              }
            }
      
            /* 神经元 */
            if (!E.off.node) {
              gl.bindVertexArray(E.vaoNode);
              gl.useProgram(E.pNode.p);
              gl.uniformMatrix4fv(E.pNode.u.uVP, false, E.vp);
              gl.uniform1f(E.pNode.u.uTanHalf, E.tanHalf);
              gl.uniform1f(E.pNode.u.uTime, t);
              gl.uniform3f(E.pNode.u.uEye, E.eye[0], E.eye[1], E.eye[2]);
              gl.uniform1f(E.pNode.u.uGain, E.gain);
              gl.uniform1i(E.pNode.u.uActW, ACT_W);
              gl.uniform1i(E.pNode.u.uActs, 1);
              gl.activeTexture(gl.TEXTURE1);
              gl.bindTexture(gl.TEXTURE_2D, E.actTex);
              gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, nN);
            }
      
            gl.depthMask(true);
            gl.disable(gl.BLEND);
      
            if (E.postEnabled && E.fx && E.fx.end) {
              try {
                E.fx.end({
                  bloom: E.post.bloom + (frame.flash || 0) * 0.14,
                  threshold: E.post.threshold,
                  exposure: E.post.exposure + (frame.flash || 0) * 0.05,
                  aberration: E.post.aberration + 0.00018 * (frame.energy || 0) + (E.post.abBoost || 0) * 0.00045 * (frame.flash || 0),
                  streak: (E.post.streak || 0) + (E.post.streakBoost || 0) * (frame.flash || 0),
                  warp: (E.post.warp || 0) + (E.post.warpBoost || 0) * (frame.flash || 0),
                  mood: E.post.mood,
                  grain: E.post.grain, vignette: E.post.vignette, scanline: E.post.scanline,
                  heat: Math.min(1, (frame.energy || 0) + (frame.flash || 0) * 0.4), time: t
                });
              } catch (err) {
                E.postEnabled = false;
                console.warn('[abyss] fx.end failed, direct render next frame', err);
              }
            }
            gl.bindVertexArray(null);
          };
      
          return E;
        }
      
        NL.Engine = { create: create, MAX_PULSE: MAX_PULSE };
      })();


      /* ======================= signal.js ======================= */
      /* NEURAL ABYSS — signal.js
       * 神经脉冲模拟：一次 token → 逐层点火 → 沿边级联扩散 → 抵达即点亮节点。
       * 全部用 struct-of-arrays，零 GC；池满则丢弃新脉冲（绝不排队爆内存）。
       */
      (function () {
        'use strict';
        var NL = (window.NL = window.NL || {});
        var U = NL.util;
        var MAX = 2000;
      
        function create(topo) {
          var nN = topo.nNodes, nL = topo.nLayers;
      
          var S = {
            topo: topo,
            act: new Float32Array(nN),
            layerGlow: new Float32Array(nL),
            energy: 0.18,
            // 冲击波环：每次点火/每个 token 在最热层平面上扩散一圈
            waves: {
              n: 0, max: 28,
              x: new Float32Array(28), r: new Float32Array(28),
              life: new Float32Array(28), hue: new Float32Array(28), pw: new Float32Array(28)
            },
            pulses: {
              n: 0, max: MAX,
              a: new Float32Array(MAX * 3), b: new Float32Array(MAX * 3),
              col: new Float32Array(MAX * 3), t: new Float32Array(MAX),
              size: new Float32Array(MAX), energy: new Float32Array(MAX),
              speed: new Float32Array(MAX), depth: new Uint8Array(MAX),
              to: new Uint16Array(MAX), born: new Float32Array(MAX)
            },
            // 待点火队列（wavefront）
            ignite: [],          // {at, layer, power, fan}
            time: 0,
            lastTokenAt: -99,
            tokenRate: 0,        // 平滑后的 tok/s
            _tokTimes: []
          };
      
          var rgb = [0, 0, 0];
      
          function spawn(idxFrom, idxTo, posA, posB, power, depth, speedScale) {
            var P = S.pulses;
            if (P.n >= MAX) return -1;
            var i = P.n++;
            if (posA) {
              P.a[i * 3] = posA[0]; P.a[i * 3 + 1] = posA[1]; P.a[i * 3 + 2] = posA[2];
              P.b[i * 3] = posB[0]; P.b[i * 3 + 1] = posB[1]; P.b[i * 3 + 2] = posB[2];
            } else {
              P.a[i * 3] = topo.pos[idxFrom * 3]; P.a[i * 3 + 1] = topo.pos[idxFrom * 3 + 1]; P.a[i * 3 + 2] = topo.pos[idxFrom * 3 + 2];
              P.b[i * 3] = topo.pos[idxTo * 3]; P.b[i * 3 + 1] = topo.pos[idxTo * 3 + 1]; P.b[i * 3 + 2] = topo.pos[idxTo * 3 + 2];
            }
            U.hueToRgb(topo.hue[idxTo != null ? idxTo : 0], rgb);
            P.col[i * 3] = rgb[0] * 0.9 + 0.1;
            P.col[i * 3 + 1] = rgb[1] * 0.9 + 0.1;
            P.col[i * 3 + 2] = rgb[2] * 0.9 + 0.15;
            P.t[i] = 0;
            P.energy[i] = power;
            P.speed[i] = (2.1 + power * 1.9) * (speedScale || 1);
            P.size[i] = 0.075 + 0.060 * power;
            P.depth[i] = depth | 0;
            P.to[i] = idxTo == null ? 65535 : idxTo;
            P.born[i] = S.time;
            return i;
          }
      
          function kill(i) {
            var P = S.pulses, last = --P.n;
            if (i !== last) {
              for (var k = 0; k < 3; k++) {
                P.a[i * 3 + k] = P.a[last * 3 + k];
                P.b[i * 3 + k] = P.b[last * 3 + k];
                P.col[i * 3 + k] = P.col[last * 3 + k];
              }
              P.t[i] = P.t[last]; P.energy[i] = P.energy[last];
              P.speed[i] = P.speed[last]; P.size[i] = P.size[last];
              P.depth[i] = P.depth[last]; P.to[i] = P.to[last]; P.born[i] = P.born[last];
            }
          }
      
          function spawnWave(x, power, hue) {
            var W = S.waves;
            if (W.n >= W.max) return;
            var i = W.n++;
            W.x[i] = x;
            W.r[i] = 0.25;
            W.life[i] = 0;
            W.pw[i] = power;
            W.hue[i] = hue == null ? 0.55 : hue;
          }
      
          function killWave(i) {
            var W = S.waves, last = --W.n;
            if (i !== last) {
              W.x[i] = W.x[last]; W.r[i] = W.r[last]; W.life[i] = W.life[last];
              W.hue[i] = W.hue[last]; W.pw[i] = W.pw[last];
            }
          }
      
          /* 从某个节点沿着它的出边点燃若干子脉冲 */
          function fireFrom(node, power, depth, fan) {
            var st = topo.outStart[node], en = topo.outStart[node + 1];
            var total = en - st;
            if (total <= 0) return 0;
            fan = Math.min(fan || 2, total);
            var fired = 0;
            for (var f = 0; f < fan; f++) {
              var e = topo.outEdges[st + ((Math.random() * total) | 0)];
              var to = topo.edges.b[e];
              if (topo.layerOf[to] <= topo.layerOf[node] && Math.random() < 0.72) continue; // 优先前向
              spawn(node, to, null, null, power, depth, 1);
              fired++;
            }
            return fired;
          }
      
          /* 一整层点火：环上抽样若干节点向外发火 */
          function igniteLayer(li, power, density) {
            var L = topo.layers[li];
            if (!L) return;
            S.layerGlow[li] = Math.min(1.05, S.layerGlow[li] + power * 0.10);
            var ringStart = L.first, ringN = L.ringCount;
            var count = Math.max(3, Math.round(ringN * (density || 0.10)));
            for (var i = 0; i < count; i++) {
              var k = (Math.random() * ringN) | 0;
              var node = ringStart + k;
              S.act[node] = Math.min(1.6, S.act[node] + power * (0.6 + Math.random() * 0.6));
              fireFrom(node, power * (0.6 + Math.random() * 0.5), 0, 1 + ((Math.random() * 2) | 0));
            }
            // 内核也跟着亮
            for (var c = 0; c < L.count - ringN; c++) {
              var cn = L.first + ringN + c;
              S.act[cn] = Math.min(1.6, S.act[cn] + power * 0.4);
            }
          }
      
          /* ============ 对外事件 ============ */
      
          S.onCallStart = function (info) {
            var prompt = info && info.promptTokens ? info.promptTokens : 800;
            var power = U.clamp(0.5 + Math.log10(1 + prompt) * 0.28, 0.55, 1.35);
            // prefill：从第一层一路轰到最后一层
            for (var i = 0; i < nL; i++) {
              S.ignite.push({ at: S.time + i * 0.028, layer: i, power: power * 0.85, density: 0.16 });
            }
            S.energy = Math.min(1, S.energy + 0.35);
            // 开场三圈冲击波，从入口往前推
            spawnWave(topo.layers[0].x, 1.0, 0.50);
            spawnWave(topo.layers[0].x + 0.5, 0.7, 0.60);
            spawnWave(topo.layers[Math.floor(nL / 2)].x, 0.6, 0.68);
          };
      
          S.onToken = function (tok) {
            var now = S.time;
            S.lastTokenAt = now;
            S._tokTimes.push(now);
            if (S._tokTimes.length > 12) S._tokTimes.shift();
            // 波前限流：无论真实速率多高（bridge 实测 347 tok/s），画面节奏都保持可读
            var budgetOk = (now - (S._lastWaveAt || -9)) > 0.014;
            if (!budgetOk && Math.random() < 0.55) {
              // 省下来的 token 只点一下随机神经元，不铺整层
              var lj = (Math.random() * nL) | 0;
              var L = topo.layers[lj];
              var nn = L.first + ((Math.random() * L.ringCount) | 0);
              S.act[nn] = Math.min(1.1, S.act[nn] + 0.7);
              return;
            }
            S._lastWaveAt = now;
            // 逐层推进的波前
            var stepT = 0.026 + Math.random() * 0.012;
            for (var i = 0; i < nL; i++) {
              S.ignite.push({
                at: now + i * stepT,
                layer: i,
                power: 0.55 + Math.random() * 0.45,
                density: 0.05 + Math.random() * 0.05
              });
            }
            // 出口彗星：从最后一层沿轴甩出去
            var last = topo.layers[nL - 1];
            var ex = last.first + ((Math.random() * last.ringCount) | 0);
            var A = [topo.pos[ex * 3], topo.pos[ex * 3 + 1], topo.pos[ex * 3 + 2]];
            var B = [A[0] + 5.2, A[1] * 0.35 + (Math.random() - 0.5) * 0.5, A[2] * 0.35 + (Math.random() - 0.5) * 0.5];
            spawn(0, topo.exitNode, A, B, 1.15, 3, 1.5);
            // 出口处的一圈冲击波 = "这个词被吐出去了"
            spawnWave(last.x, 0.85, 0.80 + Math.random() * 0.06);
          };
      
          S.onCallEnd = function () { /* 自然衰减 */ };
      
          /* 空闲呼吸：没有 token 时也有零星信号，画面不死 */
          var idleAcc = 0, ambAcc = 0;
          S.step = function (dt, time) {
            S.time = time;
      
            // 点火队列
            for (var q = S.ignite.length - 1; q >= 0; q--) {
              if (S.ignite[q].at <= time) {
                var it = S.ignite[q];
                igniteLayer(it.layer, it.power, it.density);
                S.ignite.splice(q, 1);
              }
            }
            if (S.ignite.length > 400) S.ignite.splice(0, S.ignite.length - 400);
      
            // 脉冲推进 + 级联
            var P = S.pulses;
            for (var i = P.n - 1; i >= 0; i--) {
              P.t[i] += P.speed[i] * dt;
              if (P.t[i] >= 1) {
                var node = P.to[i];
                var pw = P.energy[i], dp = P.depth[i];
                if (node !== 65535) {
                  S.act[node] = Math.min(1.15, S.act[node] + pw * 0.45);
                  var li = topo.layerOf[node];
                  S.layerGlow[li] = Math.min(1.05, S.layerGlow[li] + pw * 0.006);
                  if (dp < 2 && pw > 0.26 && Math.random() < 0.45) {
                    var fan = pw > 0.7 ? 2 : 1;
                    fireFrom(node, pw * 0.72, dp + 1, fan);
                  }
                }
                kill(i);
              } else if (P.t[i] < 0) {
                kill(i);
              }
            }
      
            // 冲击波环扩散
            var W = S.waves;
            for (var wi = W.n - 1; wi >= 0; wi--) {
              W.life[wi] += dt;
              W.r[wi] = 0.25 + W.life[wi] * 5.6;
              if (W.life[wi] > 0.62) killWave(wi);
            }
      
            // 衰减
            var decayAct = Math.exp(-dt * 4.2), decayGlow = Math.exp(-dt * 5.5);      for (var a = 0; a < nN; a++) {
              var v = S.act[a] * decayAct;
              S.act[a] = v < 0.004 ? 0 : v;
            }
            for (var l = 0; l < nL; l++) {
              var g = S.layerGlow[l] * decayGlow;
              // 环境下限：让每一层始终有缓慢起伏的微光，画面不会忽明忽暗
              var floor = 0.42 + 0.07 * Math.sin(time * 0.7 + l * 0.9) + 0.03 * Math.sin(time * 1.9 - l * 0.4);
              S.layerGlow[l] = g < floor ? floor : (g < 0.003 ? 0 : g);
            }
      
            // token 速率
            var times = S._tokTimes, rate = 0;
            if (times.length > 1) {
              var span = times[times.length - 1] - times[0];
              if (span > 0.001) rate = (times.length - 1) / span;
            }
            S.tokenRate = U.damp(S.tokenRate, rate, 2.5, dt);
      
            // 全局热度
            var target = U.clamp(0.12 + S.tokenRate * 0.020 + P.n / MAX * 0.85, 0.08, 1);
            S.energy = U.damp(S.energy, target, 2.0, dt);
      
            // 环境底噪：任何时刻都保持一点"活着"的光，绝不让画面全暗
            ambAcc += dt;
            if (ambAcc > 0.085) {
              ambAcc = 0;
              for (var ai = 0; ai < 4; ai++) {
                var al = (Math.random() * nL) | 0;
                S.layerGlow[al] = Math.min(1.05, S.layerGlow[al] + 0.07);
                var AL = topo.layers[al];
                var an = AL.first + ((Math.random() * AL.ringCount) | 0);
                S.act[an] = Math.min(1.0, S.act[an] + 0.5);
                fireFrom(an, 0.3 + Math.random() * 0.2, 1, 1);
              }
            }
      
            // 空闲呼吸
            idleAcc += dt;
            var idleEvery = 0.42 - S.energy * 0.18;
            if (idleAcc > idleEvery) {
              idleAcc = 0;
              if (time - S.lastTokenAt > 0.25) {
                var lj = (Math.random() * nL) | 0;
                igniteLayer(lj, 0.22 + Math.random() * 0.22, 0.05);
              }
            }
          };
      
          S.reset = function () {
            S.pulses.n = 0; S.ignite.length = 0; S.waves.n = 0;
            S.act.fill(0); S.layerGlow.fill(0);
            S.energy = 0.18; S.tokenRate = 0;
          };
      
          return S;
        }
      
        NL.Signal = { create: create, MAX: MAX };
      })();


      return window.NL;
    })(new Proxy({ NL: {} }, {
      get: function (target, key) {
        if (key in target) return target[key];
        try { return window[key]; } catch (e) { return undefined; }
      },
      set: function (target, key, value) { target[key] = value; return true; },
      has: function (target, key) { return key in target || key in window; }
    }));

    /* ---------- 背景层组件 ---------- */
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


    /* ---------- 注册到 shell.overlay（root 作用域的全屏浮层） ---------- */
    var AbyssLayer;
    try {
      AbyssLayer = createAbyssLayer(React, NL);
    } catch (err) {
      console.warn('[neural-abyss] 组件构建失败，背景层停用', err);
      AbyssLayer = function AbyssDisabled() { return null; };
    }

    return {
      inject: ['slots'],
      apply: function (ctx) {
        try {
          ctx.slots.inject('shell.overlay', function () {
            return ctx.slots.register({
              name: 'shell.overlay',
              id: 'neural-abyss-bg',
              order: 900
            }, AbyssLayer);
          });
        } catch (err) {
          console.warn('[neural-abyss] 注册 shell.overlay 失败', err);
        }
      }
    };
  }
});
