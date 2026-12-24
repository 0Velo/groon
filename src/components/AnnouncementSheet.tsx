import { useEffect, useMemo, useState } from 'react'
import { ChevronRight, Megaphone, Pencil, Plus, Trash2 } from 'lucide-react'
import type { Announcement } from '../lib/announcements'
import type { AnnouncementsState } from '../hooks/useAnnouncements'
import { cn } from '../lib/format'
import { useI18n, type Lang } from '../lib/i18n'
import { EMPTY_ICON_STROKE, EmptyState } from './EmptyState'
import { Sheet } from './Sheet'
import { AnnouncementEditorSheet } from './AnnouncementEditorSheet'

interface AnnouncementSheetProps {
  open: boolean
  isAdmin: boolean
  onClose: () => void
  state: AnnouncementsState
  onToast?: (message: string, tone?: 'info' | 'success' | 'error') => void
}

function fmtDate(ms: number, lang: Lang): string {
  if (!ms || Number.isNaN(ms)) return ''
  try {
    return new Date(ms).toLocaleDateString(lang === 'en' ? 'en-US' : 'ko-KR', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  } catch {
    return ''
  }
}

function isExternalLink(url: string): boolean {
  return /^https:\/\//i.test(url)
}

/**
 * v0.19.2 — 공지 상세 + 전체 공지 목록 시트.
 * 피드 상단 공지 띠를 누르면 열리고, 운영자에게만 작성·수정·삭제·토글 버튼이 보인다.
 */
export function AnnouncementSheet({ open, isAdmin, onClose, state, onToast }: AnnouncementSheetProps) {
  const { t, lang } = useI18n()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editorTarget, setEditorTarget] = useState<Announcement | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)

  const list = useMemo(
    () => (isAdmin ? state.items : state.visible),
    [isAdmin, state.items, state.visible],
  )
  const selected = useMemo(
    () => list.find((item) => item.id === selectedId) ?? list[0] ?? null,
    [list, selectedId],
  )

  useEffect(() => {
    if (!open) return
    setEditorOpen(false)
    setEditorTarget(null)
    setConfirmDelete(false)
    setBusy(false)
  }, [open])

  useEffect(() => {
    setConfirmDelete(false)
  }, [selected?.id])

  const toggleFlag = async (item: Announcement, patch: { pinned?: boolean; showBanner?: boolean; active?: boolean }) => {
    if (busy) return
    setBusy(true)
    const result = await state.setFlags(item.id, patch)
    setBusy(false)
    if (!result.ok) onToast?.(t('announce.saveFailed'), 'error')
  }

  const askEdit = (item: Announcement | null) => {
    setEditorTarget(item)
    setEditorOpen(true)
  }

  const removeSelected = async () => {
    if (!selected || busy) return
    setBusy(true)
    const result = await state.remove(selected.id)
    setBusy(false)
    if (!result.ok) {
      onToast?.(t('announce.deleteFailed'), 'error')
      return
    }
    setConfirmDelete(false)
    setSelectedId(null)
    onToast?.(t('announce.deleted'), 'success')
  }

  return (
    <>
      <Sheet
        open={open}
        title={t('announce.title')}
        layer={65}
        onClose={onClose}
        footer={
          isAdmin ? (
            <div className="sheet-footer-inner">
              <button
                type="button"
                className="primary-btn announce-create-btn"
                data-announce-create
                onClick={() => askEdit(null)}
              >
                <Plus size={16} strokeWidth={2.4} aria-hidden="true" />
                {t('announce.create')}
              </button>
            </div>
          ) : undefined
        }
      >
        {state.loading && list.length === 0 ? (
          <p className="sheet-hint" data-announce-loading>
            {t('announce.loading')}
          </p>
        ) : list.length === 0 ? (
          <EmptyState
            className="announce-empty"
            size="compact"
            icon={<Megaphone size={18} strokeWidth={EMPTY_ICON_STROKE} />}
            title={t('announce.empty')}
            hint={state.missing ? t('announce.missing') : t('announce.emptyHint')}
            data-announce-empty
          />
        ) : (
          <>
            {selected ? (
              <article className="announce-detail" data-announce-detail data-announce-id={selected.id}>
                <div className="announce-detail-tags">
                  {selected.pinned ? <span className="announce-tag is-ink">{t('announce.pinned')}</span> : null}
                  {!selected.active ? <span className="announce-tag">{t('announce.hidden')}</span> : null}
                  {selected.active && !selected.showBanner ? (
                    <span className="announce-tag">{t('announce.bannerOff')}</span>
                  ) : null}
                  <span className="announce-detail-date num">{fmtDate(selected.createdAt, lang)}</span>
                </div>
                <h3 className="announce-detail-title">{selected.title}</h3>
                <p className="announce-detail-body">{selected.body}</p>
                {selected.linkUrl ? (
                  isExternalLink(selected.linkUrl) ? (
                    <a
                      className="announce-cta"
                      data-announce-cta
                      href={selected.linkUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {selected.linkLabel || t('announce.openLink')}
                      <ChevronRight size={16} strokeWidth={2.4} aria-hidden="true" />
                    </a>
                  ) : (
                    <a className="announce-cta" data-announce-cta href={selected.linkUrl}>
                      {selected.linkLabel || t('announce.openLink')}
                      <ChevronRight size={16} strokeWidth={2.4} aria-hidden="true" />
                    </a>
                  )
                ) : null}

                {isAdmin ? (
                  <div className="announce-admin" data-announce-admin-controls>
                    <div className="announce-chip-row">
                      <button
                        type="button"
                        className={cn('announce-chip', selected.pinned && 'is-on')}
                        aria-pressed={selected.pinned}
                        disabled={busy}
                        onClick={() => void toggleFlag(selected, { pinned: !selected.pinned })}
                      >
                        {t('announce.pinTop')}
                      </button>
                      <button
                        type="button"
                        className={cn('announce-chip', selected.showBanner && 'is-on')}
                        aria-pressed={selected.showBanner}
                        disabled={busy}
                        onClick={() => void toggleFlag(selected, { showBanner: !selected.showBanner })}
                      >
                        {t('announce.showBanner')}
                      </button>
                      <button
                        type="button"
                        className={cn('announce-chip', selected.active && 'is-on')}
                        aria-pressed={selected.active}
                        disabled={busy}
                        onClick={() => void toggleFlag(selected, { active: !selected.active })}
                      >
                        {t('announce.active')}
                      </button>
                    </div>
                    <div className="announce-admin-buttons">
                      <button
                        type="button"
                        className="announce-action-btn"
                        data-announce-edit
                        disabled={busy}
                        onClick={() => askEdit(selected)}
                      >
                        <Pencil size={14} strokeWidth={2} aria-hidden="true" />
                        {t('announce.editShort')}
                      </button>
                      <button
                        type="button"
                        className="announce-action-btn is-danger"
                        data-announce-delete
                        disabled={busy}
                        onClick={() => setConfirmDelete(true)}
                      >
                        <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
                        {t('announce.delete')}
                      </button>
                    </div>
                    {confirmDelete ? (
                      <div className="announce-confirm" role="alertdialog" aria-label={t('announce.delete')}>
                        <p>{t('announce.deleteConfirm')}</p>
                        <div className="announce-confirm-actions">
                          <button type="button" className="announce-action-btn" onClick={() => setConfirmDelete(false)}>
                            {t('common.cancel')}
                          </button>
                          <button
                            type="button"
                            className="announce-action-btn is-danger"
                            data-announce-delete-confirm
                            disabled={busy}
                            onClick={() => void removeSelected()}
                          >
                            {t('announce.delete')}
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </article>
            ) : null}

            {list.length > 1 || isAdmin ? (
              <section className="announce-list" aria-label={t('announce.all')}>
                <h4 className="announce-list-title">{t('announce.count', { n: list.length })}</h4>
                <div className="settings-group">
                  {list.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={cn('announce-row', selected?.id === item.id && 'is-active')}
                      data-announce-row
                      data-announce-id={item.id}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <span className="announce-row-text">
                        <span className="announce-row-title">
                          {item.pinned ? <span className="announce-tag is-ink">{t('announce.pinned')}</span> : null}
                          {!item.active ? <span className="announce-tag">{t('announce.hidden')}</span> : null}
                          {item.title}
                        </span>
                        <span className="announce-row-date num">{fmtDate(item.createdAt, lang)}</span>
                      </span>
                      <ChevronRight size={15} strokeWidth={2} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {state.error ? <p className="sheet-hint">{state.error}</p> : null}
          </>
        )}
      </Sheet>

      {isAdmin ? (
        <AnnouncementEditorSheet
          open={editorOpen}
          target={editorTarget}
          onClose={() => setEditorOpen(false)}
          onSave={async (id, draft) => state.save(id, draft)}
          onToast={onToast}
        />
      ) : null}
    </>
  )
}
