// @vitest-environment jsdom

/**
 * The real editor library, not a stand-in: its formatting bar stopped redrawing for good once the editor had been
 * read-only, which happens during every action (patches/@milkdown__crepe).
 */

import { CrepeBuilder } from '@milkdown/crepe/builder'
import { topBar } from '@milkdown/crepe/feature/top-bar'
import { afterEach, describe, expect, it } from 'vitest'

const redrawn = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0) })

afterEach(() => { document.body.replaceChildren() })

describe('the formatting bar', () => {
  it('comes back after the editor has been read-only', async () => {
    const root = document.body.appendChild(document.createElement('div'))
    const editor = new CrepeBuilder({ root }).addFeature(topBar)
    await editor.create()
    await redrawn()
    const buttons = (): number => root.querySelectorAll('.milkdown-top-bar button').length
    const before = buttons()
    expect(before).toBeGreaterThan(0)

    editor.setReadonly(true)
    await redrawn()
    expect(buttons()).toBe(0)

    editor.setReadonly(false)
    await redrawn()
    expect(buttons()).toBe(before)
    await editor.destroy()
  })
})
