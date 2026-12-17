// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CULTURE_EVENT_REFERENCE } from '@civ/engine'

import { CultureCardsDialog } from './CultureCardsDialog.js'

afterEach(cleanup)

function namesForStage(stage: 1 | 2 | 3): string[] {
  return CULTURE_EVENT_REFERENCE.filter((card) => card.stage === stage).map((card) => card.name)
}

describe('CultureCardsDialog', () => {
  it('has one tab per stage and starts on Culture I with deck totals', () => {
    const { container } = render(<CultureCardsDialog onClose={vi.fn()} />)
    const tabs = Array.from(container.querySelectorAll('button.tab'))
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Culture I', 'Culture II', 'Culture III'])
    expect(tabs[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('27 cards in deck (13 unique)')).not.toBeNull()
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(13)
  })

  it('shows copy counts and descriptions for the active stage only', () => {
    render(<CultureCardsDialog onClose={vi.fn()} />)

    const gift = CULTURE_EVENT_REFERENCE.find((c) => c.stage === 1 && c.name === 'A Gift from Afar')
    expect(screen.getByText('A Gift from Afar')).not.toBeNull()
    expect(screen.getAllByText('3 copies in deck').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('1 copy in deck').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText(gift?.description ?? 'missing')).not.toBeNull()
    expect(screen.queryByText('Jousting Tourney')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Culture II' }))
    expect(screen.getByText('25 cards in deck (14 unique)')).not.toBeNull()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(namesForStage(2))
    expect(screen.queryByText('A Gift from Afar')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Culture III' }))
    expect(screen.getByText('17 cards in deck (11 unique)')).not.toBeNull()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(namesForStage(3))
  })

  it('shows every unique card across its tabs in print order and nothing else', () => {
    const { container } = render(<CultureCardsDialog onClose={vi.fn()} />)
    const shown: string[] = []
    for (const tab of Array.from(container.querySelectorAll('button.tab'))) {
      fireEvent.click(tab)
      for (const heading of screen.getAllByRole('heading', { level: 3 })) {
        shown.push(heading.textContent ?? '')
      }
    }
    expect(shown).toEqual(CULTURE_EVENT_REFERENCE.map((card) => card.name))
  })

  it('closes on Escape and returns focus to the opener', () => {
    function Host(): React.JSX.Element {
      const [open, setOpen] = useState(false)
      const openerRef = useRef<HTMLButtonElement>(null)
      return (
        <>
          <button ref={openerRef} onClick={() => setOpen(true)}>
            Open
          </button>
          {open && <CultureCardsDialog returnFocusTo={openerRef} onClose={() => setOpen(false)} />}
        </>
      )
    }

    render(<Host />)
    const opener = screen.getByRole('button', { name: 'Open' })
    fireEvent.click(opener)
    expect(screen.getByRole('dialog', { name: 'Culture cards' })).not.toBeNull()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})
