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
