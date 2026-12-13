/**
 * NEURAL ABYSS · 内置事件中枢（跑在 DSH 宿主进程里，不需要另外开服务）
 *
 * 端点（127.0.0.1:<port>）：
 *   GET  /events   SSE 事件流（浏览器端背景插件订阅）
 *   POST /ingest   收事件并广播（兼容旧的外部 bridge）
 *   GET  /health   健康检查
 *
 * 设计约束：任何异常都不允许冒泡到宿主，端口被占就安静地放弃（说明已有外部 bridge）。
 */
import http from 'node:http'

export const HUB_PORTS = [7788, 7789, 7790, 7791, 7792]

export function createHub({ port = null, ports = HUB_PORTS, host = '127.0.0.1', logger = null } = {}) {
  const clients = new Set()
  let lastEvent = null
  let received = 0
  const startedAt = Date.now()
  let server = null
  let closed = false

  function write(res, code, obj) {
    try {
      const body = JSON.stringify(obj)
      res.writeHead(code, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store'
      })
      res.end(body)
    } catch { /* ignore */ }
  }

  function broadcast(ev) {
    if (closed || !ev) return clients.size
    received++
    lastEvent = { type: ev.type, _rx: Date.now() }
    const line = 'data: ' + JSON.stringify(ev) + '\n\n'
    for (const res of clients) {
      try { res.write(line) } catch { clients.delete(res) }
    }
    return clients.size
  }

  function handle(req, res) {
    const url = new URL(req.url || '/', 'http://' + host + ':' + port)

    if (req.method === 'GET' && url.pathname === '/health') {
      return write(res, 200, {
        ok: true, subs: clients.size, uptime: Math.round((Date.now() - startedAt) / 1000),
        lastEvent, ingest: received, port, embedded: true
      })
    }

    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
        'X-Accel-Buffering': 'no'
      })
      try { res.socket.setTimeout(0); res.socket.setNoDelay(true) } catch { /* ignore */ }
      res.write('retry: 800\n\n')
      clients.add(res)
      // 只依赖 res 自己的生命周期：req 的 close 会在请求体读完时立刻触发
      const drop = () => { clients.delete(res); try { res.end() } catch { /* ignore */ } }
      res.on('close', drop)
      res.on('error', drop)
      res.on('finish', drop)
      return
    }

    if (req.method === 'POST' && url.pathname === '/ingest') {
      let buf = ''
      req.setEncoding('utf8')
      req.on('data', (c) => { if (buf.length < 2_000_000) buf += c })
      req.on('end', () => {
        let ev = null
        try { ev = JSON.parse(buf) } catch { /* ignore */ }
        const n = ev ? broadcast(ev) : clients.size
        write(res, 200, { ok: !!ev, subs: n })
      })
      return
    }

    write(res, 404, { ok: false, error: 'not found' })
  }

  let boundPort = 0
  let tryIndex = 0
  const candidates = port ? [port] : ports

  function start() {
    if (tryIndex >= candidates.length) return false
    const usePort = candidates[tryIndex]
    try {
      server = http.createServer(handle)
      server.keepAliveTimeout = 0
      server.headersTimeout = 0
      server.requestTimeout = 0
      server.timeout = 0
      server.on('error', (e) => {
        try { server.close() } catch { /* ignore */ }
        server = null
        if (e && e.code === 'EADDRINUSE') {
          // 端口被占：换下一个（客户端也会按同一顺序找）
          tryIndex++
          if (logger) logger.debug && logger.debug('[neural-live] port ' + usePort + ' busy, trying next')
          start()
          return
        }
        if (logger) logger.warn('[neural-live] hub error', e)
      })
      server.on('listening', () => { boundPort = usePort })
      server.listen(usePort, host)
    } catch (e) {
      if (logger) logger.warn('[neural-live] hub 启动失败', e)
      server = null
    }
    return !!server
  }

  function dispose() {
    closed = true
    for (const res of clients) { try { res.end() } catch { /* ignore */ } }
    clients.clear()
    try { server && server.close() } catch { /* ignore */ }
    server = null
  }

  start()

  return {
    broadcast,
    dispose,
    get port() { return boundPort },
    get running() { return !!server },
    get subs() { return clients.size }
  }
}
