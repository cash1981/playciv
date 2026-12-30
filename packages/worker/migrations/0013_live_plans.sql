-- Only the active week is kept. Each update compares the old document before
-- replacing it, so a concurrent withdrawal cannot turn into a booking.
CREATE TABLE live_plan (
  id TEXT PRIMARY KEY,
  host TEXT NOT NULL REFERENCES player(id) ON DELETE CASCADE,
  guest TEXT REFERENCES player(id) ON DELETE CASCADE,
  starts INTEGER NOT NULL,
  ends INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX live_plan_host ON live_plan(host, ends);
CREATE INDEX live_plan_ends ON live_plan(ends);
CREATE INDEX live_plan_booked ON live_plan(starts) WHERE guest IS NOT NULL;
