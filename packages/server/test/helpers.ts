/**
 * A small `fastify.inject`-shaped wrapper around `app.request`, so the tests
 * read the same as before the Hono migration.
 */

import { START_PLAYER_ID } from '@civ/engine'

import type { App } from '../src/app.js'
import type { JsonFileRepository } from '../src/store/json-file.js'

export interface InjectOptions {
  readonly method?: string
  readonly url: string
  readonly headers?: Record<string, string>
  readonly payload?: unknown
}

export interface InjectResponse {
  readonly status: number
  readonly body: string
  json<T = unknown>(): Promise<T>
  text(): Promise<string>
}

export async function inject(app: App, opts: InjectOptions): Promise<InjectResponse> {
  const init: RequestInit = {
    method: opts.method ?? 'GET',
    headers: {
      ...(opts.payload !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(opts.headers ?? {}),
    },
  }
  if (opts.payload !== undefined) {
    init.body = JSON.stringify(opts.payload)
  }

  const res = await app.request(opts.url, init)
  const body = await res.clone().text()
  return {
    status: res.status,
    body,
    json: async <T = unknown>(): Promise<T> => JSON.parse(body) as T,
    text: async () => body,
  }
}

export const bearer = (token: string): Record<string, string> => ({
  authorization: `Bearer ${token}`,
})

/**
 * Takes the start player marker, which a new game now has in seat 1's area, back off the stored board
 * and out of its history. For the board tests that start from an empty board and count pieces or
 * history entries; the marker itself is covered by `chat-orders-turns.test.ts` and the engine tests.
 */
export async function dropStartMarker(repo: JsonFileRepository, gameId: string): Promise<void> {
  const state = await repo.findGame(gameId)
  if (state === undefined) throw new Error(`no game ${gameId}`)
  const isMarker = (piece: { readonly assetId: string }): boolean => piece.assetId === START_PLAYER_ID
  await repo.saveGame({
    ...state,
    board: {
      ...state.board,
      pieces: state.board.pieces.filter((piece) => !isMarker(piece)),
      history: state.board.history.filter(
        (entry) => !(entry.change.kind === 'place' && isMarker(entry.change.piece)),
      ),
    },
  })
}
