/**
 * Lets the computer opponent get better by playing against itself (issue #195).
 *
 *   pnpm train:computer              trains for 30 minutes
 *   pnpm train:computer 120          trains for two hours
 *   pnpm train:computer --against old-weights.json
 *                                    only plays the saved weights against those in the file
 *
 * What the computer wants is a list of numbers, `data/computer-weights.json`. Each round has two parts:
 *
 * 1. Trying. Every pair of games plays one random set of small changes against the opposite changes, on the same map with the
 *    seats swapped. The numbers move a little towards the side that won. One pair says next to nothing, hundreds of them do.
 * 2. The exam. The changed numbers play the saved ones, again on the same maps with the seats swapped. They are saved only when
 *    luck alone would give such a result at most once in forty exams.
 *
 * The file is written only after a passed exam, so the training can be stopped at any time. What the trying has led to is kept
 * in `.computer-training.json` as it goes, and the next run goes on from there. An exam that is stopped is lost.
 */

import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Worker, isMainThread, parentPort } from 'node:worker_threads'

const WEIGHTS_FILE = fileURLToPath(new URL('../data/computer-weights.json', import.meta.url))
const PROGRESS_FILE = fileURLToPath(new URL('../.computer-training.json', import.meta.url))

/** A game that is not won by then is a draw. */
const MAX_TURNS = 30
/** Pairs of games in the first part of a round. */
const PAIRS_TRIED = 200
/** How often the progress is written, in pairs. */
const PAIRS_KEPT = 10
/** How far one pair of games moves the numbers, in steps. */
const LEARNING = 0.04
/** An exam gives up after so many pairs, and earlier when the new numbers do not even win half. */
const EXAM_PAIRS = 300
const EXAM_MINIMUM = 60
const LUCK = 1 / 40

// ---------------------------------------------------------------------------
// Playing games on all the processors
// ---------------------------------------------------------------------------

if (!isMainThread) {
  const { selfPlay } = await import('../dist/src/computer/self-play.js')
  parentPort.on('message', ({ seed, weights }) => {
    const { winner, stuck } = selfPlay({ seed, weights, maxTurns: MAX_TURNS })
    parentPort.postMessage({ winner, stuck })
  })
}

class Players {
  constructor(count) {
    this.idle = Array.from({ length: count }, () => new Worker(new URL(import.meta.url), { resourceLimits: { maxYoungGenerationSizeMb: 64 } }))
    this.all = [...this.idle]
    this.waiting = []
    this.games = 0
    this.stuck = []
  }

  play(seed, weights) {
    return new Promise((resolve, reject) => {
      this.waiting.push({ seed, weights, resolve, reject })
      this.next()
    })
  }

  next() {
    if (this.waiting.length === 0 || this.idle.length === 0) return
    const worker = this.idle.pop()
    const { seed, weights, resolve, reject } = this.waiting.shift()
    const done = () => {
      worker.removeAllListeners('message')
      worker.removeAllListeners('error')
    }
    worker.once('message', ({ winner, stuck }) => {
      done()
      this.games++
      if (stuck !== null) this.stuck.push(`${seed}: ${stuck}`)
      this.idle.push(worker)
      this.next()
      resolve(winner)
    })
    worker.once('error', (error) => {
      done()
      reject(error)
    })
    worker.postMessage({ seed, weights })
  }

  /** One map played twice with the seats swapped: from -1 when `a` lost both games to 1 when it won both. */
  async pair(seed, a, b) {
    const [first, second] = await Promise.all([this.play(seed, [a, b]), this.play(seed, [b, a])])
    const points = (winner, seat) => (winner === null ? 0 : winner === seat ? 1 : -1)
    return (points(first, 0) + points(second, 1)) / 2
  }

  close() {
    return Promise.all(this.all.map((worker) => worker.terminate()))
  }
}

// ---------------------------------------------------------------------------
// The numbers and how they change
// ---------------------------------------------------------------------------

/** Numbers that only make sense within limits. All the others just stay above zero. */
const LIMITS = { horizon: [8, 30], patience: [0.3, 0.98], site: [0.1, 1], gather: [0.1, 1], rival: [0, 2] }
/** One step of a plain number is a part of it, and of a number in a table so many points. */
const PART = 0.15
const POINTS = 1.5

const read = (weights, [table, name]) => (name === undefined ? weights[table] : (weights[table][name] ?? 0))

/** Every number there is, with the techs the file does not mention, which count as 0. */
function numbersOf(weights, techNames) {
  return Object.entries(weights).flatMap(([key, value]) => {
    if (typeof value === 'number') return [[key]]
    const names = key === 'techs' ? new Set([...Object.keys(value), ...techNames]) : Object.keys(value)
    return [...names].map((name) => [key, name])
  })
}

/** `weights` with every number moved by so many steps. */
function moved(weights, numbers, steps) {
  const next = structuredClone(weights)
  numbers.forEach((number, index) => {
    const [key, name] = number
    if (name !== undefined) {
      next[key][name] = read(weights, number) + POINTS * steps[index]
      return
    }
    const [least, most] = LIMITS[key] ?? [0.001, Infinity]
    next[key] = Math.min(most, Math.max(least, weights[key] * Math.exp(PART * steps[index])))
  })
  return next
}

/** Three figures are enough, and keep the file readable. */
const rounded = (value) => (typeof value === 'number' ? Number(value.toPrecision(3)) : Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, rounded(inner)])))

// ---------------------------------------------------------------------------
// The exam
// ---------------------------------------------------------------------------

/**
 * A bet that starts at 1 and grows by the pairs that are won. When neither side is better, it reaches 40 at most once in forty
 * exams, however often one looks at it, so an exam may stop the moment it does.
 */
class Bet {
  constructor() {
    this.stakes = [0.1, 0.25, 0.5]
    this.wealth = this.stakes.map(() => 1)
  }

  add(result) {
    this.wealth = this.wealth.map((wealth, index) => wealth * (1 + this.stakes[index] * result))
  }

  get value() {
    return this.wealth.reduce((sum, wealth) => sum + wealth, 0) / this.wealth.length
  }
}

/** Plays `a` against `b` until one is clearly better, `a` is not getting anywhere, or time is up. */
async function exam(players, a, b, { pairs, minimum, timeLeft }) {
  const better = new Bet()
  const worse = new Bet()
  const run = randomUUID()
  let sum = 0
  let played = 0
  let verdict = null
  let started = 0
  // Counted in the order they were started: a side that wins its games sooner would otherwise lead at first without being better
  const finished = new Map()
  const count = (result) => {
    played++
    sum += result
    better.add(result)
    worse.add(-result)
    if (better.value >= 1 / LUCK) verdict = 'better'
    else if (worse.value >= 1 / LUCK) verdict = 'worse'
    else if (played >= minimum && sum <= 0) verdict = 'unclear'
  }
  const line = async () => {
    while (verdict === null && started < pairs && timeLeft()) {
      const index = started++
      finished.set(index, await players.pair(`${run}-${index}`, a, b))
      while (verdict === null && finished.has(played)) count(finished.get(played))
    }
  }
  await Promise.all(Array.from({ length: Math.ceil(players.all.length / 2) + 1 }, line))
  return { verdict: verdict ?? 'unclear', games: played * 2, share: played === 0 ? 0.5 : (sum / played + 1) / 2 }
}

// ---------------------------------------------------------------------------
// The training
// ---------------------------------------------------------------------------

const percent = (share) => `${(100 * share).toFixed(0)}%`
const say = (text) => console.log(`${new Date().toTimeString().slice(0, 5)}  ${text}`)

/** The numbers that changed most, in steps. */
function describeChanges(before, after, numbers) {
  const size = (number) => {
    const [from, to] = [read(before, number), read(after, number)]
    return Math.abs(number[1] === undefined ? Math.log(to / from) / PART : (to - from) / POINTS)
  }
  return [...numbers]
    .sort((x, y) => size(y) - size(x))
    .slice(0, 6)
    .map((number) => `${number.at(-1)} ${read(before, number)} → ${read(after, number)}`)
    .join(', ')
}

const readWeights = () => JSON.parse(readFileSync(WEIGHTS_FILE, 'utf8'))

function writeJson(file, value) {
  writeFileSync(`${file}.new`, `${JSON.stringify(value, null, 2)}\n`)
  renameSync(`${file}.new`, file)
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { against: { type: 'string' }, processes: { type: 'string' } },
  })
  const minutes = Number(positionals[0] ?? 30)
  const processes = Number(values.processes ?? Math.max(1, availableParallelism() - 2))
  if (!(minutes > 0) || !(processes >= 1)) {
    console.error('Use: pnpm train:computer [minutes] [--processes n] [--against weights.json]')
    process.exitCode = 1
    return
  }
  let saved = readWeights()
  const players = new Players(processes)

  if (values.against !== undefined) {
    const other = JSON.parse(readFileSync(values.against, 'utf8'))
    say('Playing the saved weights against the file …')
    const result = await exam(players, saved, other, { pairs: EXAM_PAIRS, minimum: EXAM_PAIRS, timeLeft: () => true })
    const verdict = { better: 'They are better.', worse: 'They are worse.', unclear: 'That can still be luck.' }[result.verdict]
    say(`The saved weights won ${percent(result.share)} of ${result.games} games. ${verdict}`)
    await players.close()
    return
  }

  const { createGame } = await import('../dist/src/index.js')
  const techNames = createGame({ name: 'names', numOfPlayers: 2, seed: 'names', players: [] }).techs.map((tech) => tech.name)
  const numbers = numbersOf(saved, techNames)
  const atStart = saved
  const end = Date.now() + minutes * 60_000
  const timeLeft = () => Date.now() < end
  let improvements = 0
  let steps = numbers.map(() => 0)
  if (existsSync(PROGRESS_FILE)) {
    const progress = JSON.parse(readFileSync(PROGRESS_FILE, 'utf8'))
    if (JSON.stringify(progress.from) === JSON.stringify(saved) && progress.steps.length === steps.length) {
      steps = progress.steps
      say('Going on from where the last training stopped.')
    }
  }
  say(`Training ${numbers.length} numbers for ${minutes} minutes with ${processes} games at a time. Stop with Ctrl-C whenever you like.`)

  for (let round = 1; timeLeft(); round++) {
    const run = randomUUID()
    let tried = 0
    let learned = 0
    const line = async () => {
      while (tried < PAIRS_TRIED && timeLeft()) {
        const seed = `${run}-${tried++}`
        const change = numbers.map(() => (Math.random() < 0.5 ? -1 : 1))
        const plus = moved(saved, numbers, steps.map((step, index) => step + change[index]))
        const minus = moved(saved, numbers, steps.map((step, index) => step - change[index]))
        const result = await players.pair(seed, plus, minus)
        steps = steps.map((step, index) => step + LEARNING * result * change[index])
        if (++learned % PAIRS_KEPT === 0) writeJson(PROGRESS_FILE, { from: saved, steps })
      }
    }
    await Promise.all(Array.from({ length: Math.ceil(processes / 2) + 1 }, line))
    writeJson(PROGRESS_FILE, { from: saved, steps })
    if (!timeLeft()) break

    const candidate = rounded(moved(saved, numbers, steps))
    const result = await exam(players, candidate, saved, { pairs: EXAM_PAIRS, minimum: EXAM_MINIMUM, timeLeft })
    const score = `Round ${round}: the new version won ${percent(result.share)} of ${result.games} games against the saved one.`
    if (result.verdict === 'better' && JSON.stringify(readWeights()) !== JSON.stringify(saved)) {
      say(`${score} Not saved: the file has been changed by something else since this training read it. Start again to go on from there.`)
      break
    }
    if (result.verdict === 'better') {
      say(`${score} Saved. Changed most: ${describeChanges(saved, candidate, numbers)}`)
      saved = candidate
      steps = numbers.map(() => 0)
      improvements++
      writeJson(WEIGHTS_FILE, saved)
    } else if (result.verdict === 'worse') {
      say(`${score} Worse, so it starts again from the saved one.`)
      steps = numbers.map(() => 0)
    } else {
      say(`${score} Not clear enough to save, so it goes on from there.`)
    }
    writeJson(PROGRESS_FILE, { from: saved, steps })
  }

  if (improvements > 1) {
    const result = await exam(players, saved, atStart, { pairs: 60, minimum: 60, timeLeft: () => true })
    say(`The version saved now won ${percent(result.share)} of ${result.games} games against the one you started with.`)
  }
  say(`${players.games} games played, ${improvements} ${improvements === 1 ? 'improvement' : 'improvements'} saved in packages/engine/data/computer-weights.json.`)
  if (improvements > 0) say('Build and commit to let the games use it: pnpm -r build')
  if (players.stuck.length > 0) say(`Games that got stuck, which is a bug worth reporting:\n${players.stuck.slice(0, 5).join('\n')}`)
  await players.close()
}

if (isMainThread) await main()
