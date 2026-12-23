/**
 * Avatar image validation and decoding (issue #124).
 *
 * Uses `atob` and `Uint8Array` so it runs identically on Node 24 and
 * Cloudflare Workers.
 */

export const AVATAR_MAX_BYTES = 100 * 1024

const AVATAR_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
export type AvatarContentType = (typeof AVATAR_CONTENT_TYPES)[number]

const DATA_URL_PATTERN = new RegExp(
  `^data:(${AVATAR_CONTENT_TYPES.map((type) => type.replace('/', '\\/')).join('|')});base64,([A-Za-z0-9+/]+=*)$`,
)

export function decodeBase64(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function matchesMagicBytes(contentType: AvatarContentType, bytes: Uint8Array): boolean {
  if (contentType === 'image/png') {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    )
  }
  if (contentType === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  }
  return (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
}

export type ParsedAvatar =
  | {
      readonly ok: true
      readonly contentType: AvatarContentType
      readonly data: string
    }
  | { readonly ok: false; readonly message: string }

export function parseAvatarDataUrl(dataUrl: string): ParsedAvatar {
  const match = DATA_URL_PATTERN.exec(dataUrl)
  if (match === null) {
    return { ok: false, message: 'Avatar must be a base64 PNG, JPEG or WebP data URL' }
  }
  const contentType = match[1] as AvatarContentType
  const b64 = match[2]
  if (b64 === undefined) {
    return { ok: false, message: 'Avatar must be a base64 PNG, JPEG or WebP data URL' }
  }
  // Reject clearly oversized payloads before allocating the decoded buffer.
  if (Math.floor((b64.length * 3) / 4) > AVATAR_MAX_BYTES + 3) {
    return { ok: false, message: 'Avatar must be at most 100 KB' }
  }

  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = decodeBase64(b64)
  } catch {
    return { ok: false, message: 'Avatar data is not valid base64' }
  }
  if (bytes.byteLength === 0) {
    return { ok: false, message: 'Avatar data is empty' }
  }
  if (bytes.byteLength > AVATAR_MAX_BYTES) {
    return { ok: false, message: 'Avatar must be at most 100 KB' }
  }
  if (!matchesMagicBytes(contentType, bytes)) {
    return { ok: false, message: 'Avatar image bytes do not match its declared type' }
  }
  return { ok: true, contentType, data: b64 }
}
