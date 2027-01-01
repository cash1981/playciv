/** The worker that holds the games on this device. */

import { LocalServer } from './localServer.js'
import type { LocalRequest } from './localServer.js'
import { indexedDbStorage } from './storage.js'

const server = new LocalServer(indexedDbStorage())

self.addEventListener('message', (event: MessageEvent<{ readonly call: number; readonly request: LocalRequest }>) => {
  const { call, request } = event.data
  void server.handle(request).then((response) => self.postMessage({ call, response }))
})
