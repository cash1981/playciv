// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../lib/api.js'
import { DeviceGames } from './DeviceGames.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the games on this device', () => {
  it('takes the error away once a delete goes through', async () => {
    vi.stubGlobal('Worker', class {})
    vi.stubGlobal('indexedDB', {})
    vi.spyOn(api, 'localGames').mockResolvedValue([{ id: 'one', name: 'Solo', active: false }] as never)
    vi.spyOn(api, 'deleteGame').mockRejectedValueOnce(new Error('busy')).mockResolvedValue(undefined as never)
    render(<DeviceGames playerId="me" onOpenGame={vi.fn()} />)
    const remove = async (): Promise<void> => {
      fireEvent.click(await screen.findByRole('button', { name: 'Delete Solo' }))
      fireEvent.click(screen.getByRole('button', { name: 'Really delete Solo' }))
    }
    await remove()
    expect(await screen.findByText('The game could not be deleted')).toBeTruthy()
    await remove()
    await waitFor(() => expect(screen.queryByText('The game could not be deleted')).toBeNull())
  })
})
