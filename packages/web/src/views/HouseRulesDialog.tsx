/**
 * The create form's house rules picker (issue #402): built-in Live rules, admin catalog rules as
 * checkable cards and the creator's own rules as title and description fields. Nothing changes in the form until
 * Done; Cancel throws the draft away. Escape, Close and the backdrop ask first when the draft has changes, so a
 * stray click does not lose rules that took a while to write.
 */

import { useEffect, useId, useRef, useState } from 'react'
import type { RefObject } from 'react'

import { TILE_CHOICE_RULE } from '@civ/engine'

import { useT, useTPlural } from '../i18n/index.js'
import { api } from '../lib/api.js'
import type { HouseRuleCatalogDto, HouseRuleInput } from '../lib/api.js'
import {
  INVISIBLE_RULE_CHARS,
  MAX_HOUSE_RULE_DESCRIPTION,
  MAX_HOUSE_RULE_TITLE,
} from '../lib/houseRules.js'
import { ReferenceDialog } from './ReferenceDialog.js'
import './HouseRules.css'

export interface OwnHouseRule {
  readonly title: string
  readonly description: string
}

/** What the create form keeps between openings of the dialog. */
export interface HouseRulesSelection {
  readonly tileChoice?: true
  readonly catalogIds: readonly string[]
  readonly own: readonly OwnHouseRule[]
}

/** How many unticked catalog rules one page shows. */
export const CARDS_PER_PAGE = 6

export const NO_HOUSE_RULES: HouseRulesSelection = { catalogIds: [], own: [] }

export function houseRuleCount(selection: HouseRulesSelection): number {
  return selection.catalogIds.length + selection.own.length + (selection.tileChoice ? 1 : 0)
}

/** The request body entries: built-in and catalog rules first, then the creator's own, trimmed like the server does. */
export function toHouseRuleInputs(selection: HouseRulesSelection): readonly HouseRuleInput[] {
  return [
    ...(selection.tileChoice ? [{ automation: TILE_CHOICE_RULE.automation }] : []),
    ...selection.catalogIds.map((catalogId) => ({ catalogId })),
    ...selection.own.map((rule) => ({ title: rule.title.trim(), description: rule.description.trim() })),
  ]
}

/** The label of the button in the form. */
export function houseRulesSummary(selection: HouseRulesSelection): string {
  const count = houseRuleCount(selection)
  if (count === 0) return 'None'
  return `${count} ${count === 1 ? 'rule' : 'rules'} selected`
}

interface Draft {
  readonly key: number
  readonly title: string
  readonly description: string
}

/** Same folding as the server's duplicate check: case and spacing do not make a rule different. */
function fold(text: string): string {
  return text.normalize('NFC').replace(INVISIBLE_RULE_CHARS, '').trim().replace(/\s+/g, ' ').toLowerCase()
}

type DraftProblem = 'title' | 'description' | 'duplicate' | 'catalog-duplicate'

function ruleKey(title: string, description: string): string {
  return `${fold(title)}\n${fold(description)}`
}

/** The first two ticked catalog rules that say the same thing, if any: the server refuses to list one rule twice. */
function catalogClashOf(rules: readonly OwnHouseRule[]): readonly [string, string] | null {
  const seen = new Map<string, string>()
  for (const rule of rules) {
    const key = ruleKey(rule.title, rule.description)
    const first = seen.get(key)
    if (first !== undefined) return [first, rule.title]
    seen.set(key, rule.title)
  }
  return null
}

function problemOf(
  draft: Draft,
  all: readonly Draft[],
  chosen: readonly OwnHouseRule[],
): DraftProblem | null {
  const title = draft.title.trim()
  const description = draft.description.trim()
  if (title === '' && description === '') return null
  if (title === '') return 'title'
  if (description === '') return 'description'
  const key = ruleKey(title, description)
  // The server refuses a rule that is listed twice, whether it came from the list or was typed
  if (chosen.some((rule) => ruleKey(rule.title, rule.description) === key)) return 'catalog-duplicate'
  const first = all.find((other) => ruleKey(other.title, other.description) === key)
  return first !== undefined && first.key !== draft.key ? 'duplicate' : null
}

const PROBLEM_TEXT: Readonly<Record<DraftProblem, string>> = {
  title: 'Add a title, or remove this rule.',
  description: 'Add a description, or remove this rule.',
  duplicate: 'This rule is already in your list.',
  'catalog-duplicate': 'This is the same as a rule you chose from the list. Untick that one or change this rule.',
}

interface Props {
  readonly live?: boolean
  readonly value: HouseRulesSelection
  readonly onDone: (selection: HouseRulesSelection) => void
  readonly onCancel: () => void
  readonly returnFocusTo?: RefObject<HTMLElement | null>
}

export function HouseRulesDialog({ live = false, value, onDone, onCancel, returnFocusTo }: Props): React.JSX.Element {
  const t = useT()
  const tPlural = useTPlural()
  const nextKey = useRef(0)
  const makeDraft = (rule: OwnHouseRule): Draft => ({ key: nextKey.current++, ...rule })
  const [catalog, setCatalog] = useState<readonly HouseRuleCatalogDto[] | null>(null)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [tileChoice, setTileChoice] = useState(live && value.tileChoice === true)
  const [catalogIds, setCatalogIds] = useState<readonly string[]>(value.catalogIds)
  // What the dialog counts as unchanged: the opening picks, less any the list no longer offers
  const [initialCatalogIds, setInitialCatalogIds] = useState<readonly string[]>(value.catalogIds)
  const [drafts, setDrafts] = useState<readonly Draft[]>(() => value.own.map(makeDraft))
  const [showProblems, setShowProblems] = useState(false)
  const [pageIndex, setPage] = useState(0)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [focusKey, setFocusKey] = useState<number | null>(null)
  // A toggled card moves between the "Chosen" and "More rules" lists, which remounts its checkbox; focus follows it
  const [focusRuleId, setFocusRuleId] = useState<string | null>(null)
  const titleFields = useRef(new Map<number, HTMLInputElement>())
  const ruleCheckboxes = useRef(new Map<string, HTMLInputElement>())
  const keepEditingRef = useRef<HTMLButtonElement | null>(null)
  const doneRef = useRef<HTMLButtonElement | null>(null)
  const asked = useRef(false)
  const idPrefix = useId()

  useEffect(() => {
    let current = true
    api
      .houseRuleCatalog()
      .then((rules) => {
        if (!current) return
        setCatalog(rules)
        // A rule that was switched off since the last opening is no longer offered, and the server would refuse it
        const offered = new Set(rules.map((rule) => rule.id))
        setCatalogIds((ids) => ids.filter((id) => offered.has(id)))
        setInitialCatalogIds((ids) => ids.filter((id) => offered.has(id)))
      })
      .catch((caught: unknown) => {
        if (!current) return
        setCatalogError(caught instanceof Error ? caught.message : 'The list could not be loaded.')
      })
    return () => {
      current = false
    }
  }, [])

  useEffect(() => {
    if (focusRuleId === null) return
    ruleCheckboxes.current.get(focusRuleId)?.focus()
    setFocusRuleId(null)
  }, [focusRuleId, catalogIds])

  useEffect(() => {
    if (focusKey === null) return
    titleFields.current.get(focusKey)?.focus()
    setFocusKey(null)
  }, [focusKey, drafts])

  // The footer swaps buttons, so the one that had focus is gone: move to the safe choice
  useEffect(() => {
    if (confirmDiscard) {
      asked.current = true
      keepEditingRef.current?.focus()
    } else if (asked.current) {
      doneRef.current?.focus()
    }
  }, [confirmDiscard])

  const filled = drafts.filter((draft) => draft.title.trim() !== '' || draft.description.trim() !== '')
  const doneCount = catalogIds.length + filled.length + (tileChoice ? 1 : 0)
  const chosenFromList = (catalog ?? []).filter((rule) => catalogIds.includes(rule.id))
  // Rules the game enforces stand together under "Automated by the game"; the rest are text the players keep
  const automatedCards = (catalog ?? []).filter((rule) => rule.automation !== undefined)
  // The text cards: the ticked ones first and always shown, the others a page at a time
  const chosenCards = chosenFromList.filter((rule) => rule.automation === undefined)
  const textCards = (catalog ?? []).filter((rule) => rule.automation === undefined)
  const otherCards = textCards.filter((rule) => !catalogIds.includes(rule.id))
  const pageCount = Math.max(1, Math.ceil(otherCards.length / CARDS_PER_PAGE))
  const page = Math.min(pageIndex, pageCount - 1)
  const pageCards = otherCards.slice(page * CARDS_PER_PAGE, (page + 1) * CARDS_PER_PAGE)
  const renderCard = (rule: HouseRuleCatalogDto): React.JSX.Element => {
    const checked = catalogIds.includes(rule.id)
    return (
      <li key={rule.id}>
        <label className={`house-rule-card${checked ? ' selected' : ''}`}>
          <input
            type="checkbox"
            checked={checked}
            ref={(element) => {
              if (element === null) ruleCheckboxes.current.delete(rule.id)
              else ruleCheckboxes.current.set(rule.id, element)
            }}
            onChange={() => toggleCatalog(rule.id)}
          />
          <span className="house-rule-card-text">
            <strong>{rule.title}</strong>
            <span>{rule.description}</span>
          </span>
        </label>
      </li>
    )
  }
  const selected = tileChoice ? [TILE_CHOICE_RULE, ...chosenFromList] : chosenFromList
  const problems = new Map(drafts.map((draft) => [draft.key, problemOf(draft, drafts, selected)] as const))
  const hasProblem = [...problems.values()].some((problem) => problem !== null)
  const catalogClash = catalogClashOf(selected)

  const initialKeys = JSON.stringify([initialCatalogIds, value.own.map((rule) => [rule.title, rule.description])])
  const dirty =
    tileChoice !== (value.tileChoice === true) ||
    JSON.stringify([catalogIds, drafts.map((draft) => [draft.title, draft.description])]) !== initialKeys

  function toggleCatalog(id: string): void {
    setCatalogIds((ids) => (ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id]))
    setFocusRuleId(id)
  }

  function addOwn(): void {
    const draft = makeDraft({ title: '', description: '' })
    setDrafts((current) => [...current, draft])
    setFocusKey(draft.key)
  }

  function change(key: number, field: 'title' | 'description', text: string): void {
    setDrafts((current) => current.map((draft) => (draft.key === key ? { ...draft, [field]: text } : draft)))
  }

  function remove(key: number): void {
    setDrafts((current) => current.filter((draft) => draft.key !== key))
  }

  function done(): void {
    if (catalogClash !== null) return
    if (hasProblem) {
      setShowProblems(true)
      const firstBad = drafts.find((draft) => problems.get(draft.key) !== null)
      if (firstBad !== undefined) setFocusKey(firstBad.key)
      return
    }
    onDone({
      ...(tileChoice ? { tileChoice: true } : {}),
      catalogIds,
      own: filled.map((draft) => ({ title: draft.title.trim(), description: draft.description.trim() })),
    })
  }

  // Escape, Close and the backdrop: a draft with changes asks first
  function requestClose(): void {
    if (dirty) setConfirmDiscard(true)
    else onCancel()
  }

  const titleId = `${idPrefix}-title`
  return (
    <ReferenceDialog
      titleId={titleId}
      title={t('General.Term.HouseRules')}
      className="house-rules-dialog"
      onClose={requestClose}
      {...(returnFocusTo === undefined ? {} : { returnFocusTo })}
    >
      <div className="house-rules-body">
        <p className="muted">
          Everyone can read these rules before joining. They are fixed when you create the game.
        </p>

        {(live || automatedCards.length > 0) && (
          <section className="house-rules-section" aria-labelledby={`${idPrefix}-automatic`}>
            <h3 id={`${idPrefix}-automatic`}>Automated by the game</h3>
            {live && (
              <label className={`house-rule-card${tileChoice ? ' selected' : ''}`}>
                <input
                  type="checkbox"
                  checked={tileChoice}
                  onChange={(event) => setTileChoice(event.target.checked)}
                />
                <span className="house-rule-card-text">
                  <strong>{TILE_CHOICE_RULE.title}</strong>
                  <span>{TILE_CHOICE_RULE.description}</span>
                </span>
              </label>
            )}
            {automatedCards.length > 0 && <ul className="house-rule-cards">{automatedCards.map(renderCard)}</ul>}
          </section>
        )}

        <section className="house-rules-section" aria-labelledby={`${idPrefix}-catalog`}>
          <h3 id={`${idPrefix}-catalog`}>Choose from the list</h3>
          {catalog === null && catalogError === null && <p className="muted">Loading the list...</p>}
          {catalogError !== null && (
            <p className="error" role="alert">
              The list of rules could not be loaded ({catalogError}). You can still write your own below.
            </p>
          )}
          {/* Without the list the picks cannot be unticked, so they are shown here to be removed */}
          {catalog === null && catalogError !== null && catalogIds.length > 0 && (
            <ul className="own-rule-list" aria-label="Rules kept from the list">
              {catalogIds.map((id) => (
                <li key={id} className="own-rule">
                  <span>Kept from the list: {id}</span>
                  <button type="button" className="house-rule-remove" onClick={() => toggleCatalog(id)}>
                    Remove {id}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {catalogClash !== null && (
            <p className="house-rule-problem" role="alert">
              {catalogClash[0]} and {catalogClash[1]} are the same rule. Untick one of them.
            </p>
          )}
          {catalog !== null && textCards.length === 0 && (
            <p className="muted">{catalog.length === 0 ? 'There are no rules in the list yet.' : 'There are no other rules in the list.'}</p>
          )}
          {catalog !== null && textCards.length > 0 && (
            <>
              {/* Ticked rules stay together at the top, outside the pages, so none is lost on another page */}
              {chosenCards.length > 0 && (
                <>
                  <h4>Chosen ({chosenCards.length})</h4>
                  <ul className="house-rule-cards">{chosenCards.map(renderCard)}</ul>
                </>
              )}
              {otherCards.length > 0 && (
                <>
                  {chosenCards.length > 0 && <h4>More rules</h4>}
                  <ul className="house-rule-cards">{pageCards.map(renderCard)}</ul>
                  {pageCount > 1 && (
                    <nav className="house-rule-pager" aria-label="Pages of rules">
                      <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
                        Previous
                      </button>
                      <span aria-live="polite">
                        Page {page + 1} of {pageCount}
                      </span>
                      <button type="button" disabled={page >= pageCount - 1} onClick={() => setPage(page + 1)}>
                        {t('General.Button.Next')}
                      </button>
                    </nav>
                  )}
                </>
              )}
            </>
          )}
        </section>

        <section className="house-rules-section" aria-labelledby={`${idPrefix}-own`}>
          <h3 id={`${idPrefix}-own`}>Your own rules</h3>
          {drafts.length === 0 && <p className="muted">None yet. Write a rule of your own if the list does not have it.</p>}
          <ul className="own-rule-list">
            {drafts.map((draft, index) => {
              const problem = showProblems ? problems.get(draft.key) ?? null : null
              const errorId = `${idPrefix}-error-${draft.key}`
              return (
                <li key={draft.key} className="own-rule" aria-label={`Your rule ${index + 1}`}>
                  <div className="own-field">
                    <label htmlFor={`${idPrefix}-t${draft.key}`}>Title for rule {index + 1}</label>
                    <input
                      id={`${idPrefix}-t${draft.key}`}
                      type="text"
                      ref={(element) => {
                        if (element === null) titleFields.current.delete(draft.key)
                        else titleFields.current.set(draft.key, element)
                      }}
                      value={draft.title}
                      maxLength={MAX_HOUSE_RULE_TITLE}
                      aria-invalid={problem === 'title' || problem === 'duplicate' || problem === 'catalog-duplicate'}
                      aria-describedby={`${idPrefix}-th${draft.key}${problem === null ? '' : ` ${errorId}`}`}
                      onChange={(event) => change(draft.key, 'title', event.target.value)}
                    />
                    <span id={`${idPrefix}-th${draft.key}`} className="house-rule-count">
                      {tPlural('General.Field.CharactersLeft', MAX_HOUSE_RULE_TITLE - draft.title.length)}
                    </span>
                  </div>
                  <div className="own-field">
                    <label htmlFor={`${idPrefix}-d${draft.key}`}>Description for rule {index + 1}</label>
                    <textarea
                      id={`${idPrefix}-d${draft.key}`}
                      value={draft.description}
                      maxLength={MAX_HOUSE_RULE_DESCRIPTION}
                      aria-invalid={problem === 'description'}
                      aria-describedby={`${idPrefix}-dh${draft.key}${problem === null ? '' : ` ${errorId}`}`}
                      onChange={(event) => change(draft.key, 'description', event.target.value)}
                    />
                    <span id={`${idPrefix}-dh${draft.key}`} className="house-rule-count">
                      {tPlural('General.Field.CharactersLeft', MAX_HOUSE_RULE_DESCRIPTION - draft.description.length)}
                    </span>
                  </div>
                  {problem !== null && (
                    <p id={errorId} className="house-rule-problem" role="alert">
                      {PROBLEM_TEXT[problem]}
                    </p>
                  )}
                  <button type="button" className="house-rule-remove" onClick={() => remove(draft.key)}>
                    Remove rule {index + 1}
                  </button>
                </li>
              )
            })}
          </ul>
          <button type="button" className="house-rule-add" onClick={addOwn}>
            Add your own rule
          </button>
        </section>
      </div>

      <div className="house-rules-footer">
        {confirmDiscard ? (
          <div className="house-rules-discard" role="alertdialog" aria-label="Discard your changes?">
            <span>Discard your changes?</span>
            <button ref={keepEditingRef} type="button" onClick={() => setConfirmDiscard(false)}>
              Keep editing
            </button>
            <button type="button" className="danger" onClick={onCancel}>
              Discard
            </button>
          </div>
        ) : (
          <>
            <button type="button" onClick={onCancel}>
              {t('General.Button.Cancel')}
            </button>
            <button
              ref={doneRef}
              type="button"
              className="primary"
              disabled={catalogClash !== null}
              onClick={done}
            >
              Done ({doneCount})
            </button>
          </>
        )}
      </div>
    </ReferenceDialog>
  )
}
