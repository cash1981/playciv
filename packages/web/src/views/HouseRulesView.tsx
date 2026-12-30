/**
 * House rules (issue #402), read-only: the rules a creator attached to a game, shown in the games table, the Join
 * dialog and a panel in the game. The rules are plain text written by players, so nothing here is trusted: React
 * escapes the text, and only an admin catalog rule's `http(s)` addresses become links. A player's own wording is
 * plain text, so nobody can publish a link to the public lobby without review.
 */

import type { ReactNode, RefObject } from 'react'

import { useT } from '../i18n/index.js'
import type { HouseRule } from '../lib/api.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'
import { ReferenceDialog } from './ReferenceDialog.js'
import './HouseRules.css'

const URL_PATTERN = /https?:\/\/[^\s<>"']+/gi
// Bidirectional controls (embeddings, overrides, isolates) can make text read in another order than it is written,
// e.g. to disguise an address; plain text rules have no use for them.
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g
const TRAILING_PUNCTUATION = /[.,;:!?]$/

export function stripBidiControls(text: string): string {
  return text.replace(BIDI_CONTROLS, '')
}

/**
 * A link target for `candidate`, and the punctuation after it that belongs to the sentence, not the address. `null`
 * when it is not a plain `http(s)` URL (the pattern already requires the scheme, `new URL` rejects the rest).
 */
function linkTarget(candidate: string): { readonly href: string; readonly text: string; readonly rest: string } | null {
  let text = candidate
  let rest = ''
  for (;;) {
    const last = text.slice(-1)
    const closesUnopened = last === ')' && !text.includes('(')
    if (!TRAILING_PUNCTUATION.test(text) && !closesUnopened) break
    rest = last + rest
    text = text.slice(0, -1)
  }
  try {
    const url = new URL(text)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    // The text is the address the browser will really open (host in punycode, no hidden parts), not what was typed
    return { href: url.href, text: url.href, rest }
  } catch {
    return null
  }
}

/** The text with every `http(s)` address as a link that opens safely in a new tab. */
export function linkifyHouseRuleText(text: string): ReactNode[] {
  const parts: ReactNode[] = []
  let cursor = 0
  for (const match of text.matchAll(URL_PATTERN)) {
    const target = linkTarget(match[0])
    if (target === null) continue
    if (match.index > cursor) parts.push(text.slice(cursor, match.index))
    parts.push(
      <a key={match.index} href={target.href} target="_blank" rel="noopener noreferrer">
        {target.text}
      </a>,
    )
    if (target.rest !== '') parts.push(target.rest)
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts
}

type RuleText = Pick<HouseRule, 'title' | 'description' | 'automation'> & { readonly catalogId?: string | null }

interface ViewProps {
  readonly rules: readonly (RuleText & { readonly id?: string })[]
  /** The level of each rule's title: one below the heading the list sits under. */
  readonly headingLevel?: 3 | 4
  /** A list that scrolls inside a dialog must be reachable with the keyboard to be scrolled. */
  readonly scrollable?: boolean
}

/** Title and description of each rule, in the order the creator listed them. */
export function HouseRulesView({ rules, headingLevel = 3, scrollable = false }: ViewProps): React.JSX.Element {
  const t = useT()
  const Heading = headingLevel === 4 ? 'h4' : 'h3'
  return (
    <ul className="house-rules-view" aria-label={t('General.Term.HouseRules')} {...(scrollable ? { tabIndex: 0 } : {})}>
      {rules.map((rule, index) => (
        <li key={rule.id ?? index} className="house-rule-item">
          <Heading>{stripBidiControls(rule.title)}</Heading>
          {rule.automation && <strong>Automated by the game</strong>}
          <p>
            {rule.catalogId == null
              ? stripBidiControls(rule.description)
              : linkifyHouseRuleText(stripBidiControls(rule.description))}
          </p>
        </li>
      ))}
    </ul>
  )
}

interface DialogProps {
  readonly gameName: string
  readonly rules: readonly HouseRule[]
  readonly onClose: () => void
  readonly returnFocusTo?: RefObject<HTMLElement | null>
}

/** The rules of one game in a dialog: opened from the games table, with nothing to accept or send. */
export function HouseRulesReadDialog({ gameName, rules, onClose, returnFocusTo }: DialogProps): React.JSX.Element {
  const t = useT()
  return (
    <ReferenceDialog
      titleId="house-rules-read-title"
      title={t('General.Term.HouseRules')}
      className="house-rules-read-dialog"
      onClose={onClose}
      {...(returnFocusTo === undefined ? {} : { returnFocusTo })}
    >
      <p className="muted house-rules-for">{gameName}</p>
      <HouseRulesView rules={rules} />
    </ReferenceDialog>
  )
}

/** The panel inside a game: public to every viewer, spectators included, and absent when the game is standard. */
export function HouseRulesPanel({ rules }: { readonly rules: readonly HouseRule[] }): React.JSX.Element | null {
  const t = useT()
  if (rules.length === 0) return null
  return (
    <CollapsiblePanel id="house-rules" title={`${t('General.Term.HouseRules')} (${rules.length})`} tabTitle={t('General.Term.HouseRules')} defaultOpen>
      <HouseRulesView rules={rules} />
    </CollapsiblePanel>
  )
}
