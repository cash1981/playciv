/**
 * The server's time, so that an age does not follow a device clock that is off. Measured from the `Date` header of the
 * API's answers, which counts whole seconds: close enough for minutes.
 */
let skewMs = 0

export function noteServerDate(header: string | null | undefined, now = Date.now()): void {
  const server = header == null ? NaN : Date.parse(header)
  if (!Number.isNaN(server)) skewMs = server - now
}

export const serverNow = (): number => Date.now() + skewMs
