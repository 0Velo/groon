/**
 * Chat image preparation: validate, then shrink big photos on a canvas so
 * uploads (and the localStorage fallback) stay small. No extra deps.
 */

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_EDGE = 1600
const KEEP_ORIGINAL_BYTES = 1.5 * 1024 * 1024

export interface PreparedImage {
  blob: Blob
  /** Data URL for instant preview / local-mode storage. */
  dataUrl: string
  /** File extension matching blob.type, e.g. "jpg". */
  ext: string
  name: string
}

export type ImageError = 'TYPE' | 'SIZE' | 'DECODE'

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

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('DECODE'))
    reader.readAsDataURL(blob)
  })
}

function extFor(type: string): string {
  if (type === 'image/png') return 'png'
  if (type === 'image/webp') return 'webp'
  if (type === 'image/gif') return 'gif'
  return 'jpg'
}

/**
 * Validates type/size and returns an upload-ready blob. Animated GIFs and
 * already-small images pass through untouched; larger photos are resized to
 * at most 1600px on the long edge and re-encoded as JPEG.
 */
export async function prepareChatImage(file: File): Promise<PreparedImage> {
  if (!file.type.startsWith('image/')) throw new Error('TYPE' satisfies ImageError)
  if (file.size > MAX_IMAGE_BYTES) throw new Error('SIZE' satisfies ImageError)

  const image = await loadImage(file).catch(() => {
    throw new Error('DECODE' satisfies ImageError)
  })
  const { naturalWidth: width, naturalHeight: height } = image
  if (!width || !height) throw new Error('DECODE' satisfies ImageError)

  const fits = Math.max(width, height) <= MAX_EDGE
  if (file.type === 'image/gif' || (fits && file.size <= KEEP_ORIGINAL_BYTES)) {
    return { blob: file, dataUrl: await blobToDataUrl(file), ext: extFor(file.type), name: file.name }
  }

  const scale = Math.min(1, MAX_EDGE / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('DECODE' satisfies ImageError)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  // JPEG has no alpha; paint the app background behind transparent PNGs.
  context.fillStyle = '#000000'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82))
  if (!blob) throw new Error('DECODE' satisfies ImageError)
  if (blob.size > MAX_IMAGE_BYTES) throw new Error('SIZE' satisfies ImageError)
  return { blob, dataUrl: await blobToDataUrl(blob), ext: 'jpg', name: file.name }
}
