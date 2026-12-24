import { useEffect, useId, useState } from 'react'
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_LABEL_MAX,
  ANNOUNCEMENT_LINK_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  announcementErrorKey,
  validateAnnouncementDraft,
  type Announcement,
  type AnnouncementDraft,
} from '../lib/announcements'
import { cn } from '../lib/format'
import { useI18n } from '../lib/i18n'
import { Sheet } from './Sheet'
import { Toggle } from './Toggle'

interface AnnouncementEditorSheetProps {
  open: boolean
  /** null 이면 새 공지 작성. */
  target: Announcement | null
  onClose: () => void
  onSave: (id: string | null, draft: AnnouncementDraft) => Promise<{ ok: boolean; error?: string }>
  onToast?: (message: string, tone?: 'info' | 'success' | 'error') => void
}

const VALIDATION_CODES = new Set([
  'title_required',
  'title_too_long',
  'body_required',
  'body_too_long',
  'link_unsafe',
  'label_too_long',
  'not_configured',
])

export function AnnouncementEditorSheet({ open, target, onClose, onSave, onToast }: AnnouncementEditorSheetProps) {
  const { t } = useI18n()
  const ids = useId()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [linkUrl, setLinkUrl] = useState('')
  const [linkLabel, setLinkLabel] = useState('')
  const [pinned, setPinned] = useState(false)
  const [showBanner, setShowBanner] = useState(true)
  const [active, setActive] = useState(true)
  const [saving, setSaving] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setTitle(target?.title ?? '')
    setBody(target?.body ?? '')
    setLinkUrl(target?.linkUrl ?? '')
    setLinkLabel(target?.linkLabel ?? '')
    setPinned(target?.pinned ?? false)
    setShowBanner(target?.showBanner ?? true)
    setActive(target?.active ?? true)
    setSaving(false)
    setServerError(null)
  }, [open, target])

  const checked = validateAnnouncementDraft({ title, body, linkUrl, linkLabel, pinned, showBanner, active })
  const validationError = checked.ok ? null : checked.error
  const errorText = validationError
    ? t(announcementErrorKey(validationError), { n: ANNOUNCEMENT_TITLE_MAX })
    : serverError
      ? VALIDATION_CODES.has(serverError)
        ? t(announcementErrorKey(serverError), { n: ANNOUNCEMENT_TITLE_MAX })
        : `${t('announce.errGeneric')} (${serverError})`
      : null

  const submit = async () => {
    if (!checked.ok || saving) return
    setSaving(true)
    setServerError(null)
    const result = await onSave(target?.id ?? null, checked.value)
    setSaving(false)
    if (!result.ok) {
      setServerError(result.error ?? 'error')
      return
    }
    onToast?.(t('announce.saved'), 'success')
    onClose()
  }

  return (
    <Sheet
      open={open}
      title={target ? t('announce.edit') : t('announce.create')}
      layer={70}
      onClose={onClose}
      footer={
        <div className="sheet-footer-inner">
          <div className={cn('sheet-status', errorText && 'is-error')} data-announce-error>
            <span>{errorText ?? t('announce.editorHint')}</span>
          </div>
          <button
            type="button"
            className="primary-btn"
            data-announce-save
            disabled={!!validationError || saving}
            onClick={() => void submit()}
          >
            {saving ? t('announce.saving') : t('announce.save')}
          </button>
        </div>
      }
    >
      <div className="field">
        <div className="field-head">
          <label className="field-label" htmlFor={`${ids}-title`}>
            {t('announce.fieldTitle')}
          </label>
          <span className="field-value num">
            {title.trim().length}/{ANNOUNCEMENT_TITLE_MAX}
          </span>
        </div>
        <input
          id={`${ids}-title`}
          className="field-input"
          data-announce-input="title"
          autoComplete="off"
          maxLength={ANNOUNCEMENT_TITLE_MAX}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={t('announce.titlePlaceholder')}
        />
      </div>

      <div className="field">
        <div className="field-head">
          <label className="field-label" htmlFor={`${ids}-body`}>
            {t('announce.fieldBody')}
          </label>
          <span className="field-value num">
            {body.trim().length}/{ANNOUNCEMENT_BODY_MAX}
          </span>
        </div>
        <textarea
          id={`${ids}-body`}
          className="field-input announce-textarea"
          data-announce-input="body"
          rows={5}
          maxLength={ANNOUNCEMENT_BODY_MAX}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          placeholder={t('announce.bodyPlaceholder')}
        />
      </div>

      <div className="field">
        <label className="field-label" htmlFor={`${ids}-link`}>
          {t('announce.fieldLinkUrl')}
        </label>
        <input
          id={`${ids}-link`}
          className="field-input"
          data-announce-input="linkUrl"
          inputMode="url"
          autoComplete="off"
          maxLength={ANNOUNCEMENT_LINK_MAX}
          value={linkUrl}
          onChange={(event) => setLinkUrl(event.target.value)}
          placeholder="https://… or /path"
        />
      </div>

      <div className="field">
        <label className="field-label" htmlFor={`${ids}-label`}>
          {t('announce.fieldLinkLabel')}
        </label>
        <input
          id={`${ids}-label`}
          className="field-input"
          data-announce-input="linkLabel"
          autoComplete="off"
          maxLength={ANNOUNCEMENT_LABEL_MAX}
          value={linkLabel}
          onChange={(event) => setLinkLabel(event.target.value)}
          placeholder={t('announce.linkLabelPlaceholder')}
        />
      </div>

      <div className="announce-editor-toggles">
        <div className="announce-toggle-row">
          <span>{t('announce.pinTop')}</span>
          <Toggle checked={pinned} onChange={setPinned} label={t('announce.pinTop')} />
        </div>
        <div className="announce-toggle-row">
          <span>{t('announce.showBanner')}</span>
          <Toggle checked={showBanner} onChange={setShowBanner} label={t('announce.showBanner')} />
        </div>
        <div className="announce-toggle-row">
          <span>{t('announce.active')}</span>
          <Toggle checked={active} onChange={setActive} label={t('announce.active')} />
        </div>
      </div>
    </Sheet>
  )
}
