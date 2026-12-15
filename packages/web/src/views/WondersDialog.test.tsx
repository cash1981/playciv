// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { WONDER_ERAS, WONDER_REFERENCE } from '@civ/engine'

import { WondersDialog } from './WondersDialog.js'

afterEach(cleanup)

function namesForEra(era: (typeof WONDER_ERAS)[number]): string[] {
  return WONDER_REFERENCE.filter((wonder) => wonder.type === era).map((wonder) => wonder.name)
}

describe('WondersDialog', () => {
  it('has one tab per era and starts on Ancient with marker culture summary', () => {
    const { container } = render(<WondersDialog onClose={vi.fn()} />)
    const tabs = Array.from(container.querySelectorAll('button.tab'))
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Ancient', 'Medieval', 'Modern'])
    expect(tabs[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('9 wonders in deck · 4 dealt per game · 1 culture on marker')).not.toBeNull()
    expect(screen.getAllByRole('heading', { level: 3 })).toEqual(
      expect.arrayContaining([]),
    )
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(namesForEra('Ancient'))
  })

  it('shows cost, discount, and multi-line effects, including Angkor Wat correction', () => {
    render(<WondersDialog onClose={vi.fn()} />)

    expect(screen.getByText('Cost: 15 hammers (10 with Currency)')).not.toBeNull()
    expect(screen.getByText('Cost: 10 hammers')).not.toBeNull()
    expect(screen.getByText('When you lose a battle, your opponent gains one less loot.')).not.toBeNull()
    expect(screen.getByText('Start of Turn: Build city walls in one of your cities for free.')).not.toBeNull()
    expect(screen.queryByText('Angkor Wat')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Medieval' }))
    expect(screen.getByText('9 wonders in deck · 4 dealt per game · 2 culture on marker')).not.toBeNull()
    expect(screen.getByText('Cost: 20 hammers (15 with Theology)')).not.toBeNull()
    expect(screen.queryByText('Cost: 20 hammers (10 with Theology)')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Modern' }))
    expect(screen.getByText('9 wonders in deck · 4 dealt per game · 3 culture on marker')).not.toBeNull()
    expect(screen.getByText('Your culture hand size is increased by 4.')).not.toBeNull()
    expect(screen.getByText('Start of Turn: Draw two culture events from the deck of your choice.')).not.toBeNull()
  })

  it('shows every wonder across its tabs in print order and nothing else', () => {
    const { container } = render(<WondersDialog onClose={vi.fn()} />)
    const shown: string[] = []
    for (const tab of Array.from(container.querySelectorAll('button.tab'))) {
      fireEvent.click(tab)
      for (const heading of screen.getAllByRole('heading', { level: 3 })) {
        shown.push(heading.textContent ?? '')
      }
    }
    expect(shown).toEqual(WONDER_REFERENCE.map((wonder) => wonder.name))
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
          {open && <WondersDialog returnFocusTo={openerRef} onClose={() => setOpen(false)} />}
        </>
      )
    }

    render(<Host />)
    const opener = screen.getByRole('button', { name: 'Open' })
    fireEvent.click(opener)
    expect(screen.getByRole('dialog', { name: 'Wonders' })).not.toBeNull()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})
