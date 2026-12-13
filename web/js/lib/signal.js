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
