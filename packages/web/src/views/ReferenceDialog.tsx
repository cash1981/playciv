/**
 * A card reference in a modal — governments and social policies.
 *
 * Shared so every reference behaves the same: a dimmed backdrop, dialog
 * semantics, a Close button, a Tab focus trap, Escape to close, and focus
 * returned to the control that opened it when the dialog goes away. The caller
 * supplies the title, the intro copy and the cards (`ReferenceCard`).
 *
 * A reference is public player aid: callers pass the whole card catalogue, never
 * a player's hidden choice.
 */

import { useEffect, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'

import { useT } from '../i18n/index.js'

interface Props {
  /** Names the heading for `aria-labelledby`; must be unique on the page. */
  readonly titleId: string
  readonly title: string
  readonly onClose: () => void
  /** The control that opened the dialog; it regains focus when this unmounts. */
  readonly returnFocusTo?: RefObject<HTMLElement | null>
  /** What takes focus when the dialog opens; Close when absent or not mounted. */
  readonly initialFocus?: RefObject<HTMLElement | null>
  readonly className?: string
  readonly children: ReactNode
}

export function ReferenceDialog({
  titleId,
  title,
  onClose,
  returnFocusTo,
  initialFocus,
  className,
  children,
}: Props): React.JSX.Element {
  const t = useT()
  const dialogRef = useRef<HTMLElement | null>(null)
  const closeRef = useRef<HTMLButtonElement | null>(null)
  // Kept in a ref so a fresh `onClose` each render cannot re-run the effect and
  // steal focus back to Close while the dialog is open.
  const onCloseRef = useRef(onClose)
  // The control that had focus when the dialog opened is the one that opened it; a
  // shared `returnFocusTo` ref can point at another row's button.
  const openerRef = useRef<Element | null>(typeof document === 'undefined' ? null : document.activeElement)
  onCloseRef.current = onClose

  useEffect(() => {
    ;(initialFocus?.current ?? closeRef.current)?.focus({ preventScroll: true })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab' || event.defaultPrevented) return
      const dialog = dialogRef.current
      if (dialog === null) return
      const active = document.activeElement
      // Another modal (e.g. ChoiceDialog on top of a tech reference) owns Tab while it holds focus.
      if (active instanceof Element && active.closest('[role="dialog"]') !== null && !dialog.contains(active)) {
        return
      }
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]):not([disabled])',
        ),
      )
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (first === undefined || last === undefined) return
      if (!dialog.contains(active)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus({ preventScroll: true })
      } else if (event.shiftKey && active === first) {
        event.preventDefault()
        last.focus({ preventScroll: true })
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus({ preventScroll: true })
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  // Return focus as the dialog goes away, never on mount. `returnFocusTo` is a
  // ref object the caller keeps stable across renders, so this cleanup only
  // runs on close.
  useEffect(() => {
    const target = returnFocusTo
    return () => {
      const opener = openerRef.current
      const back =
        opener instanceof HTMLElement && opener.isConnected && opener.matches('button, a, [role="button"]')
          ? opener
          : target?.current
      back?.focus({ preventScroll: true })
    }
  }, [returnFocusTo])

  return (
    <div className="reference-backdrop" role="presentation" onClick={onClose}>
      <section
        ref={dialogRef}
        className={className === undefined ? 'reference' : `reference ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="reference-heading">
          <h2 id={titleId}>{title}</h2>
          <button ref={closeRef} type="button" onClick={onClose}>
            {t('General.Button.Close')}
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}
