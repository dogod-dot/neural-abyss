/**
 * dsh-neural-live-hook — DSH Host plugin.
 *
 * Purpose: whenever the running Harness actually calls the model, POST a live
 * event stream to the NEURAL ABYSS bridge (`http://127.0.0.1:7788/ingest`).
 *
 * Where the facts come from (all inside the process, no log scraping):
 *   - `agent/assistant-stream` (emit, per agent attempt): the live frame
 *     sequence `start` → `chunk`* → `end`, whose `chunk` payload is the raw
 *     dsh-llm `StreamChunk` (`text-delta`, `reasoning-delta`, `tool-call-delta`,
 *     `usage`, `finish`). This is the per-token source.
 *   - `agent.model.current()` for the provider/model route.
 *   - `agent.session` for the session id and cwd (`project`).
 *   - optional: the `llm/stream` waterfall, only for requests that declare a
 *     `purpose` (session title, compaction summary, …). Those never produce
 *     agent frames, so nothing is counted twice.
 *
 * Nothing here mutates a request, a message, or the session log: listeners are
 * observers, every callback is wrapped, and the poster never throws.
 */
import { CallTracker, projectFromCwd } from './lib/map.js'
import { Poster } from './lib/poster.js'
import { createHub } from './lib/hub.js'

export const name = 'neural-live-hook'

/** No service is required; the plugin stays inactive in profiles without them. */
export const inject = []

const DEFAULTS = {
  url: 'http://127.0.0.1:7788/ingest',
  enabled: true,
  /** Also report purpose-tagged auxiliary model calls (titles, compaction, …). */
  observeAuxiliaryLlmCalls: true,
  /** Mirror every event to a JSONL file (null disables). */
  logFile: null,
  /** Keep-alive heartbeat for the SSE page. 0 disables. */
  pingEveryMs: 15000,
}

function pickAgentMeta(agent) {
  const session = agent?.session
  const id = session?.id ?? session?.header?.id ?? 'unknown'
  const cwd = session?.cwd ?? session?.header?.cwd ?? ''
  let provider = 'unknown'
  let model = 'unknown'
  try {
    const current = agent?.model?.current?.()
    if (current?.provider) provider = String(current.provider)
    if (current?.model) model = String(current.model)
  } catch { /* fall through to options */ }
  if (model === 'unknown') {
    try {
      if (agent?.options?.provider) provider = String(agent.options.provider)
      if (agent?.options?.model) model = String(agent.options.model)
    } catch { /* ignore */ }
  }
  return { session: String(id), project: projectFromCwd(cwd), provider, model }
}

export function apply(ctx, config = {}) {
  const cfg = { ...DEFAULTS, ...(config ?? {}) }
  if (cfg.enabled === false) return

  // 内置事件中枢：跑在宿主进程里，别人装完就能用，不需要另外起服务。
  // 端口被占（已有外部 bridge）时自己安静退出，事件照旧走 HTTP。
  const hub = createHub({ port: cfg.hubPort || 7788, logger: ctx.logger })
  const sink = hub && hub.running ? (ev) => hub.broadcast(ev) : null

  const poster = new Poster({
    sink,
    url: typeof cfg.url === 'string' && cfg.url.length > 0 ? cfg.url : null,
    logger: ctx.logger,
    logFile: typeof cfg.logFile === 'string' && cfg.logFile.length > 0 ? cfg.logFile : null,
  })

  /** `${session}::${attemptId}` → CallTracker */
  const live = new Map()

  const emit = (events) => {
    for (const event of events) {
      try { poster.post(event) } catch { /* poster is already defensive */ }
    }
  }

  const safe = (label, fn) => {
    try { fn() } catch (error) {
      try { ctx.logger?.warn(`neural-live: ${label} failed: ${String(error)}`) } catch { /* ignore */ }
    }
  }

  // ---- per-token live stream ------------------------------------------------
  const onFrame = (payload) => {
    const frame = payload?.frame
    if (!frame || typeof frame.type !== 'string') return
    const agent = payload?.agent
    const meta = pickAgentMeta(agent)
    const key = `${meta.session}::${String(frame.attemptId ?? frame.revision ?? '0')}`

    if (frame.type === 'start') {
      const tracker = new CallTracker({
        ...meta,
        turn: frame.turn,
        step: frame.step,
        attemptId: String(frame.attemptId ?? ''),
        source: 'agent',
      })
      live.set(key, tracker)
      emit(tracker.start(Date.now()))
      return
    }

    if (frame.type === 'chunk') {
      let tracker = live.get(key)
      if (!tracker) {
        // A chunk without a start frame: adopt it rather than losing the call.
        tracker = new CallTracker({
          ...meta,
          turn: 0,
          step: 0,
          attemptId: String(frame.attemptId ?? ''),
          source: 'agent',
        })
        live.set(key, tracker)
        emit(tracker.start(Number(frame.time) || Date.now()))
      }
      emit(tracker.chunk(frame.chunk, Number(frame.time) || Date.now()))
      return
    }

    if (frame.type === 'end') {
      const tracker = live.get(key)
      if (tracker) {
        // `finish` normally closed the attempt already; this is the safety net
        // for an abandoned attempt.
        emit(tracker.finish(null, Date.now()))
        live.delete(key)
      }
    }
  }

  // ---- auxiliary model calls (title generation, compaction, …) --------------
  // The waterfall is a pass-through: `next()` is consumed exactly once, every
  // chunk is yielded unchanged, and mapping happens beside the yield.
  const tee = async function* teeStream(options, inner) {
    const meta = {
      session: String(options?.sessionId ?? 'unknown'),
      project: 'auxiliary',
      provider: String(options?.provider ?? 'unknown'),
      model: String(options?.model ?? 'unknown'),
    }
    const tracker = new CallTracker({ ...meta, attemptId: `aux:${String(options?.purpose ?? '')}`, source: 'llm-stream' })
    try { emit(tracker.start(Date.now())) } catch { /* ignore */ }
    try {
      for await (const chunk of inner) {
        try { emit(tracker.chunk(chunk, Date.now())) } catch { /* ignore */ }
        yield chunk
      }
    } finally {
      try { emit(tracker.finish(null, Date.now())) } catch { /* ignore */ }
    }
  }

  const onLlmStream = (options, next) => {
    const inner = next()
    if (cfg.observeAuxiliaryLlmCalls === false) return inner
    if (!options || options.purpose === undefined || options.purpose === null) return inner
    return tee(options, inner)
  }

  /** `{ global: true }` is what agent-scoped events need; fall back if unsupported. */
  const subscribe = (event, listener) => {
    try { return ctx.on(event, listener, { global: true }) } catch { /* older signature */ }
    try { return ctx.on(event, listener) } catch (error) {
      try { ctx.logger?.warn(`neural-live: cannot subscribe ${event}: ${String(error)}`) } catch { /* ignore */ }
      return undefined
    }
  }

  ctx.effect(() => {
    const disposers = []
    disposers.push(subscribe('agent/assistant-stream', (payload) => safe('agent/assistant-stream', () => onFrame(payload))))
    if (cfg.observeAuxiliaryLlmCalls !== false) {
      disposers.push(subscribe('llm/stream', (options, next) => {
        try { return onLlmStream(options, next) } catch { return next() }
      }))
    }

    let timer = null
    if (typeof cfg.pingEveryMs === 'number' && cfg.pingEveryMs > 0) {
      timer = setInterval(() => {
        safe('ping', () => poster.post({ v: 1, type: 'ping', t: Date.now() }))
      }, cfg.pingEveryMs)
      timer.unref?.()
    }

    try { ctx.logger?.info(`neural-live: hook active → ${cfg.url ?? '(no url)'}`) } catch { /* ignore */ }

    return () => {
    try { hub && hub.dispose() } catch { /* ignore */ }
      if (timer) clearInterval(timer)
      for (const off of disposers) {
        try { if (typeof off === 'function') off() } catch { /* ignore */ }
      }
      live.clear()
      poster.dispose()
    }
  })
}
