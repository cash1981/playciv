/** What the server accepts for house rules (issue #402): more than this is a 400. Mirrors `server/src/store/house-rules.ts`. */
export const MAX_HOUSE_RULES = 10
export const MAX_HOUSE_RULE_TITLE = 60
export const MAX_HOUSE_RULE_DESCRIPTION = 500
/** Control, zero-width and bidirectional characters the server removes from rule text; mirrors `store/house-rules.ts`. */
export const INVISIBLE_RULE_CHARS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g
