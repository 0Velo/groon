/**
 * 1탭 인증샷 카드 — 그룬 흑백 새싹 로고·종목·방향·진입가·수익률이 박힌 세로(4:5) PNG.
 *
 * 캔버스에 바로 그려 `canvas.toBlob('image/png')` 으로 뽑는다.
 *  · 모바일(공유 지원): navigator.share(files) → 사진 저장/공유 시트
 *  · 그 외: <a download> 로 즉시 저장
 */
import type { SignalItem } from './types'
import { baseOf } from './symbols'
import { fmtPct, fmtPrice } from './format'
import { paperCloseLabel, paperPnlPct, paperPnlPoints, paperTone, PAPER_MARGIN, type PaperPosition } from './paper'
import { pnlPct } from './signal'
import { fmtPoints, fmtSignedPoints, type RecentRound } from './predictions'

export const SHARE_CARD_W = 1080
export const SHARE_CARD_H = 1350

export type ShareTone = 'up' | 'down' | 'flat'

export interface ShareCardRow {
  label: string
  value: string
}

export interface ShareCardData {
  /** 위쪽 작은 캡션 — 'GROON · 모의 따라타기' */
  eyebrow: string
  /** 캡슐 배지 — '익절' · '3연승 잭팟' */
  badge: string
  /** 큰 제목 — 'BTC 롱 10x' · '3연승 달성' */
  title: string
  /** 제목 아래 보조 줄 — '@김선물 · 12.21 14:05' */
  subtitle?: string
  tone: ShareTone
  pnlLabel: string
  pnlText: string
  pnlSub?: string
  rows: ShareCardRow[]
  footerLeft: string
  footerRight: string
  filename: string
}

// 앱(parity.css)과 같은 색 — 상승·롱·수익 빨강 #d92d3a · 하락·숏 파랑 #1b6bd6
const UP = '#d92d3a'
const DOWN = '#1b6bd6'
const INK = '#111111'
const GRAY = '#6b7684'
const SOFT = '#f5f6f8'
const LINE = '#ececef'
const FONT = '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif'

/** 가격 표기 — 화면 카드와 같은 자릿수 규칙. */
function priceText(value: number): string {
  const precision = value >= 1000 ? 2 : value >= 100 ? 2 : value >= 1 ? 3 : value >= 0.1 ? 4 : value >= 0.01 ? 5 : 6
  return fmtPrice(value, precision)
}

function dateText(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}.${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function safeName(value: string): string {
  return value.replace(/[^A-Za-z0-9가-힣_-]/g, '').slice(0, 24) || 'groon'
}

function toneOf(pct: number | null): ShareTone {
  if (pct === null || !Number.isFinite(pct)) return 'flat'
  if (pct > 0.05) return 'up'
  if (pct < -0.05) return 'down'
  return 'flat'
}

/** 모의 따라타기(진행 중·종료 모두) → 인증샷 데이터. */
export function shareCardForPaper(position: PaperPosition, livePrice?: number | null): ShareCardData {
  const closed = position.status === 'closed'
  const endPrice = closed ? position.closePrice ?? position.entry : livePrice && livePrice > 0 ? livePrice : position.entry
  const pct = paperPnlPct(position, endPrice)
  const points = paperPnlPoints(pct)
  const base = baseOf(position.instId)
  const sideLabel = position.side === 'long' ? '롱' : '숏'
  const badge = closed ? paperCloseLabel(position.closeReason) : '진행 중'
  return {
    eyebrow: 'GROON · 모의 따라타기',
    badge,
    title: `${base} ${sideLabel} ${position.leverage}x`,
    subtitle: `@${position.author} · ${dateText(position.closedAt ?? position.createdAt)}`,
    tone: paperTone(pct),
    pnlLabel: closed ? (badge === '익절' ? '모의 익절 수익률' : badge === '손절' ? '모의 손절 수익률' : '모의 수익률') : '모의 수익률',
    pnlText: fmtPct(pct ?? 0, 1),
    pnlSub:
      points === null
        ? `모의 시드 ${fmtPoints(PAPER_MARGIN)}`
        : `모의 ${fmtSignedPoints(points)} · 시드 ${fmtPoints(PAPER_MARGIN)}`,
    rows: [
      { label: '진입가', value: priceText(position.entry) },
      { label: closed ? '종료가' : '현재가', value: priceText(endPrice) },
      { label: '방향', value: `${sideLabel} ${position.leverage}배` },
      { label: '원작자', value: `@${position.author}` },
    ],
    footerLeft: 'Groon · groon-steel.vercel.app',
    footerRight: dateText(position.closedAt ?? position.createdAt),
    filename: `groon-paper-${safeName(base)}-${position.side}-${Math.round(pct ?? 0)}pct.png`,
  }
}

/** 내 타점 카드(종료된 타점 등) → 인증샷 데이터. */
export function shareCardForSignal(signal: SignalItem, livePrice?: number | null): ShareCardData {
  const closed = signal.status === 'closed'
  const endPrice = closed ? signal.closePrice ?? signal.entry : livePrice && livePrice > 0 ? livePrice : signal.entry
  const pct = pnlPct(signal, endPrice)
  const base = baseOf(signal.instId)
  const sideLabel = signal.side === 'long' ? '롱' : '숏'
  const badge = closed
    ? signal.closeReason === 'tp'
      ? '익절'
      : signal.closeReason === 'sl'
        ? '손절'
        : '종료'
    : '진행 중'
  return {
    eyebrow: 'GROON · 타점 인증',
    badge,
    title: `${base} ${sideLabel} ${signal.leverage}x`,
    subtitle: `@${signal.author} · ${dateText(signal.closedAt ?? signal.createdAt)}`,
    tone: toneOf(pct),
    pnlLabel: '수익률',
    pnlText: fmtPct(pct ?? 0, 1),
    pnlSub: `진입 ${priceText(signal.entry)} → ${closed ? '종료' : '현재'} ${priceText(endPrice)}`,
    rows: [
      { label: '진입가', value: priceText(signal.entry) },
      { label: closed ? '종료가' : '현재가', value: priceText(endPrice) },
      { label: '목표가', value: priceText(signal.tp) },
      { label: '손절가', value: priceText(signal.sl) },
    ],
    footerLeft: 'Groon · groon-steel.vercel.app',
    footerRight: dateText(signal.closedAt ?? signal.createdAt),
    filename: `groon-signal-${safeName(base)}-${signal.side}-${Math.round(pct ?? 0)}pct.png`,
  }
}

export interface StreakShareInput {
  /** 현재 연승 (마켓 단위) */
  streak: number
  /** 최근 회차 결과 — 적중 판 수·배수 표시용 */
  rounds: RecentRound[]
  /** 이번 연승에서 받은 잭팟 보너스(P). 없으면 0 */
  bonusPoints?: number
  /** 전체 적중률(%) */
  hitRate?: number | null
  /** 정산 순손익(P) */
  net?: number
}

/** 예측 연승·적중 결과 → 인증샷 데이터. */
export function shareCardForStreak(input: StreakShareInput): ShareCardData {
  const streak = Math.max(0, Math.floor(input.streak))
  const bonus = Math.max(0, Math.round(input.bonusPoints ?? 0))
  const wins = input.rounds.filter((round) => round.state === 'win')
  const title = streak >= 2 ? `${streak}연승` : streak === 1 ? '적중' : '예측 도전'
  const badge = streak >= 5 ? '5연승 잭팟' : streak >= 3 ? '3연승 잭팟' : streak >= 1 ? '예측 적중' : '예측'
  const rows: ShareCardRow[] = []
  const latest = wins[0]
  if (latest) rows.push({ label: '최근 적중', value: `${latest.sideLabel}${latest.multiple !== null ? ` · ${latest.multiple.toFixed(2)}x` : ''}` })
  if (streak > 0) rows.push({ label: '연속 적중', value: `${streak}판` })
  if (input.hitRate !== null && input.hitRate !== undefined) rows.push({ label: '적중률', value: `${input.hitRate}%` })
  if (input.net !== undefined) rows.push({ label: '정산 순손익', value: fmtSignedPoints(input.net) })
  if (rows.length < 4) rows.push({ label: '잭팟 기준', value: '3연승 3,000P · 5연승 10,000P' })
  return {
    eyebrow: 'GROON · 예측',
    badge,
    title,
    subtitle: latest?.title ? latest.title.slice(0, 34) : 'Groon 예측 시장',
    tone: streak > 0 ? 'up' : 'flat',
    pnlLabel: bonus > 0 ? '연승 잭팟 보너스' : '연승 기록',
    pnlText: bonus > 0 ? `+${fmtPoints(bonus)}` : streak > 0 ? `${streak}연승` : '도전',
    pnlSub: bonus > 0 ? '잭팟 보너스가 포인트로 들어왔어요' : streak >= 3 ? '잭팟 조건을 채웠어요' : '3연승·5연승을 달성하면 보너스 포인트!',
    rows,
    footerLeft: 'Groon · groon-steel.vercel.app',
    footerRight: dateText(Date.now()),
    filename: `groon-prediction-streak-${streak}.png`,
  }
}

/* ------------------------------------------------------------------ canvas */

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function fitFontSize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, start: number, min: number, weight: number): number {
  let size = start
  while (size > min) {
    ctx.font = `${weight} ${size}px ${FONT}`
    if (ctx.measureText(text).width <= maxWidth) break
    size -= 4
  }
  return size
}

function drawHairline(ctx: CanvasRenderingContext2D, y: number, x0 = 84, x1 = SHARE_CARD_W - 84): void {
  ctx.strokeStyle = LINE
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(x0, y)
  ctx.lineTo(x1, y)
  ctx.stroke()
}

function pnlColor(tone: ShareTone): string {
  if (tone === 'up') return UP
  if (tone === 'down') return DOWN
  return INK
}

/** 캔버스에 인증샷 카드를 그린다. 로고 이미지가 없으면 로고 자리만 비운다. */
export function drawShareCard(
  ctx: CanvasRenderingContext2D,
  data: ShareCardData,
  logo: CanvasImageSource | null = null,
): void {
  const W = SHARE_CARD_W
  const H = SHARE_CARD_H
  const pad = 84
  const innerW = W - pad * 2

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, W, H)
  ctx.textBaseline = 'alphabetic'

  // ── 머리: 흑백 새싹 로고 + Groon 워드마크 ──────────────────────────
  if (logo) {
    ctx.save()
    roundRectPath(ctx, pad, 80, 96, 96, 24)
    ctx.clip()
    ctx.drawImage(logo, pad, 80, 96, 96)
    ctx.restore()
    ctx.strokeStyle = LINE
    ctx.lineWidth = 2
    roundRectPath(ctx, pad, 80, 96, 96, 24)
    ctx.stroke()
  }
  ctx.fillStyle = INK
  ctx.font = `800 52px ${FONT}`
  ctx.textAlign = 'left'
  ctx.fillText('Groon', pad + (logo ? 118 : 0), 150)

  ctx.fillStyle = GRAY
  ctx.font = `600 28px ${FONT}`
  ctx.textAlign = 'right'
  ctx.fillText(data.eyebrow, W - pad, 146)
  drawHairline(ctx, 218)

  // ── 캡슐 배지 ────────────────────────────────────────────────────
  ctx.textAlign = 'left'
  ctx.font = `700 30px ${FONT}`
  const badgeW = Math.min(innerW, Math.max(140, ctx.measureText(data.badge).width + 52))
  ctx.fillStyle = SOFT
  roundRectPath(ctx, pad, 266, badgeW, 62, 31)
  ctx.fill()
  ctx.fillStyle = INK
  ctx.fillText(data.badge, pad + 26, 307)

  // ── 제목 ────────────────────────────────────────────────────────
  ctx.fillStyle = INK
  const titleSize = fitFontSize(ctx, data.title, innerW, 96, 48, 800)
  ctx.font = `800 ${titleSize}px ${FONT}`
  ctx.fillText(data.title, pad, 424)

  if (data.subtitle) {
    ctx.fillStyle = GRAY
    ctx.font = `500 32px ${FONT}`
    ctx.fillText(data.subtitle.slice(0, 48), pad, 488)
  }
  drawHairline(ctx, 548)

  // ── 수익률 블록 ──────────────────────────────────────────────────
  ctx.fillStyle = GRAY
  ctx.font = `600 32px ${FONT}`
  ctx.fillText(data.pnlLabel, pad, 628)

  ctx.fillStyle = pnlColor(data.tone)
  const pnlSize = fitFontSize(ctx, data.pnlText, innerW, 196, 96, 800)
  ctx.font = `800 ${pnlSize}px ${FONT}`
  ctx.fillText(data.pnlText, pad, 828)

  if (data.pnlSub) {
    ctx.fillStyle = GRAY
    ctx.font = `500 31px ${FONT}`
    ctx.fillText(data.pnlSub.slice(0, 46), pad, 896)
  }

  // ── 정보 행 ──────────────────────────────────────────────────────
  const rows = data.rows.slice(0, 4)
  const rowTop = 956
  const rowH = rows.length >= 4 ? 70 : 82
  drawHairline(ctx, rowTop)
  rows.forEach((row, index) => {
    const baseline = rowTop + rowH * index + rowH * 0.64
    ctx.fillStyle = GRAY
    ctx.font = `500 30px ${FONT}`
    ctx.textAlign = 'left'
    ctx.fillText(row.label, pad, baseline)
    ctx.fillStyle = INK
    ctx.font = `700 32px ${FONT}`
    ctx.textAlign = 'right'
    ctx.fillText(row.value.slice(0, 30), W - pad, baseline)
    drawHairline(ctx, rowTop + rowH * (index + 1))
  })

  // ── 바닥 ────────────────────────────────────────────────────────
  ctx.textAlign = 'left'
  ctx.fillStyle = GRAY
  ctx.font = `600 26px ${FONT}`
  ctx.fillText(data.footerLeft, pad, H - 64)
  ctx.textAlign = 'right'
  ctx.font = `500 26px ${FONT}`
  ctx.fillText(data.footerRight, W - pad, H - 64)
}

function loadImage(url: string, timeoutMs = 2500): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') {
      resolve(null)
      return
    }
    const img = new Image()
    let done = false
    const finish = (value: HTMLImageElement | null) => {
      if (done) return
      done = true
      resolve(value)
    }
    const timer = setTimeout(() => finish(null), timeoutMs)
    img.onload = () => {
      clearTimeout(timer)
      finish(img)
    }
    img.onerror = () => {
      clearTimeout(timer)
      finish(null)
    }
    img.src = url
  })
}

/** 공개 아이콘(흑백 새싹) 경로 — base './' 라 GitHub Pages 하위 경로에서도 맞는다. */
export function shareLogoUrl(): string {
  try {
    return new URL('icons/groon-sprout-192.png', document.baseURI).href
  } catch {
    return './icons/groon-sprout-192.png'
  }
}

/** 카드 데이터 → PNG Blob. 캔버스가 없는 환경(테스트)에서는 null. */
export async function renderShareCard(data: ShareCardData, logoUrl: string = shareLogoUrl()): Promise<Blob | null> {
  if (typeof document === 'undefined') return null
  try {
    await Promise.race([
      document.fonts?.ready ?? Promise.resolve(),
      new Promise((resolve) => setTimeout(resolve, 1200)),
    ])
  } catch {
    /* 폰트 로딩 실패해도 시스템 글꼴로 그린다 */
  }
  const canvas = document.createElement('canvas')
  canvas.width = SHARE_CARD_W
  canvas.height = SHARE_CARD_H
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const logo = await loadImage(logoUrl)
  drawShareCard(ctx, data, logo)
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/png')
    } catch {
      resolve(null)
    }
  })
}

/** 모바일이면 공유 시트(사진 저장), 아니면 즉시 다운로드. */
export async function shareOrDownloadBlob(blob: Blob, filename: string): Promise<'shared' | 'downloaded' | 'canceled' | 'failed'> {
  const nav = typeof navigator === 'undefined' ? null : (navigator as Navigator & { canShare?: (data: ShareData) => boolean })
  try {
    const file = typeof File === 'undefined' ? null : new File([blob], filename, { type: 'image/png' })
    if (file && nav?.share && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: 'Groon 인증샷' })
        return 'shared'
      } catch (error) {
        if ((error as { name?: string } | null)?.name === 'AbortError') return 'canceled'
        /* 공유 거부 — 다운로드로 떨어진다 */
      }
    }
    if (typeof document === 'undefined' || typeof URL === 'undefined') return 'failed'
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.rel = 'noopener'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 4000)
    return 'downloaded'
  } catch {
    return 'failed'
  }
}

/** 한 번에 — 데이터로 PNG 를 그려 공유/다운로드. */
export async function saveShareCard(data: ShareCardData): Promise<'shared' | 'downloaded' | 'canceled' | 'failed'> {
  const blob = await renderShareCard(data)
  if (!blob) return 'failed'
  return shareOrDownloadBlob(blob, data.filename)
}
