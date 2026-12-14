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
