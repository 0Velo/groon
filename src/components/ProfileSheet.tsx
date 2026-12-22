import { useEffect, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import photoIcon from '../assets/icons/photo.png'
import { AdminBadge } from './AdminBadge'
import { Avatar } from './Avatar'
import { Sheet } from './Sheet'
import { NICKNAME_MAX } from '../lib/auth'

interface ProfileSheetProps {
  open: boolean
  name: string
  /** Current one-line bio (max 40 chars). */
  bio: string | null
  authed: boolean
  isAdmin?: boolean
  photo: string | null
  onClose: () => void
  /** Resolves an error message to display, or null on success. */
  onSave: (name: string) => Promise<string | null>
  onSaveBio: (bio: string) => void
  onPickPhoto: (file: File) => void
  onRemovePhoto: () => void
}

export function ProfileSheet({
  open,
  name,
  bio,
  authed,
  isAdmin = false,
  photo,
  onClose,
  onSave,
  onSaveBio,
  onPickPhoto,
  onRemovePhoto,
}: ProfileSheetProps) {
  const [value, setValue] = useState(name)
  const [bioValue, setBioValue] = useState(bio ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (open) {
      setValue(name)
      setBioValue(bio ?? '')
      setError(null)
    }
  }, [open, name, bio])

  const save = async () => {
    if (!trimmed || saving) return
    setSaving(true)
    try {
      const nextError = await onSave(trimmed)
      setError(nextError)
      if (!nextError && bioValue.trim() !== (bio ?? '').trim()) onSaveBio(bioValue)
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
            <img className="ghost-btn-icon" src={photoIcon} alt="" aria-hidden="true" width={16} height={16} draggable={false} />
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
          maxLength={NICKNAME_MAX}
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

      <div className="field">
        <div className="field-head">
          <label className="field-label" htmlFor="profile-bio">
            한줄 소개
          </label>
          <span className="field-count num">{bioValue.length}/40</span>
        </div>
        <input
          id="profile-bio"
          className="field-input"
          autoComplete="off"
          maxLength={40}
          value={bioValue}
          onChange={(event) => setBioValue(event.target.value)}
          placeholder="어떤 트레이더인지 한 줄로"
        />
      </div>
      <p className="sheet-hint">
        {authed
          ? '닉네임·사진·한줄 소개는 계정과 이 기기에 함께 저장되고, OKX 계정과는 연결되지 않습니다.'
          : '닉네임과 한줄 소개는 이 기기에만 저장되고, OKX 계정과는 연결되지 않습니다.'}
      </p>
    </Sheet>
  )
}
