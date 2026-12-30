/** UTC milliseconds. The host's window stays intact when a shorter reply is chosen. */
export interface PlayTime {
  readonly start: number
  readonly end: number
}

export interface LiveReply extends PlayTime {
  readonly id: string
  readonly player: string
}

export interface LivePlan extends PlayTime {
  readonly id: string
  readonly host: string
  readonly replies: readonly LiveReply[]
  readonly booking: LiveReply | null
  readonly reminded: boolean
}

export interface LivePlanStore {
  duePlans(now: number, until: number): Promise<readonly LivePlan[]>
  livePlans(now: number): Promise<readonly LivePlan[]>
  livePlan(id: string): Promise<LivePlan | undefined>
  planningPlayers(now: number): Promise<number>
  addPlan(plan: LivePlan, now: number): Promise<boolean>
  /** Atomically reject stale edits and overlapping bookings for either player. */
  changePlan(before: LivePlan, after: LivePlan | null): Promise<boolean>
  expirePlans(now: number): Promise<void>
}

export const MAX_WINDOWS = 14

export function overlaps(a: PlayTime, b: PlayTime): boolean {
  return a.start < b.end && b.start < a.end
}
