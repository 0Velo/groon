import { useEffect, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { cn } from '../lib/format'
import type { PollDraft } from '../hooks/useFeed'
import { Sheet } from './Sheet'

interface PollSheetProps {
  open: boolean
  onClose: () => void
  onSubmit: (draft: PollDraft) => void
}

const MIN_OPTIONS = 2
const MAX_OPTIONS = 4

const DEADLINE_PRESETS: { value: string; label: string; hours: number | null }[] = [
  { value: 'none', label: '마감 없음', hours: null },
  { value: '1h', label: '1시간', hours: 1 },
  { value: '24h', label: '24시간', hours: 24 },
]

export function PollSheet({ open, onClose, onSubmit }: PollSheetProps) {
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
  if (question.trim().length === 0) error = '질문을 입력해 주세요'
  else if (filled.length < MIN_OPTIONS) error = '선택지를 2개 이상 입력해 주세요'
  else if (!unique) error = '같은 선택지가 반복됐어요'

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
      title="투표 만들기"
      onClose={onClose}
      footer={
        <div className="sheet-footer-inner">
          <div className={cn('sheet-status', error && 'is-error')}>
            <span>{error ?? '1인 1표 · 누르면 바로 표가 반영돼요'}</span>
          </div>
          <button type="button" className="primary-btn" disabled={!!error} onClick={submit}>
            투표 올리기
          </button>
        </div>
      }
    >
      <div className="field">
        <label className="field-label" htmlFor="poll-question">
          질문
        </label>
        <input
          id="poll-question"
          className="field-input"
          autoComplete="off"
          maxLength={120}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="예) 오늘 저녁 뭐 먹을까요?"
        />
      </div>

      <div className="field">
        <div className="field-head">
          <span className="field-label">선택지</span>
          <span className="field-value num">{filled.length}/{MAX_OPTIONS}</span>
        </div>
        {options.map((option, index) => (
          <div key={index} className="poll-option-input-row">
            <input
              className="field-input"
              autoComplete="off"
              maxLength={30}
              value={option}
              aria-label={`선택지 ${index + 1}`}
              onChange={(event) => setOption(index, event.target.value)}
              placeholder={index < MIN_OPTIONS ? `선택지 ${index + 1}` : '선택지 (선택)'}
            />
            {options.length > MIN_OPTIONS ? (
              <button
                type="button"
                className="icon-btn icon-btn--sm"
                aria-label={`선택지 ${index + 1} 삭제`}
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
            선택지 추가
          </button>
        ) : null}
      </div>

      <div className="field">
        <span className="field-label">마감</span>
        <div className="presets" role="group" aria-label="마감 시간">
          {DEADLINE_PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              className={cn('chip chip--sm', deadline === preset.value && 'is-active')}
              aria-pressed={deadline === preset.value}
              onClick={() => setDeadline(preset.value)}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  )
}
