/**
 * Profile photos, kept on this device only.
 * A picked image is centre-cropped, drawn to a 160x160 canvas and stored as a
 * compact JPEG data URL, so localStorage never holds a multi-megabyte photo.
 */

const AVATARS_KEY = 'tcapp.avatars.v1'
const SIZE = 160
const MAX_BYTES = 8 * 1024 * 1024

export type AvatarError = 'TYPE' | 'SIZE' | 'DECODE' | 'STORAGE'

export interface AvatarResult {
  photo?: string
  error?: AvatarError
}

type PhotoMap = Record<string, string>

function readMap(): PhotoMap {
  try {
    const raw = localStorage.getItem(AVATARS_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const map: PhotoMap = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string' && value.startsWith('data:image/')) map[key] = value
    }
    return map
  } catch {
    return {}
  }
}

function writeMap(map: PhotoMap): boolean {
  try {
    localStorage.setItem(AVATARS_KEY, JSON.stringify(map))
    return true
  } catch {
    return false
  }
}

export function readAvatar(owner: string): string | null {
  return readMap()[owner] ?? null
}

export function clearAvatar(owner: string): void {
  const map = readMap()
  if (!(owner in map)) return
  delete map[owner]
  writeMap(map)
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('DECODE'))
    }
    image.src = url
  })
}

/** Centre-crops the image to a square and returns a 160x160 JPEG data URL. */
export function makeAvatarDataUrl(file: File): Promise<string> {
  return loadImage(file)
    .catch(() => {
      throw new Error('DECODE')
    })
    .then((image) => {
      const side = Math.min(image.naturalWidth, image.naturalHeight)
      if (!side) throw new Error('DECODE')
      const canvas = document.createElement('canvas')
      canvas.width = SIZE
      canvas.height = SIZE
      const context = canvas.getContext('2d')
      if (!context) throw new Error('DECODE')
      context.imageSmoothingEnabled = true
      context.imageSmoothingQuality = 'high'
      context.drawImage(
        image,
        (image.naturalWidth - side) / 2,
        (image.naturalHeight - side) / 2,
        side,
        side,
        0,
        0,
        SIZE,
        SIZE,
      )
      return canvas.toDataURL('image/jpeg', 0.82)
    })
}

export async function saveAvatar(owner: string, file: File): Promise<AvatarResult> {
  if (!file.type.startsWith('image/')) return { error: 'TYPE' }
  if (file.size > MAX_BYTES) return { error: 'SIZE' }
  let photo: string
  try {
    photo = await makeAvatarDataUrl(file)
  } catch {
    return { error: 'DECODE' }
  }
  const map = { ...readMap(), [owner]: photo }
  if (!writeMap(map)) return { error: 'STORAGE' }
  return { photo }
}
