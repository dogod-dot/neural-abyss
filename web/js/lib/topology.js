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
