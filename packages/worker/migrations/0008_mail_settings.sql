-- Issue #384: mail failover between Resend and Mailjet.
-- One settings row (the admin's choice) and one counter per UTC day and provider.
-- `id = 1` keeps it a single row; the defaults are Resend's free plan.
CREATE TABLE mail_settings (
  id               INTEGER PRIMARY KEY CHECK (id = 1),
  default_provider TEXT    NOT NULL DEFAULT 'resend' CHECK (default_provider IN ('resend', 'mailjet')),
  daily_limit      INTEGER NOT NULL DEFAULT 100 CHECK (daily_limit BETWEEN 1 AND 10000)
);
INSERT INTO mail_settings (id) VALUES (1);

-- `last_grant` is what the latest reservation took. SQLite's RETURNING cannot
-- see the row as it was before the update, so the one statement that reserves
-- slots records its own grant to hand back, which keeps it atomic without a
-- read-then-write.
CREATE TABLE mail_usage (
  day        TEXT    NOT NULL,
  provider   TEXT    NOT NULL CHECK (provider IN ('resend', 'mailjet')),
  count      INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  last_grant INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, provider)
);
