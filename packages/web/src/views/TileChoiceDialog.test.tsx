// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TileChoiceDialog } from './TileChoiceDialog.js'

afterEach(cleanup)

it('keeps the choice and orientation when dismissed, then confirms exactly one tile', () => {
  const choose = vi.fn()
  render(<TileChoiceDialog offer={{ offerId: 12, assets: ['tiles/tile05', 'tiles/tile13'], square: 'E2', rotation: 90 }}
    busy={false} onChoose={choose} />)
  const place = () => screen.getByRole('button', { name: 'Place tile' }) as HTMLButtonElement
  expect(place().disabled).toBe(true)
  const second = screen.getByRole('button', { name: 'Tile 13' })
  expect(second.querySelector('img')?.style.transform).toBe('rotate(90deg)')
  fireEvent.click(second)
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(choose).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /Resume tile choice/ }))
  fireEvent.click(place())
  expect(choose).toHaveBeenCalledExactlyOnceWith(12, 1)
})
