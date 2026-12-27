import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

import { findBoardAsset } from '../../packages/engine/dist/src/board.js'
import { reviewSelfPlay } from '../../packages/engine/dist/src/self-play-review.js'

const { values } = parseArgs({
  options: { seed: { type: 'string' }, 'max-turns': { type: 'string', default: '30' } },
})
const limit = values['max-turns']
if (!values.seed || !/^[1-9]\d*$/.test(limit) || !Number.isSafeInteger(Number(limit))) {
  throw new Error('Usage: pnpm --silent review:computer --seed <name> [--max-turns <positive integer>]')
}

const review = reviewSelfPlay(values.seed, Number(limit))
if (!review.ok) throw new Error(`Could not generate replay: ${review.error}`)
const ids = new Set(review.value.events.flatMap((event) => event.map?.map((piece) => piece.assetId) ?? []))
const assets = Object.fromEntries([...ids].map((id) => {
  const asset = findBoardAsset(id)
  if (!asset) throw new Error(`Missing board asset: ${id}`)
  const image = readFileSync(new URL(`../../packages/web/public/board/${asset.path}`, import.meta.url), 'base64')
  const mime = asset.path.endsWith('.jpg') ? 'image/jpeg' : 'image/png'
  return [id, { label: asset.label, category: asset.category, src: `data:${mime};base64,${image}` }]
}))
const template = readFileSync(new URL('./viewer.html', import.meta.url), 'utf8')
// A public log line is still text, even if it contains a closing script tag or replacement patterns.
const data = JSON.stringify({ ...review.value, assets }).replaceAll('<', '\\u003c')
process.stdout.write(template.replace('__REPLAY_DATA__', () => data))
