import { useEffect, useState } from 'react'
import { Avatar } from './Avatar'
import { Sheet } from './Sheet'

interface ProfileSheetProps {
  open: boolean
  name: string
  onClose: () => void
  onSave: (name: string) => void
}

export function ProfileSheet({ open, name, onClose, onSave }: ProfileSheetProps) {
  const [value, setValue] = useState(name)

  useEffect(() => {
    if (open) setValue(name)
  }, [open, name])

  const trimmed = value.trim()

  return (
    <Sheet
      open={open}
      title="프로필"
      onClose={onClose}
      footer={
        <button type="button" className="primary-btn" disabled={!trimmed} onClick={() => onSave(trimmed)}>
          저장
        </button>
      }
    >
      <div className="profile-preview">
        <Avatar name={trimmed || '?'} size={56} mine />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="profile-name">
          닉네임
        </label>
        <input
          id="profile-name"
          className="field-input"
          autoComplete="off"
          maxLength={16}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="닉네임"
        />
      </div>
      <p className="sheet-hint">닉네임은 이 기기에만 저장되고, OKX 계정과는 연결되지 않습니다.</p>
    </Sheet>
  )
}
