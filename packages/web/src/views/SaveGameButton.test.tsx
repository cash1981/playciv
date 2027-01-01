// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../lib/api.js'
import { SaveGameButton } from './SaveGameButton.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('saving a game on this device', () => {
  it('saves the game under its id', async () => {
    vi.spyOn(api, 'exportLocalGame').mockResolvedValue('{}')
    const revoke = vi.fn()
    Object.assign(URL, { createObjectURL: () => 'blob:game', revokeObjectURL: revoke })
    const names: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      // On the page when clicked, and its address still good: the download may start later
      if (this.isConnected && revoke.mock.calls.length === 0) names.push(this.download)
    })
    render(<SaveGameButton gameId="abc" />)
    fireEvent.click(screen.getByRole('button'))
    expect(await screen.findByText('Saved')).toBeTruthy()
    expect(names).toEqual(['playciv-abc.json'])
  })

  it('says so when the game cannot be read', async () => {
    vi.spyOn(api, 'exportLocalGame').mockRejectedValue(new Error('gone'))
    render(<SaveGameButton gameId="abc" />)
    fireEvent.click(screen.getByRole('button'))
    expect(await screen.findByText('Could not save')).toBeTruthy()
  })
})
