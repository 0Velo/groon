import type { ClientMode } from './clientMode'

/**
 * Groon v0.10.3 — 일반 웹사이트(`'web'`) 접속자에게만 보여 주는 `홈 화면에 추가` 안내.
 * 배너는 닫으면 24시간 숨고, 탭하면 iOS Safari / Android Chrome 단계별 시트가 열린다.
 */

export const INSTALL_BANNER_STORAGE_KEY = 'tcapp.installbanner.v1'
export const INSTALL_BANNER_HIDE_MS = 24 * 60 * 60 * 1000
export const INSTALL_BANNER_LEAD = '앱으로 열기'
export const INSTALL_BANNER_COPY = '홈 화면에 추가하면 전체화면·푸시 알림'
export const INSTALL_BANNER_TITLE = `${INSTALL_BANNER_LEAD} · ${INSTALL_BANNER_COPY}`

/** 웹 모드이고, 최근 24시간 안에 닫지 않았을 때만 배너를 보여 준다. */
export function shouldShowInstallBanner(
  mode: ClientMode,
  dismissedAt: number | null | undefined,
  now: number,
): boolean {
  if (mode !== 'web') return false
  if (typeof dismissedAt === 'number' && Number.isFinite(dismissedAt)) {
    const elapsed = now - dismissedAt
    if (elapsed >= 0 && elapsed < INSTALL_BANNER_HIDE_MS) return false
  }
  return true
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function safeStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readInstallBannerDismissedAt(storage: StorageLike | null = safeStorage()): number | null {
  try {
    const raw = storage?.getItem(INSTALL_BANNER_STORAGE_KEY)
    if (!raw) return null
    const value = Number(raw)
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

export function writeInstallBannerDismissedAt(
  now: number,
  storage: StorageLike | null = safeStorage(),
): boolean {
  try {
    if (!storage) return false
    storage.setItem(INSTALL_BANNER_STORAGE_KEY, String(now))
    return true
  } catch {
    return false
  }
}

export type InstallPlatform = 'ios' | 'android' | 'other'
export type InstallGuidePlatform = 'ios' | 'android'
export type InstallIcon = 'share' | 'plus' | 'check' | 'menu' | 'download'

export interface InstallStep {
  n: number
  icon: InstallIcon
  title: string
  detail: string
}

export interface InstallGuide {
  platform: InstallPlatform
  label: string
  steps: InstallStep[]
}

export const INSTALL_GUIDES: Record<InstallPlatform, InstallGuide> = {
  ios: {
    platform: 'ios',
    label: 'iPhone · Safari',
    steps: [
      { n: 1, icon: 'share', title: '공유 버튼', detail: 'Safari 하단 가운데 공유 아이콘을 눌러요' },
      { n: 2, icon: 'plus', title: '홈 화면에 추가', detail: '목록을 내려 홈 화면에 추가를 선택해요' },
      { n: 3, icon: 'check', title: '추가', detail: '오른쪽 위 추가를 누르면 홈 화면에 Groon이 생겨요' },
    ],
  },
  android: {
    platform: 'android',
    label: 'Android · Chrome',
    steps: [
      { n: 1, icon: 'menu', title: '메뉴', detail: 'Chrome 오른쪽 위 ⋮ 메뉴를 눌러요' },
      { n: 2, icon: 'download', title: '앱 설치 / 홈 화면에 추가', detail: '목록에서 앱 설치 또는 홈 화면에 추가를 선택해요' },
      { n: 3, icon: 'check', title: '설치', detail: '설치를 누르면 홈 화면에 Groon이 생겨요' },
    ],
  },
  other: {
    platform: 'other',
    label: '브라우저',
    steps: [
      { n: 1, icon: 'menu', title: '브라우저 메뉴', detail: 'Safari 공유 버튼 또는 Chrome 메뉴를 열어요' },
      { n: 2, icon: 'plus', title: '홈 화면에 추가', detail: '목록에서 홈 화면에 추가를 선택해요' },
      { n: 3, icon: 'check', title: '추가', detail: '추가를 누르면 앱처럼 전체화면으로 열려요' },
    ],
  },
}

export const INSTALL_GUIDE_TABS: { id: InstallGuidePlatform; label: string }[] = [
  { id: 'ios', label: 'iPhone · Safari' },
  { id: 'android', label: 'Android · Chrome' },
]

/** 사용자 에이전트로 안내 시트의 첫 탭을 고른다. */
export function detectInstallPlatform(userAgent: string, maxTouchPoints = 0): InstallPlatform {
  const ua = userAgent ?? ''
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios'
  if (/Macintosh/i.test(ua) && maxTouchPoints > 1) return 'ios'
  if (/Android/i.test(ua)) return 'android'
  return 'other'
}

/** 안내 시트는 iOS / Android 두 탭만 보여 준다 — 데스크톱은 iOS 안내를 기본으로. */
export function initialGuidePlatform(platform: InstallPlatform): InstallGuidePlatform {
  return platform === 'android' ? 'android' : 'ios'
}

export function installGuidePlatform(platform: InstallGuidePlatform): InstallGuide {
  return INSTALL_GUIDES[platform]
}
