import { Check, Plus, Share } from 'lucide-react'
import { cn } from '../lib/format'
import { useI18n } from '../lib/i18n'

/**
 * 홈 화면에 추가 3단계 자동 루프 모션 무대 (v0.10.4).
 *   ① 하단 공유(↑) 탭 → ② `홈 화면에 추가` 선택 → ③ 홈 화면 Groon 새싹 아이콘 완성
 * 순수 HTML/CSS/SVG — 외부 MP4/GIF 없음. 약 2.4초 간격(총 7.2초)으로 계속 돈다.
 * `prefers-reduced-motion: reduce` 에서는 최종 완성 화면(③)만 정지 상태로 보여 준다.
 */
export function InstallMotionStage({
  compact = false,
  className,
}: {
  compact?: boolean
  className?: string
}) {
  const { lang, t } = useI18n()
  return (
    <span
      className={cn('ibm', compact ? 'ibm--compact' : 'ibm--full', className)}
      data-install-motion
      aria-hidden="true"
    >
      <span className="ibm-phone">
        {/* ① 공유 아이콘 탭 */}
        <span className="ibm-scene ibm-scene--1" data-ibm-step="1">
          <span className="ibm-bar">
            <span className="ibm-bar-icon">
              <Share size={9} strokeWidth={2.6} />
            </span>
            <span className="ibm-bar-lines">
              <i />
              <i />
            </span>
          </span>
          <span className="ibm-tap-dot" />
        </span>

        {/* ② 홈 화면에 추가 선택 */}
        <span className="ibm-scene ibm-scene--2" data-ibm-step="2">
          <span className="ibm-menu">
            <span className="ibm-menu-row">
              <span className="ibm-plus">
                <Plus size={8} strokeWidth={3} />
              </span>
              <span className="ibm-menu-t">{lang === 'ko' ? '홈 화면에 추가' : t('install.addToHome')}</span>
            </span>
            <span className="ibm-menu-tap" />
          </span>
        </span>

        {/* ③ 홈 화면 Groon 새싹 아이콘 완성 */}
        <span className="ibm-scene ibm-scene--3" data-ibm-step="3">
          <span className="ibm-tile">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 20v-8" />
              <path d="M12 12c0-3.3 2.7-6 6-6 0 3.3-2.7 6-6 6z" />
              <path d="M12 13c0-2.8-2.2-5-5-5 0 2.8 2.2 5 5 5z" />
            </svg>
            <span className="ibm-tile-check">
              <Check size={8} strokeWidth={3.2} />
            </span>
          </span>
          <span className="ibm-app-label">Groon</span>
        </span>
      </span>
    </span>
  )
}
