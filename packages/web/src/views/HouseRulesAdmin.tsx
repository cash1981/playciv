/**
 * Admin: the house rule catalog creators pick from (issue #402), and what games actually used. Edits change what a
 * creator is offered from now on; a game keeps the text it copied when it was created. The usage list is read-only:
 * it is the raw material for grouping similar rules later.
 */

import { useCallback, useEffect, useState } from 'react'

import { errorMessage, isUnauthorized } from '../App.js'
import { api } from '../lib/api.js'
import type { AdminHouseRuleDto, HouseRuleUsageDto } from '../lib/api.js'
import { MAX_HOUSE_RULE_DESCRIPTION, MAX_HOUSE_RULE_TITLE } from '../lib/houseRules.js'
import './HouseRules.css'

/** How many of the most used rules the list shows; the full list stays on the server for the later grouping. */
const USAGE_SHOWN = 25

function times(count: number): string {
  return `${count} ${count === 1 ? 'time' : 'times'}`
}

/** The catalog in the order creators see it. A tie in `position` (two rules added at once) is settled by id, as the server does. */
function inOrder(rules: readonly AdminHouseRuleDto[]): readonly AdminHouseRuleDto[] {
  return [...rules].sort(
    (a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )
}

interface Draft {
  readonly title: string
  readonly description: string
}

function draftProblem(draft: Draft): string | null {
  const title = draft.title.trim()
  const description = draft.description.trim()
  if (title === '') return 'The title is required.'
  if (description === '') return 'The description is required.'
  return null
}

interface FormProps {
  readonly heading: string
  readonly idPrefix: string
  readonly initial: Draft
  readonly submitLabel: string
  readonly busy: boolean
  readonly onSubmit: (draft: Draft) => void
  readonly onCancel: () => void
}

function RuleForm({ heading, idPrefix, initial, submitLabel, busy, onSubmit, onCancel }: FormProps): React.JSX.Element {
  const [draft, setDraft] = useState<Draft>(initial)
  const [showProblem, setShowProblem] = useState(false)
  const problem = showProblem ? draftProblem(draft) : null
  return (
    <form
      className="house-rule-admin-edit"
      aria-label={heading}
      onSubmit={(event) => {
        event.preventDefault()
        if (draftProblem(draft) !== null) {
          setShowProblem(true)
          return
        }
        onSubmit({ title: draft.title.trim(), description: draft.description.trim() })
      }}
    >
      <div className="own-field">
        <label htmlFor={`${idPrefix}-title`}>Title</label>
        <input
          id={`${idPrefix}-title`}
          type="text"
          value={draft.title}
          maxLength={MAX_HOUSE_RULE_TITLE}
          onChange={(event) => setDraft({ ...draft, title: event.target.value })}
        />
        <span className="house-rule-count">{MAX_HOUSE_RULE_TITLE - draft.title.length} characters left</span>
      </div>
      <div className="own-field">
        <label htmlFor={`${idPrefix}-description`}>Description</label>
        <textarea
          id={`${idPrefix}-description`}
          value={draft.description}
          maxLength={MAX_HOUSE_RULE_DESCRIPTION}
          onChange={(event) => setDraft({ ...draft, description: event.target.value })}
        />
        <span className="house-rule-count">
          {MAX_HOUSE_RULE_DESCRIPTION - draft.description.length} characters left
        </span>
      </div>
      {problem !== null && (
        <p className="house-rule-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="row">
        <button type="submit" className="primary" disabled={busy}>
          {submitLabel}
        </button>
        <button type="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

export function HouseRulesAdminPanel({ onUnauthorized }: { readonly onUnauthorized: () => void }): React.JSX.Element {
  const [rules, setRules] = useState<readonly AdminHouseRuleDto[] | null>(null)
  const [usage, setUsage] = useState<readonly HouseRuleUsageDto[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  const [usageError, setUsageError] = useState<string | null>(null)

  // The catalog and the usage list are separate reads: a failing usage list must not hide the catalog.
  // `keepError`: the reload after a failed write must not wipe the message that explains it
  const load = useCallback(async (keepError = false): Promise<void> => {
    const [catalogResult, usageResult] = await Promise.allSettled([api.adminHouseRules(), api.houseRuleUsage()])
    if (catalogResult.status === 'fulfilled') {
      setRules(inOrder(catalogResult.value))
      if (!keepError) setError(null)
    } else {
      if (isUnauthorized(catalogResult.reason)) return onUnauthorized()
      setError(errorMessage(catalogResult.reason))
    }
    if (usageResult.status === 'fulfilled') {
      setUsage(usageResult.value)
      setUsageError(null)
    } else {
      if (isUnauthorized(usageResult.reason)) return onUnauthorized()
      setUsageError(errorMessage(usageResult.reason))
    }
  }, [onUnauthorized])

  useEffect(() => {
    void load()
  }, [load])

  /** One write at a time; a failure is shown here and the list is read again so it never shows a guess. */
  async function act(action: () => Promise<void>): Promise<boolean> {
    setBusy(true)
    setError(null)
    try {
      await action()
      return true
    } catch (caught) {
      if (isUnauthorized(caught)) {
        onUnauthorized()
        return false
      }
      setError(errorMessage(caught))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function reloadAfter(ok: boolean): Promise<void> {
    if (ok) {
      try {
        setRules(inOrder(await api.adminHouseRules()))
      } catch (caught) {
        if (isUnauthorized(caught)) return onUnauthorized()
        setError(errorMessage(caught))
      }
      return
    }
    await load(true)
  }

  async function toggle(rule: AdminHouseRuleDto): Promise<void> {
    await reloadAfter(await act(async () => void (await api.updateAdminHouseRule(rule.id, { enabled: !rule.enabled }))))
  }

  async function save(rule: AdminHouseRuleDto, draft: Draft): Promise<void> {
    const ok = await act(async () => void (await api.updateAdminHouseRule(rule.id, draft)))
    if (ok) setEditingId(null)
    await reloadAfter(ok)
  }

  async function create(draft: Draft): Promise<void> {
    const ok = await act(async () => void (await api.createAdminHouseRule(draft)))
    if (ok) setAdding(false)
    await reloadAfter(ok)
  }

  /**
   * Swap with the neighbour, then number the whole list 1..n and write only what changed, so the order is
   * unambiguous even when positions had gaps or ties.
   */
  async function move(index: number, by: -1 | 1): Promise<void> {
    if (rules === null) return
    const target = index + by
    const moved = rules[index]
    const other = rules[target]
    if (moved === undefined || other === undefined) return
    const next = [...rules]
    next[index] = other
    next[target] = moved
    const changes = next
      .map((rule, at) => ({ rule, position: at + 1 }))
      .filter((entry) => entry.rule.position !== entry.position)
    const ok = await act(async () => {
      try {
        for (const entry of changes) await api.updateAdminHouseRule(entry.rule.id, { position: entry.position })
      } catch (caught) {
        if (isUnauthorized(caught)) throw caught
        // Some of the writes may have gone through: say so, the list is read again below
        throw new Error(`Reorder failed, the list shows the current order. ${errorMessage(caught)}`)
      }
    })
    await reloadAfter(ok)
  }

  const mostUsed =
    usage === null
      ? []
      : [...usage].sort((a, b) => b.count - a.count || b.lastUsedAt.localeCompare(a.lastUsedAt)).slice(0, USAGE_SHOWN)

  return (
    <section className="panel" aria-labelledby="house-rules-admin-title">
      <h2 id="house-rules-admin-title">House rules</h2>
      <p className="muted">
        The rules creators can pick when they start a game. A change applies to games created from now on; a game
        keeps the text it was created with.
      </p>
      {error !== null && (
        <div className="error" role="alert">
          {error}
        </div>
      )}

      {rules === null && error === null && <p className="muted">Loading...</p>}
      {rules !== null && rules.length === 0 && <p className="muted">There are no rules in the list yet.</p>}
      {rules !== null && (
        <ul className="house-rule-admin-list" aria-label="House rule catalog">
          {rules.map((rule, index) => (
            <li key={rule.id} className={`house-rule-admin${rule.enabled ? '' : ' disabled'}`}>
              {editingId === rule.id ? (
                <RuleForm
                  heading={`Edit ${rule.title}`}
                  idPrefix={`hr-edit-${rule.id}`}
                  initial={{ title: rule.title, description: rule.description }}
                  submitLabel="Save"
                  busy={busy}
                  onSubmit={(draft) => void save(rule, draft)}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <>
                  <div className="house-rule-admin-text">
                    <strong>{rule.title}</strong>
                    <span>{rule.description}</span>
                    <span>
                      Used {times(rule.useCount)}
                      {rule.enabled ? '' : ' · Hidden from creators'}
                    </span>
                  </div>
                  <div className="house-rule-admin-meta">
                    <label>
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        disabled={busy}
                        aria-label={`Enabled: ${rule.title}`}
                        onChange={() => void toggle(rule)}
                      />
                      Enabled
                    </label>
                    <button type="button" disabled={busy} aria-label={`Edit ${rule.title}`} onClick={() => setEditingId(rule.id)}>
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={busy || index === 0}
                      aria-label={`Move ${rule.title} up`}
                      onClick={() => void move(index, -1)}
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      disabled={busy || index === rules.length - 1}
                      aria-label={`Move ${rule.title} down`}
                      onClick={() => void move(index, 1)}
                    >
                      Down
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="house-rule-admin-add">
        {adding ? (
          <RuleForm
            heading="Add rule"
            idPrefix="hr-new"
            initial={{ title: '', description: '' }}
            submitLabel="Create rule"
            busy={busy}
            onSubmit={(draft) => void create(draft)}
            onCancel={() => setAdding(false)}
          />
        ) : (
          <button type="button" disabled={busy} onClick={() => setAdding(true)}>
            Add rule
          </button>
        )}
      </div>

      <h3 style={{ marginTop: '1.2rem' }}>Most used (by text)</h3>
      {usageError !== null && (
        <div className="error" role="alert">
          The usage list could not be loaded: {usageError}
        </div>
      )}
      <p className="muted">
        Every rule a game was created with, catalog or written by the creator, counted by identical text (case and
        spacing ignored). Shown as typed.
      </p>
      {usage !== null && usage.length === 0 && <p className="muted">No game has used a house rule yet.</p>}
      {mostUsed.length > 0 && (
        <ol className="house-rule-usage" aria-label="Most used house rules">
          {mostUsed.map((entry) => (
            <li key={entry.normalizedKey}>
              <strong>{entry.title}</strong>: {entry.description} ({times(entry.count)}
              {entry.catalogId === null ? '' : ', from the list'})
            </li>
          ))}
        </ol>
      )}
      {usage !== null && usage.length > USAGE_SHOWN && (
        <p className="muted">
          Showing the {USAGE_SHOWN} most used of {usage.length} different rule texts.
        </p>
      )}
    </section>
  )
}
