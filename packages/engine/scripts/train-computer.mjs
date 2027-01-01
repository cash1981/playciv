/**
 * Lets the computer opponent get better by playing against itself (issue #195).
 *
 *   pnpm train:computer              trains for 30 minutes
 *   pnpm train:computer 120          trains for two hours
 *   pnpm train:computer --against old-weights.json
 *                                    only plays the saved weights against those in the file
 *   pnpm train:computer 160 --civilizations all
 *                                    trains what the computer does differently with each civilization, 160 minutes in all;
 *                                    or name them: --civilizations Germans,Zulu
 *
 * Every game is between two civilizations of the same strength tier (`data/computer-civilization-tiers.json`): a pair in
 * which the civilization decides the winner says nothing about the numbers. A civilization alone in its tier is in a league
 * of its own: the general training leaves it out, and its own training meets the tier below.
 *
 * What the computer wants is a list of numbers, `data/computer-weights.json`. Each round has two parts:
 *
 * 1. Trying. Every pair of games plays one random set of small changes against the opposite changes, on the same map with the
 *    seats swapped. The numbers move a little towards the side that won. One pair says next to nothing, hundreds of them do.
 * 2. The exam. The changed numbers play the saved ones, again on the same maps with the seats swapped. They are saved only when
 *    at least 100 pairs are counted, no dispatched game gets stuck, and luck alone would give such a result at most once in
 *    forty exams.
 *
 * The file is written only after a passed exam, so the training can be stopped at any time. What the trying has led to is kept
 * in `.computer-training.json` as it goes, and the next run goes on from there. An exam that is stopped is lost.
 *
 * With --civilizations the numbers stay as they are, and what is tried for one civilization at a time is a factor on some of
 * them, and points added to what each tech and social policy is worth (`data/computer-civilizations.json`). Both are kept
 * within limits, so a civilization never becomes a different player altogether. Both games of a pair are then the same game, with the same player holding that
 * civilization, played once with each version. First the saved adjustment is checked against the numbers without training and dropped if those do
 * better; then the same trying and exam as above.
 */

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Worker, isMainThread, parentPort } from 'node:worker_threads'

const WEIGHTS_FILE = fileURLToPath(new URL('../data/computer-weights.json', import.meta.url))
const CIVILIZATIONS_FILE = fileURLToPath(new URL('../data/computer-civilizations.json', import.meta.url))
const TIERS_FILE = fileURLToPath(new URL('../data/computer-civilization-tiers.json', import.meta.url))
export const TIERS = JSON.parse(readFileSync(TIERS_FILE, 'utf8')).tiers
const PROGRESS_FILE = fileURLToPath(new URL('../.computer-training.json', import.meta.url))
const isEntry = process.argv[1] !== undefined && import.meta.filename === resolve(process.argv[1])

/** A game that is not won by then is a draw. */
const MAX_TURNS = 30
/** Pairs of games in the first part of a round. */
const PAIRS_TRIED = 200
/** How often the progress is written, in pairs. */
const PAIRS_KEPT = 10
/** How far one pair of games moves the numbers, in steps. */
const LEARNING = 0.04
/** The most pairs an exam may dispatch. */
const EXAM_PAIRS = 300
/** The minimum number of counted pairs needed to declare a side better. */
const EXAM_MINIMUM = 100
/** Training may stop an inconclusive exam early when the challenger is not ahead. */
const TRAINING_NO_PROGRESS = 60
const LUCK = 1 / 40

/** The numbers a civilization may have its own factor on. */
const CIVILIZATION_NUMBERS = [
  'tradeIncome', 'production', 'cultureIncome', 'trade', 'culture', 'coin', 'step', 'tech', 'techLevel', 'city', 'army', 'scout',
  'unit', 'combat', 'card', 'greatPerson', 'wonder', 'hut', 'village', 'explore', 'gather', 'conquest', 'fear', 'rival',
  'openingTrade', 'earlyCity', 'techPath',
]
/** The furthest a civilization may move from the shared numbers: a factor on a number, and points on a tech or a policy. */
export const CIVILIZATION_LIMITS = { factor: [0.5, 2], points: 12 }
/** A tech or policy worth less than this more or less is left as the shared numbers have it, to keep the adjustments few. */
const LEAST_POINTS = 1
/** Pairs for the check of a saved adjustment, for one round of trying, and at most for one exam, with a civilization. */
const CIVILIZATION_CHECK = 120
const CIVILIZATION_TRIED = 120
const CIVILIZATION_EXAM = 200

// ---------------------------------------------------------------------------
// Playing games on all the processors
// ---------------------------------------------------------------------------

if (isEntry && !isMainThread) {
  const { selfPlay } = await import('../dist/src/computer/self-play.js')
  parentPort.on('message', ({ seed, weights, civilizations }) => {
    const { winner, stuck } = selfPlay({ seed, weights, maxTurns: MAX_TURNS, ...(civilizations === undefined ? {} : { civilizations }) })
    parentPort.postMessage({ winner, stuck })
  })
}

class Players {
  constructor(count) {
    this.idle = Array.from({ length: count }, () => new Worker(new URL(import.meta.url), { resourceLimits: { maxYoungGenerationSizeMb: 64 } }))
    this.all = [...this.idle]
    this.waiting = []
    this.games = 0
  }

  play(seed, weights, civilizations) {
    return new Promise((resolve, reject) => {
      this.waiting.push({ seed, weights, civilizations, resolve, reject })
      this.next()
    })
  }

  next() {
    if (this.waiting.length === 0 || this.idle.length === 0) return
    const worker = this.idle.pop()
    const { seed, weights, civilizations, resolve, reject } = this.waiting.shift()
    const done = () => {
      worker.removeAllListeners('message')
      worker.removeAllListeners('error')
    }
    worker.once('message', ({ winner, stuck }) => {
      done()
      this.games++
      this.idle.push(worker)
      this.next()
      resolve({ winner, stuck })
    })
    worker.once('error', (error) => {
      done()
      reject(error)
    })
    worker.postMessage({ seed, weights, civilizations })
  }

  close() {
    return Promise.all(this.all.map((worker) => worker.terminate()))
  }
}

const points = (winner, seat) => (winner === null ? 0 : winner === seat ? 1 : -1)

const stuckIn = (seed, games) => games.flatMap((game) => game.stuck === null ? [] : [`${seed}: ${game.stuck}`])

/** One map played twice with the seats swapped. Stalls invalidate the pair; turn-limit draws score zero. */
async function playPair(players, seed, a, b) {
  const civilizations = matchup(seed)
  const [first, second] = await Promise.all([players.play(seed, [a, b], civilizations), players.play(seed, [b, a], civilizations)])
  const stuck = stuckIn(seed, [first, second])
  if (stuck.length > 0) return { stuck }
  return { score: (points(first.winner, 0) + points(second.winner, 1)) / 2 }
}

/** A number below `count` that the seed and the use settle. */
const drawn = (seed, use, count) => createHash('sha256').update(`${use}:${seed}`).digest().readUInt32BE(0) % count

/** Another civilization of the same tier as `civilization`; one of the tier below for one that is alone in its own. */
export function rivalOf(civilization, seed) {
  const at = TIERS.findIndex((tier) => tier.includes(civilization))
  const own = TIERS[at].filter((name) => name !== civilization)
  const others = own.length > 0 ? own : TIERS[at + 1]
  return others[drawn(seed, 'rival', others.length)]
}

/** The two civilizations of the game with this seed: any one that shares its tier, and another of that tier. */
export function matchup(seed) {
  const all = TIERS.filter((tier) => tier.length > 1).flat()
  const first = all[drawn(seed, 'civilization', all.length)]
  return [first, rivalOf(first, seed)]
}

/**
 * One game played twice, with `a` and then `b` deciding for the player who holds `civilization`, against `opponent`. Every
 * other pair seats that player second. The seed ends in the number of the pair.
 */
const civilizationPair = (civilization, opponent) => async (players, seed, a, b) => {
  const seat = Number(seed.slice(seed.lastIndexOf('-') + 1)) % 2
  const rival = rivalOf(civilization, seed)
  const civilizations = seat === 0 ? [civilization, rival] : [rival, civilization]
  const [first, second] = await Promise.all([a, b].map((own) => players.play(seed, seat === 0 ? [own, opponent] : [opponent, own], civilizations)))
  const stuck = stuckIn(seed, [first, second])
  if (stuck.length > 0) return { stuck }
  return { score: (points(first.winner, seat) - points(second.winner, seat)) / 2 }
}

// ---------------------------------------------------------------------------
// The numbers and how they change
// ---------------------------------------------------------------------------

/** Numbers that only make sense within limits. All the others just stay above zero. */
const LIMITS = { horizon: [8, 30], patience: [0.3, 0.98], site: [0.1, 1], gather: [0.1, 1], rival: [0, 2], lootRisk: [0, 1], techFirst: [0, 1], weakCity: [0, 1] }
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
 * exams, however often one looks at it. We also require a minimum sample before accepting a win.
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

/** Plays `a` against `b`, draining all dispatched pairs before returning a verdict. */
export async function exam(players, a, b, { pairs = EXAM_PAIRS, unclearAfter = pairs, allowEarlyWorse = true, timeLeft = () => true, play = playPair } = {}) {
  const better = new Bet()
  const worse = new Bet()
  const run = randomUUID()
  const stuck = []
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
    if (played >= EXAM_MINIMUM && better.value >= 1 / LUCK) verdict = 'better'
    else if ((allowEarlyWorse || played >= EXAM_MINIMUM) && worse.value >= 1 / LUCK) verdict = 'worse'
    else if (played >= unclearAfter && sum <= 0) verdict = 'unclear'
  }
  const line = async () => {
    while (verdict === null && started < pairs && timeLeft()) {
      const index = started++
      const result = await play(players, `${run}-${index}`, a, b)
      // A provisional verdict stops new pairs, but even a late stall in an already dispatched pair invalidates it.
      if ('stuck' in result) {
        stuck.push(...result.stuck)
        verdict = 'invalid'
        continue
      }
      finished.set(index, result.score)
      while (verdict === null && finished.has(played)) count(finished.get(played))
    }
  }
  await Promise.all(Array.from({ length: Math.ceil(players.all.length / 2) + 1 }, line))
  if (verdict === 'invalid') return { verdict, stuck }
  return { verdict: verdict ?? 'unclear', games: played * 2, share: played === 0 ? 0.5 : (sum / played + 1) / 2 }
}

// ---------------------------------------------------------------------------
// The training
// ---------------------------------------------------------------------------

const percent = (share) => `${(100 * share).toFixed(0)}%`
const say = (text) => console.log(`${new Date().toTimeString().slice(0, 5)}  ${text}`)

function reportInvalid(label, { stuck }) {
  say(`${label}: invalid exam; games got stuck.\n${stuck.join('\n')}`)
  process.exitCode = 1
}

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

// ---------------------------------------------------------------------------
// The training of one civilization
// ---------------------------------------------------------------------------

const hasSome = (adjustment) => Object.values(adjustment ?? {}).some((part) => Object.keys(part).length > 0)

const within = (value, [least, most]) => Math.min(most, Math.max(least, value))

/** What training one civilization changes: a factor on each of some numbers, and points on each tech and policy. */
export const civilizationParameters = (techNames, policyNames) => [
  ...CIVILIZATION_NUMBERS.map((name) => ['scale', name]),
  ...techNames.map((name) => ['techs', name]),
  ...policyNames.map((name) => ['policies', name]),
]

/** What a civilization's adjustment says that no training found, as an opening: training neither changes nor removes it. */
export function untrained(adjustment) {
  const { scale: _scale, techs: _techs, policies: _policies, ...rest } = adjustment ?? {}
  return rest
}

/**
 * `adjustment` with each parameter moved by so many steps, within `CIVILIZATION_LIMITS`. A factor left at 1 and points too
 * small to matter are not written. What it says beside these (an opening, governments) is kept.
 */
export function adjusted(adjustment, parameters, steps) {
  const tables = { scale: { ...adjustment?.scale }, techs: { ...adjustment?.techs }, policies: { ...adjustment?.policies } }
  parameters.forEach(([table, name], index) => {
    const factor = table === 'scale'
    const was = tables[table][name] ?? (factor ? 1 : 0)
    const next = factor
      ? within(was * Math.exp(PART * steps[index]), CIVILIZATION_LIMITS.factor)
      : within(was + POINTS * steps[index], [-CIVILIZATION_LIMITS.points, CIVILIZATION_LIMITS.points])
    const written = Number(next.toPrecision(3))
    if (factor ? written === 1 : Math.abs(written) < LEAST_POINTS) delete tables[table][name]
    else tables[table][name] = written
  })
  const kept = Object.entries(tables).filter(([, table]) => Object.keys(table).length > 0)
  return { ...untrained(adjustment), ...Object.fromEntries(kept) }
}

async function trainCivilization(players, base, saved, civilization, parameters, timeLeft) {
  const withOwn = (adjustment) => ({ ...base, civilizations: { ...saved, [civilization]: adjustment } })
  const pair = () => civilizationPair(civilization, { ...base, civilizations: saved })
  const examine = (a, b, pairs) => exam(players, withOwn(a), withOwn(b), { pairs, play: pair(), timeLeft })

  const byHand = untrained(saved[civilization])
  if (JSON.stringify(saved[civilization] ?? {}) !== JSON.stringify(byHand)) {
    const result = await examine(saved[civilization], byHand, CIVILIZATION_CHECK)
    if (result.verdict === 'invalid') return reportInvalid(`${civilization}, the check`, result)
    const kept = result.share >= 0.5
    if (!kept && result.games > 0) {
      if (hasSome(byHand)) saved[civilization] = byHand
      else delete saved[civilization]
      writeJson(CIVILIZATIONS_FILE, saved)
    }
    say(`${civilization}: the saved adjustment scored ${percent(result.share)} against the numbers without training in ${result.games} games, so it is ${kept ? 'kept' : 'dropped'}.`)
  }

  let steps = parameters.map(() => 0)
  while (timeLeft()) {
    const current = saved[civilization] ?? {}
    const run = randomUUID()
    const play = pair()
    let tried = 0
    const line = async () => {
      while (tried < CIVILIZATION_TRIED && timeLeft()) {
        const seed = `${run}-${tried++}`
        const change = parameters.map(() => (Math.random() < 0.5 ? -1 : 1))
        const [plus, minus] = [1, -1].map((side) => withOwn(adjusted(current, parameters, steps.map((step, index) => step + side * change[index]))))
        const result = await play(players, seed, plus, minus)
        if ('stuck' in result) continue
        steps = steps.map((step, index) => step + LEARNING * 2 * result.score * change[index])
      }
    }
    await Promise.all(Array.from({ length: Math.ceil(players.all.length / 2) + 1 }, line))
    if (!timeLeft()) break
    const candidate = adjusted(current, parameters, steps)
    const result = await examine(candidate, current, CIVILIZATION_EXAM)
    if (result.verdict === 'invalid') return reportInvalid(`${civilization}, a round`, result)
    const score = `${civilization}: the new adjustment scored ${percent(result.share)} against the saved one in ${result.games} games.`
    if (result.verdict === 'better') {
      saved[civilization] = candidate
      writeJson(CIVILIZATIONS_FILE, saved)
      say(`${score} Saved.`)
      steps = parameters.map(() => 0)
    } else {
      say(`${score} ${result.verdict === 'worse' ? 'Worse, so it starts again from the saved one.' : 'Not clear enough to save.'}`)
      if (result.verdict === 'worse') steps = parameters.map(() => 0)
    }
  }
}

/** Trains each named civilization for an equal part of the time that is left. */
async function trainCivilizations(players, wanted, minutes) {
  const { createGame } = await import('../dist/src/index.js')
  const game = createGame({ name: 'names', numOfPlayers: 2, seed: 'names', players: [] })
  const all = game.items.filter((item) => item.kind === 'civ').map((item) => item.name)
  const parameters = civilizationParameters(game.techs.map((tech) => tech.name), game.socialPolicies.map((policy) => policy.name))
  const names = wanted === 'all' ? all : wanted.split(',').map((name) => name.trim())
  const unknown = names.filter((name) => !all.includes(name))
  if (unknown.length > 0) {
    console.error(`No civilization called ${unknown.join(', ')}. There are: ${all.join(', ')}.`)
    process.exitCode = 1
    return
  }
  const base = readWeights()
  const saved = JSON.parse(readFileSync(CIVILIZATIONS_FILE, 'utf8'))
  const end = Date.now() + minutes * 60_000
  say(`Training ${names.length} civilizations for ${minutes} minutes in all. Stop with Ctrl-C whenever you like.`)
  for (const [index, civilization] of names.entries()) {
    const until = Date.now() + (end - Date.now()) / (names.length - index)
    await trainCivilization(players, base, saved, civilization, parameters, () => Date.now() < until)
  }
  say(`${players.games} games played. The adjustments are in packages/engine/data/computer-civilizations.json; build and commit to use them.`)
}

export async function main(args = process.argv.slice(2), createPlayers = (processes) => new Players(processes)) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { against: { type: 'string' }, processes: { type: 'string' }, civilizations: { type: 'string' } },
  })
  const minutes = Number(positionals[0] ?? 30)
  const processes = Number(values.processes ?? Math.max(1, availableParallelism() - 2))
  if (!(minutes > 0) || !(processes >= 1)) {
    console.error('Use: pnpm train:computer [minutes] [--processes n] [--against weights.json] [--civilizations all|name,…]')
    process.exitCode = 1
    return
  }
  let saved = readWeights()
  const players = createPlayers(processes)

  if (values.against !== undefined) {
    const other = JSON.parse(readFileSync(values.against, 'utf8'))
    say('Playing the saved weights against the file …')
    const result = await exam(players, saved, other, { allowEarlyWorse: false })
    if (result.verdict === 'invalid') {
      reportInvalid('Comparison', result)
    } else {
      const verdict = { better: 'They are better.', worse: 'They are worse.', unclear: 'That can still be luck.' }[result.verdict]
      say(`The saved weights won ${percent(result.share)} of ${result.games} games. ${verdict}`)
    }
    await players.close()
    return
  }

  if (values.civilizations !== undefined) {
    await trainCivilizations(players, values.civilizations, minutes)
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
  const stuckWhileTrying = []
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
        const result = await playPair(players, seed, plus, minus)
        if ('stuck' in result) {
          stuckWhileTrying.push(...result.stuck)
          continue
        }
        steps = steps.map((step, index) => step + LEARNING * result.score * change[index])
        if (++learned % PAIRS_KEPT === 0) writeJson(PROGRESS_FILE, { from: saved, steps })
      }
    }
    await Promise.all(Array.from({ length: Math.ceil(processes / 2) + 1 }, line))
    writeJson(PROGRESS_FILE, { from: saved, steps })
    if (!timeLeft()) break

    const candidate = rounded(moved(saved, numbers, steps))
    const result = await exam(players, candidate, saved, { unclearAfter: TRAINING_NO_PROGRESS, timeLeft })
    if (result.verdict === 'invalid') {
      reportInvalid(`Round ${round}, weights not saved`, result)
      break
    }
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

  if (improvements > 1 && process.exitCode !== 1) {
    const result = await exam(players, saved, atStart, { pairs: 60 })
    if (result.verdict === 'invalid') reportInvalid('Comparison with the starting weights', result)
    else say(`The version saved now won ${percent(result.share)} of ${result.games} games against the one you started with.`)
  }
  say(`${players.games} games played, ${improvements} ${improvements === 1 ? 'improvement' : 'improvements'} saved in packages/engine/data/computer-weights.json.`)
  if (improvements > 0) say('Build and commit to let the games use it: pnpm -r build')
  if (stuckWhileTrying.length > 0) say(`Games that got stuck while trying the weights:\n${stuckWhileTrying.slice(0, 5).join('\n')}`)
  await players.close()
}

if (isEntry && isMainThread) await main()
