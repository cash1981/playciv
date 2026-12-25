/** Which job each cron runs. */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const jobs = vi.hoisted(() => ({ planner: vi.fn(), expire: vi.fn(), reminders: vi.fn(), broadcast: vi.fn() }))

vi.mock('@civ/server', async (original) => ({
  ...(await original<typeof import('@civ/server')>()),
  remindLivePlans: jobs.planner,
  expireIdleTables: jobs.expire,
  runDailyTurnReminders: jobs.reminders,
  runDailyBroadcast: jobs.broadcast,
}))

import worker from '../src/index.js'

const run = (cron: string) =>
  worker.scheduled({ cron, scheduledTime: 0 } as ScheduledController, { DB: {} } as never)

beforeEach(() => {
  vi.clearAllMocks()
  jobs.expire.mockResolvedValue(0)
})

describe('scheduled', () => {
  it.each([
    ['* * * * *', 'planner'],
    ['*/10 * * * *', 'expire'],
    ['0 16 * * *', 'reminders'],
    ['0 17 * * *', 'broadcast'],
  ] as const)('%s runs only %s', async (cron, job) => {
    await run(cron)

    for (const [name, mock] of Object.entries(jobs)) expect(mock).toHaveBeenCalledTimes(name === job ? 1 : 0)
  })

  it('runs nothing for a cron it does not know', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await run('0 3 * * *')

    for (const mock of Object.values(jobs)) expect(mock).not.toHaveBeenCalled()
  })
})
