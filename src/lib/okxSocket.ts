import type { Candle, SocketStatus } from './types'

interface Subscription {
  channel: string
  instId: string
}

/**
 * OKX v5 splits its channels over two gateways: tickers on `public`, candles on
 * `business` (subscribing `candle*` on `public` is answered with error 64001
 * and no data — that is why the candles used to stand still). Port 8443 is
 * being retired by OKX, so the 443 hosts come first and the AWS mirror is the
 * fallback.
 */
const ENDPOINTS = {
  public: ['wss://ws.okx.com/ws/v5/public', 'wss://wsaws.okx.com/ws/v5/public'],
  business: ['wss://ws.okx.com/ws/v5/business', 'wss://wsaws.okx.com/ws/v5/business'],
} as const

type EndpointKind = keyof typeof ENDPOINTS

/** `candle15m` → business, `tickers` → public. Exported for the tests. */
export function endpointFor(channel: string): EndpointKind {
  return channel.startsWith('candle') ? 'business' : 'public'
}

interface SocketMessage {
  event?: string
  arg?: { channel?: string; instId?: string }
  data?: string[][]
}

type CandleHandler = (instId: string, bar: string, candle: Candle) => void
type TickerHandler = (instId: string, raw: Record<string, string>) => void

/** One websocket to one gateway: own reconnect/backoff and host rotation. */
class Link {
  private ws: WebSocket | null = null
  private hostIndex = 0
  private attempts = 0
  private pingTimer: number | null = null
  private retryTimer: number | null = null
  private stopped = false
  private subscriptions = new Map<string, Subscription>()

  status: SocketStatus = 'offline'

  constructor(
    private urls: readonly string[],
    private handle: (msg: SocketMessage) => void,
    private onChange: () => void,
  ) {}

  get hasSubscriptions(): boolean {
    return this.subscriptions.size > 0
  }

  add(channel: string, instId: string): void {
    const key = `${channel}:${instId}`
    if (this.subscriptions.has(key)) return
    const sub = { channel, instId }
    this.subscriptions.set(key, sub)
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ op: 'subscribe', args: [sub] }))
    }
  }

  start(): void {
    this.stopped = false
    this.connect()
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
    this.onChange()
  }

  private connect(): void {
    if (this.stopped || !this.subscriptions.size) return
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return

    this.setStatus('connecting')
    let socket: WebSocket
    try {
      socket = new WebSocket(this.urls[this.hostIndex % this.urls.length])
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
      let msg: SocketMessage
      try {
        msg = JSON.parse(event.data) as SocketMessage
      } catch {
        return
      }
      if (!msg.arg?.channel || !msg.arg?.instId) return
      this.handle(msg)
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

/**
 * One OKX market feed. Tickers open the `public` socket, candles open the
 * `business` socket; both reconnect on their own and rotate hosts when a host
 * cannot be reached. `status` is open while either socket is up.
 */
export class OkxSocket {
  private links: Record<EndpointKind, Link>
  private started = false

  status: SocketStatus = 'offline'
  onStatus: ((status: SocketStatus) => void) | null = null
  onTicker: TickerHandler | null = null
  onCandle: CandleHandler | null = null

  constructor() {
    const handleTicker = (instId: string, row: Record<string, string>) => this.onTicker?.(instId, row)
    const handleCandle = (instId: string, bar: string, candle: Candle) => this.onCandle?.(instId, bar, candle)
    const route = () => (msg: SocketMessage) => {
      const channel = msg.arg?.channel
      const instId = msg.arg?.instId
      if (!channel || !instId || !msg.data?.length) return

      if (channel === 'tickers') {
        const data = msg.data[0] as unknown
        if (!data || typeof data !== 'object') return
        const row: Record<string, string> = {}
        for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
          if (typeof value === 'string') row[key] = value
        }
        handleTicker(instId, row)
        return
      }

      if (channel.startsWith('candle')) {
        const bar = channel.slice('candle'.length)
        for (const k of msg.data) {
          handleCandle(instId, bar, {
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
    const refresh = () => this.refreshStatus()
    this.links = {
      public: new Link(ENDPOINTS.public, route(), refresh),
      business: new Link(ENDPOINTS.business, route(), refresh),
    }
  }

  private refreshStatus(): void {
    const states = [this.links.public.status, this.links.business.status]
    const next: SocketStatus = states.includes('open')
      ? 'open'
      : states.includes('connecting')
        ? 'connecting'
        : 'offline'
    if (this.status === next) return
    this.status = next
    this.onStatus?.(next)
  }

  start(): void {
    this.started = true
    // Tickers are needed on every screen; the candle socket opens once a
    // candle channel is actually subscribed.
    this.links.public.start()
    if (this.links.business.hasSubscriptions) this.links.business.start()
    this.refreshStatus()
  }

  subscribe(channel: string, instId: string): void {
    const link = this.links[endpointFor(channel)]
    link.add(channel, instId)
    if (this.started) link.start()
  }

  stop(): void {
    this.started = false
    this.links.public.stop()
    this.links.business.stop()
  }
}
