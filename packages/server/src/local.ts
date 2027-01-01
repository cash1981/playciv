/**
 * The same app and repository for a browser, which runs them in a worker for games played on the device (issue #506). The
 * `node:` modules they import are replaced by the web build; nothing local reaches the parts that would need them.
 */

export { createApp } from './app.js'
export type { App } from './app.js'
export { JsonFileRepository } from './store/json-file.js'
export type { StoredPlayer } from './store/types.js'
