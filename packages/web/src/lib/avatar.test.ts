// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'

import { AVATAR_MAX_BYTES, AVATAR_MAX_SOURCE_BYTES, prepareAvatarFile } from './avatar.js'

function mockImage(dimensions: { width: number; height: number } | 'error'): void {
  class FakeImage {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    naturalWidth = dimensions === 'error' ? 0 : dimensions.width
    naturalHeight = dimensions === 'error' ? 0 : dimensions.height
    set src(_value: string) {
      queueMicrotask(() => {
        if (dimensions === 'error') {
          this.onerror?.()
        } else {
          this.onload?.()
        }
      })
    }
  }
  vi.stubGlobal('Image', FakeImage)
}

function mockCanvas(
  drawImage: ReturnType<typeof vi.fn>,
  toDataURL: (format?: string, quality?: number) => string,
): void {
  const originalCreateElement = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
    if (tagName === 'canvas') {
      return {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage }),
        toDataURL,
      } as unknown as HTMLCanvasElement
    }
    return originalCreateElement(tagName)
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('prepareAvatarFile', () => {
  it('rejects unsupported MIME types, empty files, and files over 5 MB', async () => {
    await expect(
      prepareAvatarFile(new File(['gif'], 'bad.gif', { type: 'image/gif' })),
    ).rejects.toThrow('Please choose a PNG, JPEG or WebP image.')

    await expect(
      prepareAvatarFile(new File([], 'empty.png', { type: 'image/png' })),
    ).rejects.toThrow('The selected image file is empty.')

    const huge = new File([new Uint8Array(AVATAR_MAX_SOURCE_BYTES + 1)], 'huge.png', {
      type: 'image/png',
    })
    await expect(prepareAvatarFile(huge)).rejects.toThrow(
      'Please choose an image that is 5 MB or smaller.',
    )
  })

  it('center-crops landscape images to at most 256×256 and always revokes the object URL', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:fake-landscape')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL })
    mockImage({ width: 800, height: 400 })
    const drawImage = vi.fn()
    mockCanvas(drawImage, () => 'data:image/webp;base64,AAAA')

    const result = await prepareAvatarFile(new File(['png'], 'wide.png', { type: 'image/png' }))
    expect(result).toBe('data:image/webp;base64,AAAA')
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 200, 0, 400, 400, 0, 0, 256, 256)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:fake-landscape')
  })

  it('center-crops portrait images smaller than 256 without upscaling', async () => {
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn().mockReturnValue('blob:fake-portrait'),
      revokeObjectURL,
    })
    mockImage({ width: 120, height: 200 })
    const drawImage = vi.fn()
    mockCanvas(drawImage, () => 'data:image/webp;base64,BBBB')

    await prepareAvatarFile(new File(['png'], 'tall.png', { type: 'image/png' }))
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 40, 120, 120, 0, 0, 120, 120)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:fake-portrait')
  })

  it('falls back to JPEG when WebP is not supported, and steps quality down under 100 KB', async () => {
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn().mockReturnValue('blob:fake-fallback'),
      revokeObjectURL: vi.fn(),
    })
    mockImage({ width: 300, height: 300 })
    const hugeB64 = 'A'.repeat(Math.ceil(((AVATAR_MAX_BYTES + 100) * 4) / 3))
    const calls: [string | undefined, number | undefined][] = []
    mockCanvas(vi.fn(), (format, quality) => {
      calls.push([format, quality])
      if (format === 'image/webp') return 'data:image/png;base64,AAAA'
      return quality === 0.55
        ? 'data:image/jpeg;base64,CCCC'
        : `data:image/jpeg;base64,${hugeB64}`
    })

    const result = await prepareAvatarFile(new File(['jpg'], 'photo.jpg', { type: 'image/jpeg' }))
    expect(result).toBe('data:image/jpeg;base64,CCCC')
    expect(calls).toEqual([
      ['image/webp', 0.85],
      ['image/jpeg', 0.85],
      ['image/jpeg', 0.7],
      ['image/jpeg', 0.55],
    ])
  })

  it('throws when no format/quality fits under 100 KB and revokes object URL on image load error', async () => {
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn().mockReturnValue('blob:fake-too-big'),
      revokeObjectURL,
    })
    mockImage({ width: 300, height: 300 })
    const hugeB64 = 'A'.repeat(Math.ceil(((AVATAR_MAX_BYTES + 100) * 4) / 3))
    mockCanvas(vi.fn(), (format) => `data:${format};base64,${hugeB64}`)

    await expect(
      prepareAvatarFile(new File(['webp'], 'big.webp', { type: 'image/webp' })),
    ).rejects.toThrow('Could not compress this image under 100 KB.')
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:fake-too-big')
  })

  it('revokes object URL when the image fails to load', async () => {
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn().mockReturnValue('blob:fake-broken'),
      revokeObjectURL,
    })
    mockImage('error')
    await expect(
      prepareAvatarFile(new File(['png'], 'broken.png', { type: 'image/png' })),
    ).rejects.toThrow('Could not read the selected image.')
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:fake-broken')
  })
})
