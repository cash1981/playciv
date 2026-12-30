// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { I18nProvider } from '../i18n/index.js'
import { ChoiceDialog } from './ChoiceDialog.js'

afterEach(cleanup)

describe('the Tab trap of a choice dialog', () => {
  it('wraps Shift+Tab from the first enabled control to the last, ignoring a disabled control that has a tabindex', () => {
    render(
      <ChoiceDialog title="Pick" okLabel="OK" onOk={() => undefined} onCancel={() => undefined}>
        <button type="button" tabIndex={0} disabled>
          Disabled first
        </button>
        <button type="button">First</button>
      </ChoiceDialog>,
    )
    const first = screen.getByRole('button', { name: 'First' })
    first.focus()
    // A disabled control cannot take focus, so it must not be taken for the first stop: First is, and Shift+Tab from it wraps to OK
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'OK' }))
  })

  it('takes focus itself when nothing inside can, so Tab and Escape work from inside', () => {
    render(
      <ChoiceDialog title="Pick" okLabel="OK" okDisabled onOk={() => undefined} onCancel={() => undefined}>
        <p>Loading</p>
      </ChoiceDialog>,
    )
    expect(document.activeElement).toBe(screen.getByRole('dialog'))
  })

  it('keeps Shift+Tab inside when the dialog itself holds focus, and sends Tab to the first control', () => {
    render(
      <ChoiceDialog title="Pick" okLabel="OK" okDisabled onOk={() => undefined} onCancel={() => undefined}>
        <p>Loading</p>
      </ChoiceDialog>,
    )
    const dialog = screen.getByRole('dialog')
    expect(document.activeElement).toBe(dialog)
    // Shift+Tab from the dialog would leave it for the page behind: it wraps to the last control, Cancel
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
    dialog.focus()
    fireEvent.keyDown(dialog, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
  })

  it('uses the translated default OK and Cancel labels when okLabel is omitted', () => {
    const { rerender } = render(
      <ChoiceDialog title="Pick" onOk={() => undefined} onCancel={() => undefined}>
        <p>Body</p>
      </ChoiceDialog>,
    )
    expect(screen.getByRole('button', { name: 'OK' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()

    rerender(
      <I18nProvider
        locale="ru"
        messages={{ 'General.Button.Ok': 'Хорошо', 'General.Button.Cancel': 'Отмена' }}
      >
        <ChoiceDialog title="Pick" onOk={() => undefined} onCancel={() => undefined}>
          <p>Body</p>
        </ChoiceDialog>
      </I18nProvider>,
    )
    expect(screen.getByRole('button', { name: 'Хорошо' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Отмена' })).toBeTruthy()
  })
})
