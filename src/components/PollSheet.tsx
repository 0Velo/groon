import { useEffect, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { cn } from '../lib/format'
import type { PollDraft } from '../hooks/useFeed'
import { Sheet } from './Sheet'
import { useI18n } from '../lib/i18n'

interface PollSheetProps {
  open: boolean
  onClose: () => void
  onSubmit: (draft: PollDraft) => void
}

const MIN_OPTIONS = 2
const MAX_OPTIONS = 4

const DEADLINE_PRESETS: { value: string; labelKey: string; hours: number | null }[] = [
  { value: 'none', labelKey: 'pollsheet.none', hours: null },
  { value: '1h', labelKey: 'pollsheet.h1', hours: 1 },
  { value: '24h', labelKey: 'pollsheet.h24', hours: 24 },
]

export function PollSheet({ open, onClose, onSubmit }: PollSheetProps) {
  const { t } = useI18n()
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState<string[]>(['', ''])
  const [deadline, setDeadline] = useState('none')

  useEffect(() => {
    if (!open) return
    setQuestion('')
    setOptions(['', ''])
    setDeadline('none')
  }, [open])

  const setOption = (index: number, value: string) => {
    setOptions((prev) => prev.map((option, at) => (at === index ? value : option)))
  }
  const addOption = () => setOptions((prev) => (prev.length >= MAX_OPTIONS ? prev : [...prev, '']))
  const removeOption = (index: number) =>
    setOptions((prev) => (prev.length <= MIN_OPTIONS ? prev : prev.filter((_, at) => at !== index)))

  const trimmed = options.map((option) => option.trim())
  const filled = trimmed.filter((option) => option.length > 0)
  const unique = new Set(filled).size === filled.length

  let error: string | null = null
  if (question.trim().length === 0) error = t('pollsheet.errQuestion')
  else if (filled.length < MIN_OPTIONS) error = t('pollsheet.errMin')
  else if (!unique) error = t('pollsheet.errDup')

  const submit = () => {
    if (error) return
    const preset = DEADLINE_PRESETS.find((entry) => entry.value === deadline)
    onSubmit({
      question: question.trim().slice(0, 120),
      options: trimmed.filter((option) => option.length > 0).slice(0, MAX_OPTIONS),
      endsAt: preset?.hours ? Date.now() + preset.hours * 3_600_000 : undefined,
    })
    onClose()
  }

  return (
    <Sheet
      open={open}
      title={t('pollsheet.title')}
      onClose={onClose}
      footer={
        <div className="sheet-footer-inner">
          <div className={cn('sheet-status', error && 'is-error')}>
            <span>{error ?? t('pollsheet.hint')}</span>
          </div>
          <button type="button" className="primary-btn" disabled={!!error} onClick={submit}>
            {t('pollsheet.submit')}
          </button>
        </div>
      }
    >
      <div className="field">
        <label className="field-label" htmlFor="poll-question">
          {t('pollsheet.question')}
        </label>
        <input
          id="poll-question"
          className="field-input"
          autoComplete="off"
          maxLength={120}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder={t('pollsheet.questionPlaceholder')}
        />
      </div>

      <div className="field">
        <div className="field-head">
          <span className="field-label">{t('pollsheet.options')}</span>
          <span className="field-value num">{filled.length}/{MAX_OPTIONS}</span>
        </div>
        {options.map((option, index) => (
          <div key={index} className="poll-option-input-row">
            <input
              className="field-input"
              autoComplete="off"
              maxLength={30}
              value={option}
              aria-label={t('pollsheet.option', { n: index + 1 })}
              onChange={(event) => setOption(index, event.target.value)}
              placeholder={index < MIN_OPTIONS ? t('pollsheet.option', { n: index + 1 }) : t('pollsheet.optionOptional')}
            />
            {options.length > MIN_OPTIONS ? (
              <button
                type="button"
                className="icon-btn icon-btn--sm"
                aria-label={t('pollsheet.optionDelete', { n: index + 1 })}
                onClick={() => removeOption(index)}
              >
                <X size={15} strokeWidth={2} />
              </button>
            ) : null}
          </div>
        ))}
        {options.length < MAX_OPTIONS ? (
          <button type="button" className="poll-add-btn" onClick={addOption}>
            <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
            {t('pollsheet.addOption')}
          </button>
        ) : null}
      </div>

      <div className="field">
        <span className="field-label">{t('pollsheet.deadline')}</span>
        <div className="presets" role="group" aria-label={t('pollsheet.deadlineAria')}>
          {DEADLINE_PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              className={cn('chip chip--sm', deadline === preset.value && 'is-active')}
              aria-pressed={deadline === preset.value}
              onClick={() => setDeadline(preset.value)}
            >
              {t(preset.labelKey)}
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  )
}
