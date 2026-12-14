import { useEffect, useRef, useState } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import { AdminBadge } from './AdminBadge'
import { Avatar } from './Avatar'
import { Sheet } from './Sheet'

interface ProfileSheetProps {
  open: boolean
  name: string
  authed: boolean
  isAdmin?: boolean
  photo: string | null
  onClose: () => void
  /** Resolves an error message to display, or null on success. */
  onSave: (name: string) => Promise<string | null>
  onPickPhoto: (file: File) => void
  onRemovePhoto: () => void
}

export function ProfileSheet({
  open,
  name,
  authed,
  isAdmin = false,
  photo,
  onClose,
  onSave,
  onPickPhoto,
  onRemovePhoto,
}: ProfileSheetProps) {
  const [value, setValue] = useState(name)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (open) {
      setValue(name)
      setError(null)
    }
  }, [open, name])

  const save = async () => {
    if (!trimmed || saving) return
    setSaving(true)
    try {
      setError(await onSave(trimmed))
    } finally {
      setSaving(false)
    }
  }

  const trimmed = value.trim()

  return (
    <Sheet
      open={open}
      title="프로필 수정"
      layer={55}
      onClose={onClose}
      footer={
        <button type="button" className="primary-btn" disabled={!trimmed || saving} onClick={() => void save()}>
          {saving ? '저장 중…' : '저장'}
        </button>
      }
    >
      <div className="profile-preview">
        <Avatar name={trimmed || '?'} size={84} mine photo={authed ? photo : null} />
        {isAdmin ? <AdminBadge /> : null}
      </div>

      {authed ? (
        <div className="profile-photo-actions">
          <button type="button" className="ghost-btn" onClick={() => fileRef.current?.click()}>
            <ImagePlus size={15} strokeWidth={2} aria-hidden="true" />
            {photo ? '사진 바꾸기' : '사진 선택'}
          </button>
          {photo ? (
            <button type="button" className="ghost-btn ghost-btn--danger" onClick={onRemovePhoto}>
              <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
              기본 이미지
            </button>
          ) : null}
          <input
            ref={fileRef}
            className="visually-hidden"
            type="file"
            accept="image/*"
            aria-label="프로필 사진 선택"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) onPickPhoto(file)
              event.target.value = ''
            }}
          />
        </div>
      ) : null}

      <div className="field">
        <label className="field-label" htmlFor="profile-name">
          닉네임
        </label>
        <input
          id="profile-name"
          className="field-input"
          autoComplete="off"
          maxLength={authed ? 12 : 16}
          value={value}
          onChange={(event) => {
            setValue(event.target.value)
            setError(null)
          }}
          placeholder="닉네임"
        />
      </div>
      {error ? (
        <p className="auth-form-error" role="alert">
          {error}
        </p>
      ) : null}
      <p className="sheet-hint">
        {authed
          ? '닉네임과 사진은 계정과 이 기기에 함께 저장되고, OKX 계정과는 연결되지 않습니다.'
          : '닉네임은 이 기기에만 저장되고, OKX 계정과는 연결되지 않습니다.'}
      </p>
    </Sheet>
  )
}
