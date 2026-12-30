/**
 * The games played on this device (issue #506): the server's own app, one repository for each game, saved after every request
 * that changes something. It runs in a worker (`worker.ts`), so the computer's thinking does not stop the page.
 */

import { JsonFileRepository, createApp } from '@civ/server/local'
import type { App } from '@civ/server/local'

/** Who is playing: the signed-in player, as the game is to know them. */
export interface LocalPlayer {
  readonly id: string
  readonly username: string
}

export interface LocalRequest {
  readonly method: string
  /** The path and query, as the hosted server takes it. */
  readonly path: string
  readonly body?: unknown
  readonly player: LocalPlayer
}

export interface LocalResponse {
  readonly status: number
  readonly text: string
}

/** One saved game. `version` goes up with every save, so two open tabs cannot write over each other unseen. */
export interface SavedGame {
  readonly id: string
  readonly playerId: string
  readonly version: number
  /** The game as the list shows it, as the server's own list gives it. */
  readonly summary: unknown
  readonly data: string
}

export interface GameStorage {
  get: (id: string) => Promise<SavedGame | undefined>
  /** Saves `game` if what is stored is still of version `game.version - 1`; `false` when somebody else saved in between. */
  put: (game: SavedGame) => Promise<boolean>
  all: () => Promise<readonly SavedGame[]>
  delete: (id: string) => Promise<void>
}

interface Loaded {
  readonly app: App
  readonly repo: JsonFileRepository
  version: number
}

const failed = (status: number, error: string, message: string): LocalResponse => ({ status, text: JSON.stringify({ error, message }) })
const ok = (status: number, body?: unknown): LocalResponse => ({ status, text: body === undefined ? '' : JSON.stringify(body) })

/** Nothing is signed on the device: the token is the player's id, and only this worker reads it. */
const tokens = {
  sign: (playerId: string): string => playerId,
  verify: (token: string) => ({ playerId: token, expiresAt: Number.MAX_SAFE_INTEGER, v: 0 }),
}

function open(data?: string): { readonly app: App; readonly repo: JsonFileRepository } {
  const repo = new JsonFileRepository({ filePath: null })
  if (data !== undefined) repo.restore(data)
  return { repo, app: createApp({ repo, tokenSecret: 'on-this-device', tokens }) }
}

/** Puts the hosted site's catalog of house rules in place of the one the repository starts with. */
function useCatalog(repo: JsonFileRepository, catalog: readonly Record<string, unknown>[]): void {
  const snapshot = JSON.parse(repo.serialize()) as Record<string, unknown>
  repo.restore(JSON.stringify({ ...snapshot, houseRuleCatalog: catalog.map((rule, position) => ({ ...rule, enabled: true, position: position + 1 })) }))
}

/** The server's app answers nobody it does not know. */
async function addPlayer(repo: JsonFileRepository, player: LocalPlayer): Promise<void> {
  await repo.createPlayer({
    id: player.id,
    username: player.username,
    email: null,
    passwordHash: '',
    disableEmail: true,
    role: 'user',
    disabled: false,
    createdAt: new Date().toISOString(),
  } as Parameters<JsonFileRepository['createPlayer']>[0])
}

async function send(app: App, { method, path, body, player }: LocalRequest): Promise<LocalResponse> {
  const response = await app.request(path, {
    method,
    headers: { authorization: `Bearer ${player.id}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: response.status, text: await response.text() }
}

export class LocalServer {
  private readonly loaded = new Map<string, Loaded>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly storage: GameStorage) {}

  /** One request at a time: a move of the computer and one of the player never run into each other. */
  handle(request: LocalRequest): Promise<LocalResponse> {
    const answer = this.queue.then(() => this.answer(request)).catch((error: unknown) => {
      console.error(error)
      this.loaded.clear()
      return failed(507, 'STORAGE_FAILED', 'This browser could not read or save the game. Check that it has room and allows site data.')
    })
    this.queue = answer
    return answer
  }

  private async answer(request: LocalRequest): Promise<LocalResponse> {
    const { method, path, player } = request
    const route = path.split('?')[0]!
    if (route === '/api/games' && method === 'GET') {
      const games = await this.storage.all()
      return ok(200, games.filter((game) => game.playerId === player.id).map((game) => game.summary))
    }
    if (route === '/api/games' && method === 'POST') return this.create(request)
    // The pieces of the board are the same for every game, and asked for when there is no server to say
    if (route === '/api/board/assets' && method === 'GET') {
      const { app, repo } = open()
      await addPlayer(repo, player)
      return send(app, request)
    }

    const id = decodeURIComponent(/^\/api\/games\/([^/]+)/.exec(route)?.[1] ?? '')
    const saved = await this.storage.get(id)
    if (saved === undefined || saved.playerId !== player.id) return failed(404, 'GAME_NOT_FOUND', 'This game is not saved on this device')
    // The whole game as it is saved, to hand to someone who is to look at it (`SaveGameButton`)
    if (route.endsWith('/export') && method === 'GET') return { status: 200, text: saved.data }
    if (route.endsWith('/delete') && method === 'POST') {
      await this.storage.delete(id)
      this.loaded.delete(id)
      return ok(204)
    }

    let game = this.loaded.get(id)
    if (game?.version !== saved.version) {
      game = { ...open(saved.data), version: saved.version }
      this.loaded.set(id, game)
    }
    const response = await send(game.app, request)
    // Something broke half way: what is in memory is not to be trusted, and what is saved is
    if (response.status >= 500) this.loaded.delete(id)
    if (method === 'GET' || response.status >= 300) return response
    const next = await this.save(game.repo, id, player, saved.version + 1)
    if (next === undefined) {
      this.loaded.delete(id)
      return failed(409, 'CONFLICT', 'The game was changed in another tab')
    }
    game.version = next.version
    return response
  }

  /** The new game and its record, or `undefined` when another save came first. */
  private async save(repo: JsonFileRepository, id: string, player: LocalPlayer, version: number): Promise<SavedGame | undefined> {
    const app = createApp({ repo, tokenSecret: 'on-this-device', tokens })
    const list = await send(app, { method: 'GET', path: '/api/games', player })
    const summary = (JSON.parse(list.text) as readonly { readonly id: string }[]).find((game) => game.id === id)
    const saved: SavedGame = { id, playerId: player.id, version, summary, data: repo.serialize() }
    return (await this.storage.put(saved)) ? saved : undefined
  }

  private async create(request: LocalRequest): Promise<LocalResponse> {
    const { player } = request
    const { catalog, ...asked } = request.body as Record<string, unknown>
    const { app, repo } = open()
    if (Array.isArray(catalog)) useCatalog(repo, catalog as readonly Record<string, unknown>[])
    await addPlayer(repo, player)
    // Only a game against the computer can be played with nobody else
    const body = { ...asked, vsComputer: true }
    const response = await send(app, { ...request, body })
    if (response.status >= 300) return response
    const { id } = JSON.parse(response.text) as { readonly id: string }
    const saved = await this.save(repo, id, player, 1)
    if (saved === undefined) return failed(409, 'CONFLICT', 'The game was already saved')
    this.loaded.set(id, { app, repo, version: 1 })
    return response
  }
}
