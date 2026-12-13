/**
 * Shared contract mapper for NEURAL ABYSS (see neural-live/CONTRACT.md, section B).
 *
 * Turns real DSH model-call facts into bridge events:
 *   - `call.start`  — one model attempt begins (provider/model/session/project)
 *   - `token`       — one streamed delta (text / reasoning / tool-arguments)
 *   - `call.usage`  — token accounting for the attempt (extra, contract superset)
 *   - `call.end`    — attempt finished (outTokens / tps / ttftMs)
 *
 * Real fields come from DSH: chunk text, chunk kind, chunk order, chunk time,
 * TokenUsage. DSH exposes no per-token logprobs, no layer activations and no MoE
 * gate weights, so `conf`, `layerFlash` and `topk` are DERIVED (deterministic
 * pseudo-values) and every token event that carries them says so in `derived`.
 * Consumers may ignore them or generate their own.
 */

export const PROTOCOL_VERSION = 1

/** FNV-1a 32-bit — stable across processes, so a replayed log looks the same. */
function fnv1a(text) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/** Unescape a DSH project directory name: `--C-Users-~72D7~9B54--` → readable path. */
export function prettyProject(name) {
  if (typeof name !== 'string') return ''
  return name.replace(/~([0-9A-Fa-f]{4})~/g, (_, hex) => {
    try { return String.fromCharCode(parseInt(hex, 16)) } catch { return _ }
  })
}

/** Basename of a session cwd, used as the `project` field. */
export function projectFromCwd(cwd) {
  if (typeof cwd !== 'string' || cwd.length === 0) return 'unknown'
  const parts = cwd.split(/[\\/]+/).filter(Boolean)
  return parts.length > 0 ? parts[parts.length - 1] : cwd
}

/** Deterministic stand-in for layer activations (DSH exposes none). */
function deriveLayerFlash(text, index, kind) {
  const seed = fnv1a(text + '|' + index + '|' + kind)
  const layers = 16
  const out = new Array(layers)
  // A travelling wavefront: the hot band moves deeper with each token, so the
  // visual reads as propagation rather than noise.
  const hot = (index % layers + layers) % layers
  for (let i = 0; i < layers; i++) {
    const distance = Math.min(Math.abs(i - hot), layers - Math.abs(i - hot))
    const band = Math.exp(-(distance * distance) / 6)
    const jitter = ((seed >>> (i % 29)) & 0xff) / 255
    out[i] = Math.round(Math.min(1, 0.18 + band * 0.72 + jitter * 0.18) * 1000) / 1000
  }
  return out
}

/** Deterministic stand-in for the 8-way MoE gate (DSH exposes none). */
function deriveTopk(text, index) {
  const seed = fnv1a(text + '#' + index)
  const picks = new Set()
  const out = []
  let cursor = 0
  while (out.length < 3) {
    const expert = (seed >>> (cursor * 5)) % 8
    cursor++
    if (picks.has(expert)) { if (cursor > 24) break; continue }
    picks.add(expert)
    out.push(expert)
  }
  const weights = out.map((e, i) => 0.9 - i * 0.22 - (((seed >>> (i * 7)) & 0x3f) / 255))
  const sum = weights.reduce((a, b) => a + b, 0) || 1
  return out.map((expert, i) => ({ expert, w: Math.round((weights[i] / sum) * 1000) / 1000 }))
}

const nowMs = () => Date.now()

/**
 * Tracks one model attempt and yields contract events.
 * The same class serves the live plugin (`agent/assistant-stream` frames) and
 * the log tailer (recorded `assistant/message.stream` records).
 */
export class CallTracker {
  /**
   * @param {object} meta - {model, provider, session, project, turn, step, attemptId, source}
   */
  constructor(meta = {}) {
    this.meta = {
      model: meta.model ?? 'unknown',
      provider: meta.provider ?? 'unknown',
      session: meta.session ?? 'unknown',
      project: meta.project ?? 'unknown',
      turn: meta.turn ?? 0,
      step: meta.step ?? 0,
      attemptId: meta.attemptId ?? null,
      source: meta.source ?? 'plugin',
    }
    this.t0 = 0
    this.tFirstToken = 0
    this.deltas = 0
    this.chunkIndex = 0
    this.usage = null
    this.finished = false
    this.phase = 'prompt'
  }

  /** @returns {object[]} events for the attempt start. */
  start(at = nowMs()) {
    this.t0 = at
    return [{
      v: PROTOCOL_VERSION,
      type: 'call.start',
      t: at,
      model: this.meta.model,
      provider: this.meta.provider,
      session: this.meta.session,
      project: this.meta.project,
      turn: this.meta.turn,
      step: this.meta.step,
      attemptId: this.meta.attemptId,
      source: this.meta.source,
      phase: 'prompt',
      // Prompt size is only known from the `usage` chunk (contract: `call.usage`
      // and the extra fields on `call.end`).
      promptTokens: 0,
      cachedTokens: 0,
    }]
  }

  /**
   * Map one raw StreamChunk (dsh-llm vocabulary) to contract events.
   * @param {object} chunk - {type, index, text|usage|reason|...}
   * @param {number} at - timestamp in epoch ms
   */
  chunk(chunk, at = nowMs()) {
    if (!chunk || typeof chunk.type !== 'string') return []
    const events = []
    switch (chunk.type) {
      case 'block-start': {
        if (chunk.blockType === 'tool-call') this.phase = 'tool'
        break
      }
      case 'text-delta': {
        events.push(this.#token(String(chunk.text ?? ''), 'text', at))
        break
      }
      case 'reasoning-delta': {
        events.push(this.#token(String(chunk.text ?? ''), 'reasoning', at))
        break
      }
      case 'tool-call-delta': {
        events.push(this.#token(String(chunk.argumentsDelta ?? ''), 'tool-args', at, {
          toolId: chunk.id,
          toolName: chunk.name,
        }))
        break
      }
      case 'usage': {
        const u = chunk.usage ?? {}
        this.usage = {
          inputTokens: Number(u.inputTokens) || 0,
          cachedTokens: Number(u.cacheReadTokens) || 0,
          outputTokens: Number(u.outputTokens) || 0,
          totalTokens: Number(u.totalTokens) || 0,
        }
        events.push({
          v: PROTOCOL_VERSION,
          type: 'call.usage',
          t: at,
          session: this.meta.session,
          attemptId: this.meta.attemptId,
          ...this.usage,
        })
        break
      }
      case 'finish': {
        events.push(...this.finish(chunk.reason, at))
        break
      }
      default:
        break
    }
    return events
  }

  #token(text, kind, at, extra = {}) {
    if (this.tFirstToken === 0) this.tFirstToken = at
    this.phase = kind === 'reasoning' ? 'thinking' : kind === 'tool-args' ? 'tool' : 'emit'
    const index = this.chunkIndex++
    if (kind !== 'tool-args') this.deltas++
    const layerFlash = deriveLayerFlash(text, index, kind)
    const topk = deriveTopk(text, index)
    return {
      v: PROTOCOL_VERSION,
      type: 'token',
      t: at,
      session: this.meta.session,
      attemptId: this.meta.attemptId,
      text,
      kind,
      i: index,
      phase: this.phase,
      // Derived, not telemetry: DSH exposes no logprobs/layer/expert data.
      conf: 1,
      layerFlash,
      topk,
      derived: ['conf', 'layerFlash', 'topk'],
      ...extra,
    }
  }

  /** Close the attempt. Idempotent: a second call yields nothing. */
  finish(reason, at = nowMs()) {
    if (this.finished) return []
    this.finished = true
    const outTokens = this.usage?.outputTokens || this.deltas
    const ttftMs = this.tFirstToken > 0 && this.t0 > 0 ? this.tFirstToken - this.t0 : 0
    // Floor the measured generation window: a burst that lands inside one
    // millisecond would otherwise report an absurd tokens-per-second figure.
    const genMs = this.tFirstToken > 0 ? Math.max(100, at - this.tFirstToken) : 0
    const tps = genMs > 0 ? Math.round((outTokens / (genMs / 1000)) * 10) / 10 : 0
    return [{
      v: PROTOCOL_VERSION,
      type: 'call.end',
      t: at,
      session: this.meta.session,
      model: this.meta.model,
      provider: this.meta.provider,
      project: this.meta.project,
      attemptId: this.meta.attemptId,
      turn: this.meta.turn,
      step: this.meta.step,
      phase: 'done',
      outTokens,
      tps,
      ttftMs,
      elapsedMs: this.t0 > 0 ? at - this.t0 : 0,
      // Contract superset: prompt accounting lands here (and in call.usage).
      promptTokens: this.usage?.inputTokens ?? 0,
      cachedTokens: this.usage?.cachedTokens ?? 0,
      totalTokens: this.usage?.totalTokens ?? 0,
      reason: reason === undefined ? null : reason,
    }]
  }
}
