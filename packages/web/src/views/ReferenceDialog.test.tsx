// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ReferenceDialog } from './ReferenceDialog.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ReferenceDialog focus (issue #296)', () => {
  it('moves focus without scrolling on open and on close', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    const opener = { current: document.createElement('button') }
    document.body.append(opener.current)
    const { unmount } = render(
      <ReferenceDialog titleId="t" title="Reference" onClose={() => {}} returnFocusTo={opener}>
        <p>body</p>
      </ReferenceDialog>,
    )
    fireEvent.keyDown(document, { key: 'Tab' })
    unmount()
    const ours = focus.mock.contexts.flatMap((context, index) =>
      context === opener.current || (context as HTMLElement).textContent === 'Close'
        ? [focus.mock.calls[index]]
        : [],
    )
    expect(focus.mock.contexts).toContain(opener.current)
    expect(ours.length).toBeGreaterThanOrEqual(2)
    for (const call of ours) expect(call?.[0]).toEqual({ preventScroll: true })
  })

  it('returns focus to the control that opened it, not the shared ref', () => {
    const opener = document.createElement('button')
    const other = { current: document.createElement('button') }
    document.body.append(opener, other.current)
    opener.focus()
    const { unmount } = render(
      <ReferenceDialog titleId="t" title="Reference" onClose={() => {}} returnFocusTo={other}>
        <p>body</p>
      </ReferenceDialog>,
    )
    unmount()
    expect(document.activeElement).toBe(opener)
  })

  it('focuses initialFocus when provided and falls back to Close otherwise', () => {
    const inputRef = { current: null as HTMLInputElement | null }
    const first = render(
      <ReferenceDialog titleId="t1" title="Reference" onClose={() => {}} initialFocus={inputRef}>
        <input ref={(element) => { inputRef.current = element }} aria-label="First field" />
      </ReferenceDialog>,
    )
    expect(document.activeElement).toBe(screen.getByLabelText('First field'))
    first.unmount()

    render(
      <ReferenceDialog titleId="t2" title="Reference" onClose={() => {}}>
        <button type="button">Inside</button>
      </ReferenceDialog>,
    )
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
  })

  it('closes on backdrop click but not on a click inside the dialog', () => {
    const onClose = vi.fn()
    render(
      <ReferenceDialog titleId="t" title="Reference" onClose={onClose}>
        <button type="button">Inside</button>
      </ReferenceDialog>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Inside' }))
    expect(onClose).not.toHaveBeenCalled()

    const backdrop = document.querySelector('.reference-backdrop') as HTMLElement
    fireEvent.click(backdrop)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('wraps Tab and Shift+Tab inside the dialog and pulls focus back when outside', () => {
    render(
      <ReferenceDialog titleId="t" title="Reference" onClose={() => {}}>
        <button type="button">Middle</button>
        <button type="button">Last</button>
      </ReferenceDialog>,
    )
    const closeButton = screen.getByRole('button', { name: 'Close' })
    const lastButton = screen.getByRole('button', { name: 'Last' })

    lastButton.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(closeButton)

    closeButton.focus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(lastButton)

    // Simulate focus dropping to document.body (e.g. an inner control unmounted).
    lastButton.blur()
    expect(document.activeElement).toBe(document.body)
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(closeButton)

    closeButton.blur()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(lastButton)
  })

  it('does not steal Tab focus from a nested dialog stacked on top of it', () => {
    render(
      <>
        <ReferenceDialog titleId="t" title="Reference" onClose={() => {}}>
          <button type="button">Underneath</button>
        </ReferenceDialog>
        <div role="dialog" aria-modal="true">
          <button type="button">Nested</button>
        </div>
      </>,
    )
    const nested = screen.getByRole('button', { name: 'Nested' })
    nested.focus()
    fireEvent.keyDown(nested, { key: 'Tab' })
    expect(document.activeElement).toBe(nested)
  })
})
