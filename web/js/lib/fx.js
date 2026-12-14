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
