/**
 * Fire-and-forget HTTP poster for the NEURAL ABYSS bridge.
 *
 * Design rules (a hook must never disturb a model call):
 *   - one short-lived request per event, no sockets kept alive
 *   - hard timeout, everything swallowed
 *   - bounded queue; overflow drops the OLDEST event
 *   - failures are counted and logged at most once per `warnEveryMs`
 *   - optional JSONL mirror on disk (`logFile`) so the visualization can be fed
 *     even when the bridge is not running
 */
import http from 'node:http'
import { URL } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'

export class Poster {
  constructor({ url, logger, logFile, timeoutMs = 900, maxQueue = 4000, warnEveryMs = 60000, sink = null } = {}) {
    this.url = url
    this.sink = typeof sink === 'function' ? sink : null
    this.logger = logger
    this.timeoutMs = timeoutMs
    this.maxQueue = maxQueue
    this.warnEveryMs = warnEveryMs
    this.queue = []
    this.sending = false
    this.disposed = false
    this.sent = 0
    this.failed = 0
    this.lastWarn = 0
    this.stream = null
    if (logFile) {
      try {
        fs.mkdirSync(path.dirname(logFile), { recursive: true })
        this.stream = fs.createWriteStream(logFile, { flags: 'a' })
        this.stream.on('error', () => { this.stream = null })
      } catch { this.stream = null }
    }
  }

  post(event) {
    if (this.disposed) return
    if (this.stream) {
      try { this.stream.write(JSON.stringify(event) + '\n') } catch { /* ignore */ }
    }
    // 内置中枢模式：直接广播，不走 HTTP（一次调用几百个 token，HTTP 太浪费）
    if (this.sink) {
      try { this.sink(event); this.sent++ } catch { this.failed++ }
      return
    }
    if (!this.url) return
    this.queue.push(event)
    if (this.queue.length > this.maxQueue) this.queue.splice(0, this.queue.length - this.maxQueue)
    if (!this.sending) void this.#drain()
  }

  async #drain() {
    this.sending = true
    try {
      while (this.queue.length > 0 && !this.disposed) {
        const event = this.queue.shift()
        await this.#send(event)
      }
    } finally {
      this.sending = false
    }
  }

  #send(event) {
    return new Promise((resolve) => {
      let body
      try { body = Buffer.from(JSON.stringify(event), 'utf8') } catch { return resolve() }
      let target
      try { target = new URL(this.url) } catch { return resolve() }
      const req = http.request({
        hostname: target.hostname,
        port: target.port || 80,
        path: target.pathname + target.search,
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': body.length },
        timeout: this.timeoutMs,
        agent: false,
      }, (res) => {
        res.resume()
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 400) this.#fail(`HTTP ${res.statusCode}`)
          else this.#ok()
          resolve()
        })
      })
      req.on('timeout', () => { req.destroy(new Error('timeout')) })
      req.on('error', (error) => { this.#fail(error?.message ?? 'error'); resolve() })
      try { req.end(body) } catch { resolve() }
    })
  }

  #ok() {
    this.sent++
    if (this.sent === 1 && this.logger) {
      this.logger.info(`neural-live: bridge reachable at ${this.url}, events are flowing`)
    }
  }

  #fail(message) {
    this.failed++
    const now = Date.now()
    if (this.logger && now - this.lastWarn > this.warnEveryMs) {
      this.lastWarn = now
      this.logger.warn(`neural-live: POST ${this.url} failed (${message}); sent=${this.sent} failed=${this.failed}`)
    }
  }

  dispose() {
    this.disposed = true
    this.queue.length = 0
    try { this.stream?.end() } catch { /* ignore */ }
    this.stream = null
  }

  /** Resolve once every queued event has been attempted (used by one-shot runs). */
  async idle(timeoutMs = 30000) {
    const deadline = Date.now() + timeoutMs
    while ((this.queue.length > 0 || this.sending) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    return this.queue.length === 0 && !this.sending
  }
}
