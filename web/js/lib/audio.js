/* ============================================================================
 * NEURAL ABYSS — NL.Audio
 * Procedural WebAudio soundscape: "a very large neural machine thinking in the
 * abyss". Classic script, zero assets, zero dependencies, no AudioBuffer per
 * event, no allocation storms, and a hard ceiling well under 0 dBFS.
 *
 *   NL.Audio.init()              once, inside a user gesture
 *   NL.Audio.setEnabled(bool)    smooth mute / unmute (+ suspend when off)
 *   NL.Audio.pulse(hue, energy)  30-60 ms glassy tick, hue -> A-minor pentatonic
 *   NL.Audio.layer(i, act)       airy band-passed noise, deeper layer = lower
 *   NL.Audio.wave()              180 ms rising sweep, one token wavefront
 *   NL.Audio.drone(on)           55/82.5 Hz bed + filtered sea noise, 5 s fades
 *   NL.Audio.setEnergy(0..1)     heat -> slightly brighter bed (optional)
 *   NL.Audio.setMaster(db)       bus gain trim
 *
 * Exposed as window.NL.Audio (namespace owned by this file only).
 *
 * Signal chain:
 *   voices -> voiceBus ------------------------\
 *            voiceBus -> echoSend -> delay -> delayLp -> delayWet ->\
 *   layer/wave --------------------------------\-> bus(master) -> compressor
 *   drone -> droneGain ------------------------/   (-18 dB, 6:1, 3 ms/250 ms)
 *        -> soft-clip WaveShaper (tanh) -> gate (0.90) -> destination
 *   Absolute ceiling = 0.92 * 0.90 = 0.828  =>  -1.63 dBFS.
 *
 * Node budget per event call (init builds the graph + voice pool once):
 *   pulse 0 (pool is pre-built), layer 3, wave 4, drone 8 (first call only),
 *   setEnabled/setMaster/setEnergy 0.  Every call is <= 8 nodes.
 * ========================================================================== */
(function (global) {
  'use strict';

  var NL = (global.NL = global.NL || {});

  /* --------------------------------------------------------------- config */

  var C = {
    masterDb: -2,          // bus trim (fine, the design already sits ~-12 dBFS peak)
    gateOn: 0.90,          // final safety gain, after the soft clipper
    ceiling: 0.92,         // soft clipper maximum output
    comp: { threshold: -18, knee: 12, ratio: 6, attack: 0.003, release: 0.25 },

    pulse: {
      voices: 12,          // hard concurrency cap; extra pulses are DROPPED
      minGap: 0.008,       // <= 125 triggers/s survive the gate; same-frame merges
      rateMax: 55,         // rolling 1 s cap
      attack: 0.004,
      durMin: 0.030,       // 30 ms (low energy)
      durMax: 0.058,       // 58 ms (high energy)
      detune: 1.0035,      // +6 cents on the triangle partial -> glassy beating
      blend: 0.35,         // triangle partial weight
      peakMin: 0.085,      // envelope peak, low energy
      peakMax: 0.220,      // envelope peak, high energy
      fcMin: 760,          // Hz, dark and swallowed at low energy
      fcMax: 6800,         // Hz, bright at high energy
      q: 0.9
    },

    echo: { time: 0.140, fb: 0.24, wet: 0.30, send: 0.50, lp: 2400 },

    layer: { minGap: 0.080, rateMax: 24, attack: 0.014, dur: 0.150, q: 1.5 },

    wave: {
      dur: 0.180, attack: 0.022, f0: 180, f1: 900,
      peak: 0.155, lp: 1500, q: 1.1, detune: 1.004
    },

    drone: {
      level: 0.026,        // two sines summing to 2.0 -> 0.052 peak  ~= -25.7 dBFS
      oscA: 55, oscB: 82.5, detune: 1.0012,
      lfoHz: 0.05, lfoDepth: 170,
      fcBase: 300, fcEnergy: 480, noiseGain: 0.30,
      fade: 5.0
    }
  };

  /* ------------------------------------------------------------- utilities */

  function dbToGain(db) { return Math.pow(10, db / 20); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function clamp01(v) { v = +v; return v !== v ? 0 : (v < 0 ? 0 : (v > 1 ? 1 : v)); }
  function num(v, d) { v = +v; return v === v ? v : d; }

  var warned = {};
  function warnOnce(key, msg) {
    if (warned[key]) return;
    warned[key] = 1;
    if (global.console && console.warn) console.warn('[NL.Audio] ' + msg);
  }

  /* --------------------------------------------------------- module state */

  var ctx = null;
  var bus = null, comp = null, shaper = null, gate = null;
  var voiceBus = null, echoSend = null, delay = null, delayFb = null,
      delayLp = null, delayWet = null;

  var voices = [];          // pooled pulse voices (built once)
  var noiseBuf = null;      // generated once, reused forever
  var drone = null;         // {gain, lp, ngain, oscA, oscB, lfo, lfoGain, src}

  var enabled = false;      // contract: muted until the UI turns it on
  var masterDb = C.masterDb;
  var energyCur = 0.5;      // last setEnergy() value
  var droneOn = false;

  var lastPulseAt = -1e9;
  var rateWinT0 = -1e9, rateWinN = 0;
  var layerLast = Object.create(null);
  var layerWinT0 = -1e9, layerWinN = 0;

  /* ---------------------------------------------------- hue -> pentatonic */
  // A minor pentatonic-ish set, exactly as specified: 220 247 294 330 392,
  // with an octave-up sparkle reserved for energetic pulses.
  var SCALE = [220, 247, 294, 330, 392];

  function hueToFreq(hue, energy) {
    var h = num(hue, 0.5) % 1; if (h < 0) h += 1;
    var pos = h * SCALE.length;
    var idx = Math.floor(pos) % SCALE.length;
    var sub = pos - Math.floor(pos);
    // roughly one note in four jumps an octave when the pulse is hot
    var oct = (sub > 0.74 && energy > 0.55) ? 2 : 1;
    return SCALE[idx] * oct;
  }

  /* --------------------------------------------------------------- noise */
  function noise() {
    if (noiseBuf) return noiseBuf;
    var sr = ctx.sampleRate;
    var len = Math.floor(sr * 2);
    noiseBuf = ctx.createBuffer(1, len, sr);
    var d = noiseBuf.getChannelData(0);
    var x = 0x9e3779b9 >>> 0;
    for (var i = 0; i < len; i++) {
      x ^= x << 13; x >>>= 0;
      x ^= x >>> 17;
      x ^= x << 5; x >>>= 0;
      d[i] = (x / 4294967296) * 2 - 1;
    }
    return noiseBuf;
  }

  /* --------------------------------------------------------- soft clipper */
  function makeCurve() {
    var n = 4096, curve = new Float32Array(n), k = 1.35;
    var norm = Math.tanh(k);
    for (var i = 0; i < n; i++) {
      var x = (i / (n - 1)) * 2 - 1;
      curve[i] = (Math.tanh(k * x) / norm) * C.ceiling;
    }
    return curve;
  }

  /* ------------------------------------------------------------ the graph */
  function buildGraph() {
    var sr = ctx.sampleRate;

    bus = ctx.createGain();
    bus.gain.value = dbToGain(masterDb);

    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = C.comp.threshold;
    comp.knee.value = C.comp.knee;
    comp.ratio.value = C.comp.ratio;
    comp.attack.value = C.comp.attack;
    comp.release.value = C.comp.release;

    shaper = ctx.createWaveShaper();
    shaper.curve = makeCurve();
    shaper.oversample = '4x';

    gate = ctx.createGain();
    gate.gain.value = 0;                      // rung up by setEnabled(true)

    voiceBus = ctx.createGain();
    voiceBus.gain.value = 1;

    // one shared echo for the ticks: keeps the per-pulse node count at zero
    echoSend = ctx.createGain();
    echoSend.gain.value = C.echo.send;
    delay = ctx.createDelay(1.0);
    delay.delayTime.value = C.echo.time;
    delayLp = ctx.createBiquadFilter();
    delayLp.type = 'lowpass';
    delayLp.frequency.value = Math.min(C.echo.lp, sr * 0.45);
    delayLp.Q.value = 0.6;
    delayFb = ctx.createGain();
    delayFb.gain.value = C.echo.fb;
    delayWet = ctx.createGain();
    delayWet.gain.value = C.echo.wet;

    voiceBus.connect(bus);
    voiceBus.connect(echoSend);
    echoSend.connect(delay);
    delay.connect(delayLp);
    delayLp.connect(delayFb);
    delayFb.connect(delay);
    delayLp.connect(delayWet);
    delayWet.connect(bus);

    bus.connect(comp);
    comp.connect(shaper);
    shaper.connect(gate);
    gate.connect(ctx.destination);
  }

  /* --------------------------------------------------------- voice pool */
  // 2 oscillators + blend gain + envelope gain + lowpass, per voice.
  // Oscillators run for the lifetime of the context and are gated by the
  // envelope, so triggering a pulse allocates nothing at all.
  function buildVoices() {
    var n = C.pulse.voices;
    for (var i = 0; i < n; i++) {
      var o1 = ctx.createOscillator();   // sine  — fundamental
      var o2 = ctx.createOscillator();   // tri   — glassy partial, detuned
      var blend = ctx.createGain();
      var env = ctx.createGain();
      var lp = ctx.createBiquadFilter();

      o1.type = 'sine';
      o2.type = 'triangle';
      blend.gain.value = C.pulse.blend;
      env.gain.value = 0.0001;
      lp.type = 'lowpass';
      lp.frequency.value = C.pulse.fcMin;
      lp.Q.value = C.pulse.q;

      o1.connect(lp);
      o2.connect(blend);
      blend.connect(lp);
      lp.connect(env);
      env.connect(voiceBus);

      o1.frequency.value = 220;
      o2.frequency.value = 220 * C.pulse.detune;
      try { o1.start(); o2.start(); } catch (e) {
        warnOnce('start', 'oscillator start failed: ' + e.message);
      }

      voices.push({
        o1: o1, o2: o2, blend: blend, env: env, lp: lp, until: -1, busy: false
      });
    }
  }

  function pickVoice(t) {
    var n = voices.length, i, v;
    for (i = 0; i < n; i++) {
      v = voices[i];
      if (!v.busy || v.until <= t) return v;
    }
    return null;   // all 12 ringing / recovering -> drop this pulse, never queue
  }

  /* ------------------------------------------------------------ pulse(tm) */
  function pulse(hue, energy) {
    if (!ready()) return;
    try {
      var t = ctx.currentTime + 0.002;
      if (t - lastPulseAt < C.pulse.minGap) return;

      if (t - rateWinT0 > 1) { rateWinT0 = t; rateWinN = 0; }
      if (rateWinN >= C.pulse.rateMax) return;

      var v = pickVoice(t);
      if (!v) return;

      var e = clamp01(energy == null ? 0.7 : energy);
      var f = hueToFreq(hue, e);
      var dur = C.pulse.durMin + (C.pulse.durMax - C.pulse.durMin) * e;
      var peak = C.pulse.peakMin + (C.pulse.peakMax - C.pulse.peakMin) * e;
      var fc = C.pulse.fcMin + (C.pulse.fcMax - C.pulse.fcMin) * Math.pow(e, 1.4);

      lastPulseAt = t;
      rateWinN++;
      v.busy = true;
      v.until = t + dur + 0.004;

      v.o1.frequency.cancelScheduledValues(t);
      v.o1.frequency.setValueAtTime(f, t);
      v.o2.frequency.cancelScheduledValues(t);
      v.o2.frequency.setValueAtTime(f * C.pulse.detune, t);

      v.blend.gain.cancelScheduledValues(t);
      v.blend.gain.setValueAtTime(C.pulse.blend * (0.45 + 0.55 * e), t);

      v.lp.frequency.cancelScheduledValues(t);
      v.lp.frequency.setValueAtTime(fc, t);
      v.lp.frequency.exponentialRampToValueAtTime(Math.max(320, fc * 0.45), t + dur);

      // 4 ms exponential attack, exponential tail to silence, hard close
      var g = v.env.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(0.0001, t);
      g.exponentialRampToValueAtTime(peak, t + C.pulse.attack);
      g.exponentialRampToValueAtTime(0.0001, t + dur);
      g.setValueAtTime(0, t + dur + 0.0005);
      g.setValueAtTime(0.0001, t + dur + 0.001);   // re-arm for next use
    } catch (err) {
      warnOnce('pulse', 'pulse failed: ' + err.message);
    }
  }

  /* ---------------------------------------------------------------- layer */
  function layer(i, act) {
    if (!ready()) return;
    try {
      var t = ctx.currentTime;
      var idx = Math.max(0, num(i, 0) | 0);
      var last = layerLast[idx] == null ? -1e9 : layerLast[idx];
      if (t - last < C.layer.minGap) return;                 // per-layer 80 ms
      if (t - layerWinT0 > 1) { layerWinT0 = t; layerWinN = 0; }
      if (layerWinN >= C.layer.rateMax) return;              // global budget
      layerLast[idx] = t;
      layerWinN++;

      var a = clamp01(act == null ? 0.5 : act);
      var base = clamp(1000 * Math.pow(2, -idx * 0.28), 90, 1600);
      var fc = clamp(base * (0.75 + 0.6 * a), 90, Math.min(1600, ctx.sampleRate * 0.45));
      var peak = 0.15 + 0.45 * a;                            // soft airflow

      var src = ctx.createBufferSource();
      src.buffer = noise();
      src.loop = true;

      var bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = fc;
      bp.Q.value = C.layer.q + 0.8 * idx * 0.05;

      var g = ctx.createGain();
      g.gain.value = 0.0001;

      src.connect(bp);
      bp.connect(g);
      g.connect(bus);

      src.start(t, Math.random() * 1.5);
      src.stop(t + 0.32);

      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + C.layer.attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + C.layer.dur);

      src.onended = function () {
        try { src.disconnect(); bp.disconnect(); g.disconnect(); } catch (e) {}
      };
    } catch (err) {
      warnOnce('layer', 'layer failed: ' + err.message);
    }
  }

  /* ----------------------------------------------------------------- wave */
  function wave() {
    if (!ready()) return;
    try {
      var t = ctx.currentTime;

      var o1 = ctx.createOscillator();
      var o2 = ctx.createOscillator();
      var lp = ctx.createBiquadFilter();
      var g = ctx.createGain();

      o1.type = 'sine';
      o2.type = 'sine';
      lp.type = 'lowpass';
      lp.frequency.value = C.wave.lp;
      lp.Q.value = C.wave.q;
      g.gain.value = 0.0001;

      o1.connect(lp);
      o2.connect(lp);
      lp.connect(g);
      g.connect(bus);

      var tf = t + C.wave.dur - 0.02;
      o1.frequency.setValueAtTime(C.wave.f0, t);
      o1.frequency.exponentialRampToValueAtTime(C.wave.f1, tf);
      o2.frequency.setValueAtTime(C.wave.f0 * C.wave.detune, t);
      o2.frequency.exponentialRampToValueAtTime(C.wave.f1 * C.wave.detune, tf);

      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(C.wave.peak, t + C.wave.attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + C.wave.dur);

      o1.start(t); o2.start(t);
      o1.stop(t + 0.24); o2.stop(t + 0.24);

      o1.onended = function () {
        try { o1.disconnect(); o2.disconnect(); lp.disconnect(); g.disconnect(); } catch (e) {}
      };
    } catch (err) {
      warnOnce('wave', 'wave failed: ' + err.message);
    }
  }

  /* ---------------------------------------------------------------- drone */
  function buildDrone() {
    var d = {};
    d.gain = ctx.createGain();
    d.gain.gain.value = 0.0001;

    d.oscA = ctx.createOscillator();
    d.oscA.type = 'sine';
    d.oscA.frequency.value = C.drone.oscA;

    d.oscB = ctx.createOscillator();
    d.oscB.type = 'sine';
    d.oscB.frequency.value = C.drone.oscB * C.drone.detune;

    d.lp = ctx.createBiquadFilter();
    d.lp.type = 'lowpass';
    d.lp.frequency.value = C.drone.fcBase + C.drone.fcEnergy * energyCur;
    d.lp.Q.value = 0.7;

    d.ngain = ctx.createGain();
    d.ngain.gain.value = C.drone.noiseGain;

    d.src = ctx.createBufferSource();
    d.src.buffer = noise();
    d.src.loop = true;

    d.lfo = ctx.createOscillator();
    d.lfo.type = 'sine';
    d.lfo.frequency.value = C.drone.lfoHz;
    d.lfoGain = ctx.createGain();
    d.lfoGain.gain.value = C.drone.lfoDepth;

    d.src.connect(d.lp);
    d.lp.connect(d.ngain);
    d.ngain.connect(d.gain);
    d.oscA.connect(d.gain);
    d.oscB.connect(d.gain);

    d.lfo.connect(d.lfoGain);
    d.lfoGain.connect(d.lp.frequency);      // slow swell of the "current"

    d.gain.connect(bus);

    d.oscA.start(); d.oscB.start(); d.lfo.start();
    d.src.start(0, Math.random() * 1.5);

    drone = d;
    return d;
  }

  function droneSet(on) {
    if (!ready()) return;
    try {
      var d = drone || buildDrone();       // 8 nodes, first call only
      droneOn = !!on;
      var t = ctx.currentTime;
      var g = d.gain.gain;
      var target = on ? C.drone.level : 0.0001;
      g.cancelScheduledValues(t);
      g.setValueAtTime(Math.max(0.0001, g.value), t);
      g.linearRampToValueAtTime(target, t + C.drone.fade);   // 5 s fade
    } catch (err) {
      warnOnce('drone', 'drone failed: ' + err.message);
    }
  }

  /* ----------------------------------------------------------- setEnergy */
  function setEnergy(e) {
    energyCur = clamp01(e == null ? energyCur : e);
    if (!ctx || !drone) return;
    try {
      var t = ctx.currentTime;
      var fc = C.drone.fcBase + C.drone.fcEnergy * energyCur;
      drone.lp.frequency.setTargetAtTime(fc, t, 0.8);
      drone.ngain.gain.setTargetAtTime(C.drone.noiseGain * (0.85 + 0.4 * energyCur), t, 0.8);
    } catch (err) {
      warnOnce('energy', 'setEnergy failed: ' + err.message);
    }
  }

  /* ------------------------------------------------------------- plumbing */
  function ready() { return !!(ctx && enabled && ctx.state !== 'closed'); }

  function rampGate(to, dur) {
    if (!gate) return;
    var t = ctx.currentTime;
    var g = gate.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(Math.max(0, g.value), t);
    g.linearRampToValueAtTime(to, t + dur);
  }

  function init() {
    if (ctx) {
      // a second gesture may arrive while the context is still suspended
      if (ctx.state === 'suspended' && enabled) {
        var p = ctx.resume ? ctx.resume() : null;
        if (p && p.catch) p.catch(function () {});
      }
      return true;
    }
    try {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) { warnOnce('noac', 'WebAudio unavailable, staying silent'); return false; }
      ctx = new AC({ latencyHint: 'interactive' });
      if (!ctx || typeof ctx.createGain !== 'function') {
        warnOnce('badac', 'AudioContext unusable, staying silent'); ctx = null; return false;
      }
      buildGraph();
      buildVoices();
      gate.gain.value = enabled ? C.gateOn : 0;
      if (enabled) {
        var pr = ctx.resume ? ctx.resume() : null;
        if (pr && pr.catch) pr.catch(function () {});
      } else if (ctx.suspend) {
        // muted by default: park the graph, no CPU, no clicks
        var ps = ctx.suspend();
        if (ps && ps.catch) ps.catch(function () {});
      }
      return true;
    } catch (err) {
      warnOnce('init', 'init failed: ' + err.message);
      ctx = null;
      return false;
    }
  }

  function setEnabled(on) {
    enabled = !!on;
    if (!ctx) return enabled;
    try {
      if (enabled) {
        var p = ctx.resume ? ctx.resume() : null;
        var up = function () { try { rampGate(C.gateOn, 0.12); } catch (e) {} };
        if (p && p.then) p.then(up, up); else up();
      } else {
        rampGate(0, 0.12);                     // click-free mute
        setTimeout(function () {
          if (enabled || !ctx || !ctx.suspend) return;
          var s = ctx.suspend();
          if (s && s.catch) s.catch(function () {});
        }, 280);
      }
    } catch (err) {
      warnOnce('enable', 'setEnabled failed: ' + err.message);
    }
    return enabled;
  }

  function setMaster(db) {
    masterDb = clamp(num(db, masterDb), -60, 6);
    if (!ctx || !bus) return masterDb;
    try {
      bus.gain.setTargetAtTime(dbToGain(masterDb), ctx.currentTime, 0.03);
    } catch (err) {
      warnOnce('master', 'setMaster failed: ' + err.message);
    }
    return masterDb;
  }

  /* ------------------------------------------------------------------ API */
  var api = {
    init: init,
    setEnabled: setEnabled,
    pulse: pulse,
    layer: layer,
    wave: wave,
    drone: function (on) { droneSet(on === undefined ? true : on); },
    setEnergy: setEnergy,
    setMaster: setMaster,

    // small read-only helpers for the HUD / debugging (not required by contract)
    get enabled() { return enabled; },
    get ready() { return !!ctx; },
    get state() { return ctx ? ctx.state : 'none'; },
    config: C
  };

  NL.Audio = api;
})(typeof window !== 'undefined' ? window : this);
