import type { Candle, SocketStatus } from './types'

interface Subscription {
  channel: string
  instId: string
}

const URLS = ['wss://ws.okx.com:8443/ws/v5/public', 'wss://ws.okx.com/ws/v5/public', 'wss://wsaws.okx.com:8443/ws/v5/public']

/**
 * One OKX public websocket. Subscribes to tickers and candles, reconnects on
 * its own and rotates hosts when a host cannot be reached.
 */
export class OkxSocket {
  private ws: WebSocket | null = null
  private subscriptions = new Map<string, Subscription>()
  private hostIndex = 0
  private attempts = 0
  private pingTimer: number | null = null
  private retryTimer: number | null = null
  private stopped = false

  status: SocketStatus = 'offline'
  onStatus: ((status: SocketStatus) => void) | null = null
  onTicker: ((instId: string, raw: Record<string, string>) => void) | null = null
  onCandle: ((instId: string, bar: string, candle: Candle) => void) | null = null

  start(): void {
    this.stopped = false
    this.connect()
  }

  subscribe(channel: string, instId: string): void {
    const key = `${channel}:${instId}`
    if (this.subscriptions.has(key)) return
    const sub = { channel, instId }
    this.subscriptions.set(key, sub)
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ op: 'subscribe', args: [sub] }))
    }
  }

  stop(): void {
    this.stopped = true
    if (this.pingTimer) window.clearInterval(this.pingTimer)
    if (this.retryTimer) window.clearTimeout(this.retryTimer)
    this.pingTimer = null
    this.retryTimer = null
    try {
      this.ws?.close()
    } catch {
      /* the socket was already gone */
    }
    this.ws = null
    this.setStatus('offline')
  }

  private setStatus(status: SocketStatus): void {
    if (this.status === status) return
    this.status = status
    this.onStatus?.(status)
  }

  private connect(): void {
    if (this.stopped) return
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return

    this.setStatus('connecting')
    let socket: WebSocket
    try {
      socket = new WebSocket(URLS[this.hostIndex % URLS.length])
    } catch {
      this.scheduleReconnect()
      return
    }
    this.ws = socket
    const openedAt = Date.now()

    socket.onopen = () => {
      this.attempts = 0
      this.setStatus('open')
      const args = Array.from(this.subscriptions.values())
      if (args.length) socket.send(JSON.stringify({ op: 'subscribe', args }))

      if (this.pingTimer) window.clearInterval(this.pingTimer)
      this.pingTimer = window.setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send('ping')
      }, 20000)
    }

    socket.onmessage = (event) => {
      if (typeof event.data !== 'string' || event.data === 'pong') return
      let msg: {
        event?: string
        arg?: { channel?: string; instId?: string }
        data?: string[][]
      }
      try {
        msg = JSON.parse(event.data)
      } catch {
        return
      }
      const channel = msg.arg?.channel
      const instId = msg.arg?.instId
      if (!channel || !instId || !msg.data?.length) return

      if (channel === 'tickers') {
        const row: Record<string, string> = {}
        const data = msg.data[0] as unknown
        if (data && typeof data === 'object') {
          for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
            if (typeof v === 'string') row[k] = v
          }
        }
        this.onTicker?.(instId, row)
        return
      }

      if (channel.startsWith('candle')) {
        const bar = channel.slice('candle'.length)
        for (const k of msg.data) {
          this.onCandle?.(instId, bar, {
            time: Math.floor(Number(k[0]) / 1000),
            open: Number(k[1]),
            high: Number(k[2]),
            low: Number(k[3]),
            close: Number(k[4]),
            volume: Number(k[5]),
          })
        }
      }
    }

    socket.onclose = () => {
      if (this.pingTimer) {
        window.clearInterval(this.pingTimer)
        this.pingTimer = null
      }
      this.ws = null
      this.setStatus('offline')
      if (Date.now() - openedAt < 1500) this.hostIndex += 1
      this.scheduleReconnect()
    }

    socket.onerror = () => {
      try {
        socket.close()
      } catch {
        /* ignore */
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped) return
    if (this.retryTimer) window.clearTimeout(this.retryTimer)
    this.attempts += 1
    const delay = Math.min(15000, 800 * Math.pow(1.7, Math.min(this.attempts, 6)))
    this.retryTimer = window.setTimeout(() => this.connect(), delay)
  }
}
