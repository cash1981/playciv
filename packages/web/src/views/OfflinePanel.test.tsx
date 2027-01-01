// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { OfflinePanel } from './OfflinePanel.js'

vi.mock('../lib/offline.js', () => ({
  offlineSupported: () => true,
  // An update from the start of the page is running, and fails
  downloading: () => true,
  download: async () => Promise.reject(new Error('offline')),
  downloaded: async () => ({ bytes: 1, files: {} }),
  offlineList: async () => ({ bytes: 1, files: {} }),
  removeDownload: async () => undefined,
  installOffer: () => null,
  onInstallOffer: () => () => undefined,
}))

afterEach(cleanup)

describe('the offline panel', () => {
  it('still says ready when an update fails and the earlier download is there', async () => {
    render(<OfflinePanel />)
    expect(await screen.findByText('Ready for offline play.')).toBeTruthy()
    expect(screen.queryByText(/did not finish/)).toBeNull()
  })
})
