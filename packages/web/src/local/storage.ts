/** Where games on this device are kept: IndexedDB, one record for each game. */

import type { GameStorage, SavedGame } from './localServer.js'

const DATABASE = 'playciv-local'
const GAMES = 'games'

const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

export function indexedDbStorage(): GameStorage {
  let database: Promise<IDBDatabase> | undefined
  // A failed or closed connection is not kept: a phone may close it while the page is in the background
  const forget = (): void => {
    database = undefined
  }
  const opened = (): Promise<IDBDatabase> => {
    database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1)
      request.onupgradeneeded = () => request.result.createObjectStore(GAMES, { keyPath: 'id' })
      request.onsuccess = () => {
        request.result.onclose = forget
        resolve(request.result)
      }
      request.onerror = () => {
        forget()
        reject(request.error)
      }
    })
    return database
  }
  const begin = async (mode: IDBTransactionMode): Promise<IDBTransaction> => {
    try {
      return (await opened()).transaction(GAMES, mode)
    } catch {
      forget()
      return (await opened()).transaction(GAMES, mode)
    }
  }
  const games = async (mode: IDBTransactionMode) => (await begin(mode)).objectStore(GAMES)

  return {
    get: async (id) => done((await games('readonly')).get(id) as IDBRequest<SavedGame | undefined>),
    all: async () => done((await games('readonly')).getAll() as IDBRequest<SavedGame[]>),
    delete: async (id) => {
      await done((await games('readwrite')).delete(id))
    },
    // Read and write in one transaction, which is done only when it has been committed
    put: async (game) => {
      const transaction = await begin('readwrite')
      const store = transaction.objectStore(GAMES)
      return new Promise((resolve, reject) => {
        let saved = false
        const current = store.get(game.id) as IDBRequest<SavedGame | undefined>
        current.onsuccess = () => {
          if ((current.result?.version ?? 0) !== game.version - 1) return
          store.put(game)
          saved = true
        }
        transaction.oncomplete = () => resolve(saved)
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
    },
  }
}
