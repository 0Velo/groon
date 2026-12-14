import { useCallback, useEffect, useMemo, useState } from 'react'
import { saveAvatar, readAvatar, clearAvatar, type AvatarResult } from '../lib/avatar'

interface AvatarState {
  photo: string | null
  setFromFile: (file: File) => Promise<AvatarResult>
  remove: () => void
}

/** Photo of the signed-in account; none while signed out. */
export function useAvatar(owner: string | null): AvatarState {
  const [photo, setPhoto] = useState<string | null>(() => (owner ? readAvatar(owner) : null))

  useEffect(() => {
    setPhoto(owner ? readAvatar(owner) : null)
  }, [owner])

  const setFromFile = useCallback(
    async (file: File) => {
      if (!owner) return { error: 'TYPE' } as AvatarResult
      const result = await saveAvatar(owner, file)
      if (result.photo) setPhoto(result.photo)
      return result
    },
    [owner],
  )

  const remove = useCallback(() => {
    if (owner) clearAvatar(owner)
    setPhoto(null)
  }, [owner])

  return useMemo(() => ({ photo, setFromFile, remove }), [photo, setFromFile, remove])
}
