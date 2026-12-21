import { Fragment } from 'react'
import type { AvailableAction, ResourcePaymentChoice, ResourcePaymentOption } from '@civ/engine'

export type ResourcePayment = NonNullable<AvailableAction['payment']>

export const paymentKey = (choice: ResourcePaymentChoice): string =>
  JSON.stringify(choice.second === undefined ? [choice.kind, choice.id, choice.resource] : [choice.kind, choice.id, choice.resource, choice.second])

const sourceKey = (choice: ResourcePaymentChoice): string => JSON.stringify([choice.kind, choice.id])

// The physical tokens or cards a payment takes: The Kremlin takes two, so another slot must not take either of them
const sourceIds = (choice: ResourcePaymentChoice): readonly string[] => choice.second === undefined ? [choice.id] : [choice.id, choice.second]

function optionsFor(payment: ResourcePayment, index: number): readonly ResourcePaymentOption[] {
  const cost = payment.cost[index]
  const seen = new Set<string>()
  return payment.options.filter((option) => {
    if (cost !== null) return option.choice.resource === cost
    // Any-resource costs need only one entry per physical payment, not one per
    // resource a Gift can represent. Do not spend Curie's one-shot substitute.
    if (option.usesCurie) return false
    const key = sourceKey(option.choice)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * The recipient of a Gift from Afar's coin token is carried next to the payment, keyed by its source (the card), not
 * inside `paymentKey`: choosing another recipient never changes which payment is selected. It is kept only while it is
 * still one of the option's recipients; with exactly one other player in the game that player is preselected.
 */
function giftToFor(option: ResourcePaymentOption, preferred: readonly ResourcePaymentChoice[]): string | undefined {
  const recipients = option.giftRecipients
  if (recipients === undefined) return undefined
  const kept = preferred.find((choice) => sourceKey(choice) === sourceKey(option.choice))?.giftTo
  if (kept !== undefined && recipients.some((recipient) => recipient.playerId === kept)) return kept
  return recipients.length === 1 ? recipients[0]?.playerId : undefined
}

/** True while a selected A Gift from Afar still has no recipient: the payment must not be sent yet. */
export function paymentIncomplete(selected: readonly ResourcePaymentOption[]): boolean {
  return selected.some((option) => option.giftRecipients !== undefined && (option.choice.giftTo === undefined || option.choice.giftTo === ''))
}

/**
 * Find a complete payment, preserving choices when possible, never reusing a token or card. A selected Gift keeps the
 * `giftTo` of the preferred choice for the same card (see {@link giftToFor}).
 */
export function resourcePaymentSelection(
  payment: ResourcePayment,
  preferred: readonly ResourcePaymentChoice[] = [],
  fixed?: { readonly index: number; readonly key: string },
): readonly ResourcePaymentOption[] {
  const find = (
    index: number,
    selected: readonly ResourcePaymentOption[],
    used: ReadonlySet<string>,
    curieUsed: boolean,
    withGifts: boolean,
  ): readonly ResourcePaymentOption[] | undefined => {
    if (index === payment.cost.length) return selected
    const wanted = preferred[index]
    const options = optionsFor(payment, index)
      .filter((option) => fixed?.index !== index || paymentKey(option.choice) === fixed.key)
      // A Gift from Afar gives a coin away: it is picked for the player only when it is chosen (kept from before or fixed) or when
      // nothing else can pay, never because it comes first in the list
      .filter((option) => withGifts || option.giftRecipients === undefined ||
        (wanted !== undefined && paymentKey(option.choice) === paymentKey(wanted)) || (fixed?.index === index && paymentKey(option.choice) === fixed.key))
      .sort((a, b) => {
        const rank = (option: ResourcePaymentOption): number =>
          wanted !== undefined && paymentKey(option.choice) === paymentKey(wanted) ? -1 : option.choice.kind === 'kremlin' ? 2 : option.choice.kind === 'card' ? 1 : 0
        return rank(a) - rank(b)
      })
    for (const option of options) {
      const sources = sourceIds(option.choice)
      // The Kremlin may pay once a turn, so only one slot can use it
      if (sources.some((source) => used.has(source)) || (curieUsed && option.usesCurie) ||
        (option.choice.kind === 'kremlin' && selected.some((chosen) => chosen.choice.kind === 'kremlin'))) continue
      const giftTo = giftToFor(option, preferred)
      const chosen = giftTo === undefined ? option : { ...option, choice: { ...option.choice, giftTo } }
      const next = find(index + 1, [...selected, chosen], new Set([...used, ...sources]), curieUsed || option.usesCurie === true, withGifts)
      if (next !== undefined) return next
    }
    return undefined
  }
  // First a payment without an unselected Gift from Afar; with one only when no other payment is complete
  return find(0, [], new Set(), false, false) ?? find(0, [], new Set(), false, true) ?? []
}

/** An already-confirmed payment must still exist verbatim; never silently replace it. */
export function paymentStillAvailable(payment: ResourcePayment, choices: readonly ResourcePaymentChoice[]): boolean {
  if (choices.length !== payment.cost.length) return false
  const selected = resourcePaymentSelection(payment, choices)
  return selected.length === choices.length && selected.every((option, index) => {
    const choice = choices[index]
    return choice !== undefined && paymentKey(option.choice) === paymentKey(choice)
  })
}

interface Props {
  readonly payment: ResourcePayment
  readonly selected: readonly ResourcePaymentOption[]
  readonly onChange: (choices: readonly ResourcePaymentChoice[]) => void
}

export function ResourcePaymentPicker({ payment, selected, onChange }: Props): React.JSX.Element {
  const choices = selected.map((option) => option.choice)
  const gifts = selected.filter((option) => option.giftRecipients !== undefined).length
  return (
    <span className="assisted-any-pick" role="group" aria-label="Resource payments">
      {payment.cost.map((_, index) => {
        const current = selected[index]
        const options = optionsFor(payment, index).filter((option) =>
          resourcePaymentSelection(payment, choices, { index, key: paymentKey(option.choice) }).length === payment.cost.length,
        )
        const giftOption = current?.giftRecipients === undefined ? undefined : current
        return (
          <Fragment key={index}>
          <select
            aria-label={`Resource ${index + 1}`}
            value={current === undefined ? '' : paymentKey(current.choice)}
            onChange={(event) => onChange(
              resourcePaymentSelection(payment, choices, { index, key: event.target.value }).map((option) => option.choice),
            )}
          >
            {current === undefined && <option value="">No available payment</option>}
            {options.map((option) => (
              <option key={paymentKey(option.choice)} value={paymentKey(option.choice)}>
                {option.label}
              </option>
            ))}
          </select>
          {giftOption?.giftRecipients !== undefined && (
            <select
              aria-label={`Who gets the coin token of A Gift from Afar${gifts > 1 ? ` (resource ${index + 1})` : ''}`}
              value={giftOption.choice.giftTo ?? ''}
              onChange={(event) => onChange(choices.map((choice, position) => {
                if (position !== index) return choice
                const { giftTo: _previous, ...rest } = choice
                return event.target.value === '' ? rest : { ...rest, giftTo: event.target.value }
              }))}
            >
              {giftOption.choice.giftTo === undefined && <option value="">Choose who gets the coin</option>}
              {giftOption.giftRecipients.map((recipient) => (
                <option key={recipient.playerId} value={recipient.playerId}>{recipient.username}</option>
              ))}
            </select>
          )}
          </Fragment>
        )
      })}
      <span className="muted">Choose tokens from your hand or player area, or a culture card to play and discard.{payment.options.some((option) => option.choice.kind === 'kremlin') && ' The Kremlin pays a Spy with any two of them.'}</span>
      {selected.length === payment.cost.length && paymentIncomplete(selected) && (
        <span role="status" className="assisted-warning">Choose which player gets the coin token of A Gift from Afar before you pay with it.</span>
      )}
      {selected.length !== payment.cost.length && (
        <span role="status" className="assisted-warning">A selected payment is no longer available, or you have too few usable resources. Choose the payments again.</span>
      )}
    </span>
  )
}
