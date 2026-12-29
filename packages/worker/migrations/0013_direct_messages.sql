-- A private conversation never has a lobby/game chat row.
CREATE TABLE direct_message (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread TEXT NOT NULL,
  sender TEXT NOT NULL REFERENCES player(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL REFERENCES player(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  unread INTEGER NOT NULL DEFAULT 1,
  notify INTEGER NOT NULL,
  CHECK (sender <> recipient)
);
CREATE INDEX dm_history ON direct_message(thread, id);
CREATE INDEX dm_pair ON direct_message(sender, recipient, unread);
CREATE INDEX dm_inbox ON direct_message(recipient, unread);
CREATE INDEX dm_rate ON direct_message(sender, sent_at);
