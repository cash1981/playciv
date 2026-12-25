/**
 * Client-side avatar preparation (issue #124): validates type and source size,
 * center-crops to a square up to 256×256, and encodes under 100 KB.
 */

export const DEFAULT_AVATAR_URL = '/items/Spy.png'

/** Switches a broken avatar `<img>` back to the default without looping. */
export function fallbackToDefaultAvatar(event: { currentTarget: HTMLImageElement }): void {
  if (!event.currentTarget.src.endsWith(DEFAULT_AVATAR_URL)) {
    event.currentTarget.src = DEFAULT_AVATAR_URL
  }
}

export const AVATAR_SIZE_PX = 256
export const AVATAR_MAX_BYTES = 100 * 1024
export const AVATAR_MAX_SOURCE_BYTES = 5 * 1024 * 1024
export const AVATAR_ACCEPT = 'image/png,image/jpeg,image/webp'

const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const QUALITIES = [0.85, 0.7, 0.55] as const

function decodedSize(dataUrl: string): number {
  const comma = dataUrl.indexOf(',')
  if (comma === -1) return Number.POSITIVE_INFINITY
  const b64 = dataUrl.slice(comma + 1)
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0
  return Math.floor((b64.length * 3) / 4) - padding
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not read the selected image.'))
    img.src = url
  })
}

export async function prepareAvatarFile(file: File): Promise<string> {
  if (!ALLOWED_TYPES.has(file.type)) {
    throw new Error('Please choose a PNG, JPEG or WebP image.')
  }
  if (file.size <= 0) {
    throw new Error('The selected image file is empty.')
  }
  if (file.size > AVATAR_MAX_SOURCE_BYTES) {
    throw new Error('Please choose an image that is 5 MB or smaller.')
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await loadImage(objectUrl)
    const side = Math.min(img.naturalWidth, img.naturalHeight)
    if (side <= 0) {
      throw new Error('Could not read the selected image.')
    }
    const target = Math.min(AVATAR_SIZE_PX, side)
    const sx = Math.floor((img.naturalWidth - side) / 2)
    const sy = Math.floor((img.naturalHeight - side) / 2)

    const canvas = document.createElement('canvas')
    canvas.width = target
    canvas.height = target
    const context = canvas.getContext('2d')
    if (context === null) {
      throw new Error('Your browser cannot process images here.')
    }
    context.drawImage(img, sx, sy, side, side, 0, 0, target, target)

    // Prefer WebP when the browser actually encodes WebP; otherwise fall back to JPEG.
    const formats: readonly ('image/webp' | 'image/jpeg')[] = ['image/webp', 'image/jpeg']
    for (const format of formats) {
      for (const quality of QUALITIES) {
        const dataUrl = canvas.toDataURL(format, quality)
        if (!dataUrl.startsWith(`data:${format};base64,`)) break
        if (decodedSize(dataUrl) <= AVATAR_MAX_BYTES) return dataUrl
      }
    }

    throw new Error('Could not compress this image under 100 KB. Please choose a simpler image.')
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
