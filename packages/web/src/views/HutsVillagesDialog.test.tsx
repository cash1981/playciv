// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CITY_STATE_REFERENCE, HUT_REFERENCE, VILLAGE_REFERENCE } from '@civ/engine'

import { HutsVillagesDialog } from './HutsVillagesDialog.js'

afterEach(cleanup)

function cardFor(name: string): HTMLElement {
  const heading = screen.getByRole('heading', { level: 3, name })
  const card = heading.closest('article.reference-card')
  if (!(card instanceof HTMLElement)) throw new Error(`No reference card found for "${name}"`)
  return card
}

function imageOf(card: HTMLElement): HTMLImageElement {
  const img = card.querySelector('img')
  if (!(img instanceof HTMLImageElement)) throw new Error('Expected token image inside reference card')
  return img
}

describe('HutsVillagesDialog', () => {
  it('has three tabs and starts on Huts with deck totals, decorative token images and descriptions', () => {
    const { container } = render(<HutsVillagesDialog onClose={vi.fn()} />)
    const tabs = Array.from(container.querySelectorAll('button.tab'))
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Huts', 'Villages', 'City-states'])
    expect(tabs[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(tabs[1]?.getAttribute('aria-pressed')).toBe('false')
    expect(tabs[2]?.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByText(/35 tokens in deck \(10 unique\)/)).not.toBeNull()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(
      HUT_REFERENCE.map((token) => token.name),
    )

    const cityStateCard = cardFor('City-state')
    const cityStateImg = imageOf(cityStateCard)
    expect(cityStateImg.getAttribute('src')).toBe('/items/City-state.png')
    expect(cityStateImg.getAttribute('alt')).toBe('')
    expect(cityStateImg.classList.contains('reference-card-image--token')).toBe(true)
    expect(within(cityStateCard).getByText('2 copies in deck')).not.toBeNull()

    const nativeArtCard = cardFor('Native Art (3)')
    expect(within(nativeArtCard).getByText('1 copy in deck')).not.toBeNull()

    const teacher = HUT_REFERENCE.find((token) => token.name === 'Teacher')
    expect(teacher).toBeDefined()
    expect(within(cardFor('Teacher')).getByText(teacher!.description)).not.toBeNull()
  })

  it('switches to Villages and shows village tokens, counts, images and descriptions', () => {
    const { container } = render(<HutsVillagesDialog onClose={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Villages' }))
    const tabs = Array.from(container.querySelectorAll('button.tab'))
    expect(tabs[0]?.getAttribute('aria-pressed')).toBe('false')
    expect(tabs[1]?.getAttribute('aria-pressed')).toBe('true')
    expect(tabs[2]?.getAttribute('aria-pressed')).toBe('false')

    expect(screen.getByText(/20 tokens in deck \(8 unique\)/)).not.toBeNull()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(
      VILLAGE_REFERENCE.map((token) => token.name),
    )

    const workers = VILLAGE_REFERENCE.find((token) => token.name === 'Friendly Workers')
    expect(workers).toBeDefined()
    const workersCard = cardFor('Friendly Workers')
    expect(imageOf(workersCard).getAttribute('src')).toBe('/items/FriendlyWorkers.png')
    expect(within(workersCard).getByText('1 copy in deck')).not.toBeNull()
    expect(within(workersCard).getByText(workers!.description)).not.toBeNull()

    expect(imageOf(cardFor('Wealth')).getAttribute('src')).toBe('/items/Wealth.png')
    expect(imageOf(cardFor('Great person')).getAttribute('src')).toBe('/items/Greatperson.png')
    expect(screen.queryByRole('heading', { level: 3, name: 'Teacher' })).toBeNull()
  })

  it('switches to City-states and shows all 5 tiles with artwork and adjacency rule', () => {
    const { container } = render(<HutsVillagesDialog onClose={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'City-states' }))
    const tabs = Array.from(container.querySelectorAll('button.tab'))
    expect(tabs[0]?.getAttribute('aria-pressed')).toBe('false')
    expect(tabs[1]?.getAttribute('aria-pressed')).toBe('false')
    expect(tabs[2]?.getAttribute('aria-pressed')).toBe('true')

    expect(screen.getByText(/5 tiles in deck\./)).not.toBeNull()
    expect(screen.getByText(/cities cannot be built adjacent to a city-state/)).not.toBeNull()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(
      CITY_STATE_REFERENCE.map((cs) => cs.name),
    )
    expect(screen.queryByRole('heading', { level: 3, name: 'Friendly Workers' })).toBeNull()

    for (const cs of CITY_STATE_REFERENCE) {
      const img = imageOf(cardFor(cs.name))
      expect(img.getAttribute('src')).toBe(`/items/${cs.image}`)
      expect(img.getAttribute('alt')).toBe('')
      expect(img.classList.contains('reference-card-image--token')).toBe(true)
    }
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
          {open && <HutsVillagesDialog returnFocusTo={openerRef} onClose={() => setOpen(false)} />}
        </>
      )
    }

    render(<Host />)
    const opener = screen.getByRole('button', { name: 'Open' })
    fireEvent.click(opener)
    expect(screen.getByRole('dialog', { name: 'Huts & villages' })).not.toBeNull()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})
