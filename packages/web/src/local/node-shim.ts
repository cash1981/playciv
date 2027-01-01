/**
 * Stands in for the `node:` modules the server's app imports, in the browser (see `vite.config.ts`). Ids are real; passwords,
 * signatures and files belong to the hosted server, and asking for them here is a mistake that must be loud.
 */

export const randomUUID = (): string => globalThis.crypto.randomUUID()

export const randomBytes = (length: number) => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(length))
  return { toString: (): string => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('') }
}

const unavailable = (): never => {
  throw new Error('Not available for a game on this device')
}

export const createHash = unavailable
export const createHmac = unavailable
export const scrypt = unavailable
export const timingSafeEqual = unavailable
export const mkdir = unavailable
export const readFile = unavailable
export const rename = unavailable
export const writeFile = unavailable
export const dirname = unavailable
export const resolve = unavailable
export const promisify = () => unavailable
