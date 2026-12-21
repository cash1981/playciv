/**
 * The tech pyramid.
 *
 * Model: `old-civ-web/app/views/partials/techtree.html` and
 * `TechController.getChosenTech` / `getAvailableTech`. Five rows, level 1 at
 * the base with 5 slots, narrowing to level 5 at the apex with 1 slot. A
 * researched slot shows the card art (issue #168), with the name kept as
 * `title`/text underneath as a fallback; an empty slot shows the trade cost
 * for that level (`researchTradeCostOf`, 3 less for the Japanese, 5 less with the Porcelain Tower). The component only lays out
 * whatever list of techs it is given — it does not know or care whether those are the viewer's own or a
 * public set, so it deliberately does not import the engine `Item` type or
 * `itemImage()`. The file name is built inline instead, following the same
 * rule as `itemImage()`'s `tech` case in `item.ts`.
 *
 * A tech's displayed row can differ from its real `level` (Nikola Tesla), and
 * a Great Person can occupy a row as a blank placement (Sir Isaac Newton) —
 * see `docs/agents/decisions.md` ("Board and manual bookkeeping"). Both
 * are unenforced and unlogged by design; this component only renders the
 * stepper controls when the caller provides the matching `onXSlotChange` prop
 * (only the viewer's own pyramid does).
 *
 * A researched slot is also clickable when `onTechClick` is given, so a
 * player can read a tech's own card text after choosing it, not only while
 * browsing the level tabs. The stepper buttons stop the click from bubbling
 * so moving a tech does not also open its detail view.
 */

import { JAPANESE_RESEARCH_DISCOUNT, PORCELAIN_TOWER_RESEARCH_DISCOUNT, PYRAMID_PLACES, hasResearchDiscount, researchTradeCostOf } from '@civ/engine'

type Level = 1 | 2 | 3 | 4 | 5

/** Mirrors `itemImage()`'s `tech` case: `${name}.jpg` with spaces stripped. */
export function techCardImageUrl(name: string): string {
  return `/items/${encodeURIComponent(`${name}.jpg`.replace(/ /g, ''))}`
}

/** The generic, name-independent card back for any placed Great Person. */
const GREAT_PERSON_PLACEMENT_IMAGE = '/items/greatperson_back.jpg'

export interface TechTreeTech {
  readonly name: string
  readonly level: Level
  /** Set on the viewer's own pyramid to mark a tech nobody else can see yet. */
  readonly hidden?: boolean
  /** Where a Great Person (Nikola Tesla) has moved this tech's display row. */
  readonly slot?: Level
}

/**
 * A Great Person placed face-down as a blank pyramid occupant (Sir Isaac
 * Newton). `name` is present only on the viewer's own pyramid — the card is
 * placed facedown as a blank tech card, so an opponent's projection carries
 * the slot only, never the identity of the placed card.
 */
export interface TechTreePlacement {
  readonly name?: string
  readonly slot: Level
}

/** Shown in place of the real name when an opponent's placement has none. */
const BLANK_PLACEMENT_LABEL = 'Blank tech card'

interface Props {
  readonly techs: readonly TechTreeTech[]
  readonly placements?: readonly TechTreePlacement[]
  readonly disabled?: boolean
  /** The civilization of the pyramid's owner: the Japanese research for 3 less trade. */
  readonly civilization?: string | null | undefined
  /** Whether the pyramid's owner has an active Porcelain Tower: techs research for 5 less trade. */
  readonly porcelainTower?: boolean
  /** Present only on the viewer's own pyramid. */
  readonly onTechSlotChange?: (techName: string, slot: Level) => void
  readonly onPlacementSlotChange?: (name: string, slot: Level) => void
  /** Opens a researched tech's detail view; offered on any visible pyramid. */
  readonly onTechClick?: (techName: string, opener: HTMLElement) => void
}

function discountNote(japanese: boolean, porcelainTower: boolean): string {
  if (japanese && porcelainTower) {
    return `Japanese and Porcelain Tower: ${JAPANESE_RESEARCH_DISCOUNT + PORCELAIN_TOWER_RESEARCH_DISCOUNT} less`
  }
  return porcelainTower ? `Porcelain Tower: ${PORCELAIN_TOWER_RESEARCH_DISCOUNT} less` : `Japanese: ${JAPANESE_RESEARCH_DISCOUNT} less`
}

// Level 1 is the base of the pyramid (rendered last, more slots); level 5 is
// the apex (rendered first, fewer slots). "Lower"/"higher" in the stepper
// labels below refer to the row number, matching this order.
const LEVELS_APEX_FIRST: readonly Level[] = [5, 4, 3, 2, 1]

export function TechTree({
  techs,
  placements = [],
  disabled,
  civilization,
  porcelainTower = false,
  onTechSlotChange,
  onPlacementSlotChange,
  onTechClick,
}: Props): React.JSX.Element {
  return (
    <div className="tech-pyramid">
      {LEVELS_APEX_FIRST.map((level) => {
        const slots = PYRAMID_PLACES[level] ?? 0
        const researched = techs.filter((tech) => (tech.slot ?? tech.level) === level)
        const placed = placements.filter((placement) => placement.slot === level)
        const emptyCount = Math.max(slots - researched.length - placed.length, 0)
        const cost = researchTradeCostOf(level, civilization, porcelainTower)
        const discounted = cost !== null && cost !== researchTradeCostOf(level)

        return (
          <div className="tech-pyramid-row" key={level}>
            {researched.map((tech) => {
              const slot = tech.slot ?? tech.level
              return (
                <div
                  key={tech.name}
                  className={tech.hidden === true ? 'tech-slot researched hidden' : 'tech-slot researched'}
                  title={tech.name}
                  role={onTechClick !== undefined ? 'button' : undefined}
                  tabIndex={onTechClick !== undefined ? 0 : undefined}
                  onClick={
                    onTechClick === undefined
                      ? undefined
                      : (event) => onTechClick(tech.name, event.currentTarget)
                  }
                  onKeyDown={
                    onTechClick === undefined
                      ? undefined
                      : (event) => {
                          // An Enter/Space keydown on a focused stepper button bubbles
                          // up here before the button's own click-on-activate default
                          // action runs, so without this guard `preventDefault()` below
                          // would cancel that button's activation and open the dialog
                          // instead of moving the tech. Mouse clicks on the stepper never
                          // reach this element's onClick at all — its own
                          // `stopPropagation` handles that path.
                          if (event.target !== event.currentTarget) return
                          if (event.key !== 'Enter' && event.key !== ' ') return
                          event.preventDefault()
                          onTechClick(tech.name, event.currentTarget)
                        }
                  }
                >
                  <img
                    className="tech-slot-image"
                    src={techCardImageUrl(tech.name)}
                    alt=""
                    onError={(event) => {
                      // A missing file should leave the name readable, not a broken icon.
                      event.currentTarget.style.display = 'none'
                    }}
                  />
                  <span className="tech-slot-label">{tech.name}</span>
                  {onTechSlotChange !== undefined && (
                    <span className="tech-slot-move" onClick={(event) => event.stopPropagation()}>
                      <button
                        type="button"
                        className="small"
                        disabled={disabled === true || slot <= 1}
                        aria-label={`Move ${tech.name} to a lower pyramid row`}
                        onClick={() => onTechSlotChange(tech.name, (slot - 1) as Level)}
                      >
                        ▼
                      </button>
                      <button
                        type="button"
                        className="small"
                        disabled={disabled === true || slot >= 5}
                        aria-label={`Move ${tech.name} to a higher pyramid row`}
                        onClick={() => onTechSlotChange(tech.name, (slot + 1) as Level)}
                      >
                        ▲
                      </button>
                    </span>
                  )}
                </div>
              )
            })}
            {placed.map((placement, index) => {
              const label = placement.name ?? BLANK_PLACEMENT_LABEL
              return (
                <div
                  key={placement.name ?? `placement-${level}-${index}`}
                  className="tech-slot researched placement"
                  title={label}
                >
                  <img
                    className="tech-slot-image"
                    src={GREAT_PERSON_PLACEMENT_IMAGE}
                    alt={label}
                    onError={(event) => {
                      // A missing file should leave the label readable, not a broken icon.
                      event.currentTarget.style.display = 'none'
                    }}
                  />
                  <span className="tech-slot-label">{label}</span>
                  {onPlacementSlotChange !== undefined &&
                    placement.name !== undefined &&
                    (() => {
                      const placementName = placement.name
                      return (
                        <span className="tech-slot-move">
                          <button
                            type="button"
                            className="small"
                            disabled={disabled === true || placement.slot <= 1}
                            aria-label={`Move ${placementName} to a lower pyramid row`}
                            onClick={() => onPlacementSlotChange(placementName, (placement.slot - 1) as Level)}
                          >
                            ▼
                          </button>
                          <button
                            type="button"
                            className="small"
                            disabled={disabled === true || placement.slot >= 5}
                            aria-label={`Move ${placementName} to a higher pyramid row`}
                            onClick={() => onPlacementSlotChange(placementName, (placement.slot + 1) as Level)}
                          >
                            ▲
                          </button>
                        </span>
                      )
                    })()}
                </div>
              )
            })}
            {Array.from({ length: emptyCount }, (_unused, index) => (
              <div
                key={`empty-${level}-${index}`}
                className="tech-slot available"
                title={
                  cost === null
                    ? undefined
                    : `${cost} trade needed to learn a level ${level} tech${discounted ? ` (${discountNote(hasResearchDiscount(civilization), porcelainTower)})` : ''}`
                }
              >
                {cost ?? ''}
              </div>
            ))}
          </div>
        )
      })}
    </div>
  )
}
