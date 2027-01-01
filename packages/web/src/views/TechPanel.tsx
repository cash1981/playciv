/**
 * Techs.
 *
 * A researched technology is public once revealed and stays hidden until then
 * (Java: `PlayerAction.revealTech`, `getTechsForAllPlayers`). One tab per
 * player switches between the pyramids (issue #140); only the viewer's own tab
 * carries the hidden list with the Reveal and Remove controls.
 *
 * Choosing a tech to research (issue #168) is a set of level tabs (1-5) over a
 * card grid of that level's available techs — the old `<select>` combo box is
 * gone. No tab is selected by default, so a player sees their pyramid first
 * and opts into browsing a level rather than always landing on Level 1.
 * Clicking a card, from the grid or from a slot already in the pyramid, opens
 * a `ReferenceDialog`/`ReferenceCard` detail view with the card art and
 * `TECH_TEXT` (for levels 1-4), following the same pattern
 * `SocialPolicyPanel`'s card reference already uses. The Research button only
 * appears when the tech shown is still in `available` — a tech read from the
 * pyramid is already chosen, so there is nothing to research. Per-tech
 * effects are display text only; the engine does not enforce them, exactly as
 * that dialog's own note already says for social policies.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import { ASSISTED_TECH_ACTIONS, PORCELAIN_TOWER_ASSET_ID, activeWonderOwnerIds } from '@civ/engine'
import type { TechItem } from '@civ/engine'

import { errorMessage } from '../App.js'
import { useT } from '../i18n/index.js'
import { api } from '../lib/api.js'
import type { GameRevisionView, PlayerView } from '../lib/api.js'
import { AssistedActionButton, isCancelTechAction, pressOnce } from './AssistedActions.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'
import { TechTree } from './TechTree.js'
import type { TechTreePlacement, TechTreeTech } from './TechTree.js'
import { ItemCard, itemImageUrl } from './ItemCard.js'
import { tabPanelProps, usePanelTab } from './PanelStack.js'
import { PlayerTabs } from './PlayerTabs.js'
import type { PlayerTab } from './PlayerTabs.js'
import { ReferenceCard } from './ReferenceCard.js'
import { ReferenceDialog } from './ReferenceDialog.js'
import { Tabs } from './Tabs.js'
import { noRoomQuestion } from './techRoom.js'
import { TECH_TEXT } from './techText.js'
import './PlayerTabs.css'

type Level = 1 | 2 | 3 | 4 | 5
const LEVELS: readonly Level[] = [1, 2, 3, 4, 5]
const levelTabKey = (level: Level): string => String(level)

interface Props {
  readonly gameId: string
  readonly busy: boolean
  readonly run: (action: () => Promise<PlayerView | unknown>) => Promise<void>
  readonly view: PlayerView
  /** Bumped by GameView after each action, so the lists are fetched again. */
  readonly reloadCount: number
  readonly historical?: GameRevisionView | null
  /** Render the panel's own heading and page-level styling. The Research tab embeds only its content. */
  readonly standalone?: boolean
  /** A panel of its own to read the pyramids in, beside the Research tab: nothing in it changes the game. */
  readonly copy?: boolean
}

/** One player's tab: their public pyramid, and the hidden techs on the owner's. */
interface TechTab {
  readonly playerId: string
  readonly username: string
  readonly color: string | null
  readonly civilization: string | null
  /** An active Porcelain Tower: techs research for 5 less trade. */
  readonly porcelainTower: boolean
  readonly techs: readonly TechTreeTech[]
  readonly placements: readonly TechTreePlacement[]
  /** The same techs as `techs`, in full, so a pyramid click can open the detail dialog. */
  readonly techItems: readonly TechItem[]
  /** Only ever non-empty on the viewer's own tab. */
  readonly hiddenTechs: readonly TechItem[]
  /** Java: the public `numberOfTechsChosen`, shown in the opponent empty state. */
  readonly chosenCount: number
  readonly own: boolean
}

export function TechPanel({
  gameId,
  busy,
  run,
  view,
  reloadCount,
  historical = null,
  standalone = false,
  copy = false,
}: Props): React.JSX.Element {
  const t = useT()
  // The copy and the Research tab are on the page together, so their ids differ
  const prefix = copy ? 'tech-copy' : 'techs'
  const tabId = (key: string): string => `${prefix}-tab-${key}`
  const panelId = (key: string): string => `${prefix}-panel-${key}`
  const [available, setAvailable] = useState<readonly TechItem[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [activeLevel, setActiveLevel] = useState<Level | null>(null)
  const [detailTech, setDetailTech] = useState<TechItem | null>(null)
  /**
   * Whether `detailTech` came from the "available to research" grid, so the
   * Research button belongs on it. Tracked explicitly rather than re-deriving
   * from `available.some((tech) => tech.id === detailTech.id)`: `chooseTech`
   * copies the catalogue card's id verbatim, so a tech someone else has
   * already chosen keeps the same id it has in `available` for everyone who
   * has not chosen it — an id lookup alone would wrongly offer Research on a
   * tech read from another player's pyramid.
   */
  const [detailCanResearch, setDetailCanResearch] = useState(false)
  /** Set when the tech was opened from the viewer's own pyramid, hidden or revealed. */
  const [detailCanRemove, setDetailCanRemove] = useState(false)
  const detailOpenerRef = useRef<HTMLElement | null>(null)
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null)
  const requestEpoch = useRef(0)

  const load = useCallback(async () => {
    const epoch = ++requestEpoch.current
    try {
      const techs = await api.availableTechs(gameId)
      if (epoch !== requestEpoch.current) return
      setAvailable(techs)
      setLoadError(null)
    } catch (caught) {
      if (epoch !== requestEpoch.current) return
      setLoadError(errorMessage(caught))
    }
  }, [gameId])

  useEffect(() => {
    // The copy offers nothing to research
    if (copy) return
    if (historical !== null) {
      requestEpoch.current += 1
      setAvailable(historical.availableTechs)
      setLoadError(null)
      return
    }
    void load()
  }, [copy, historical, load, reloadCount])

  // Test fixtures for other panels omit the board
  const porcelainOwners = activeWonderOwnerIds(view.board?.pieces ?? [], PORCELAIN_TOWER_ASSET_ID, view.blockadedPieceIds ?? [])
  const tabs: readonly TechTab[] = [
    ...(view.you === null
      ? []
      : [
          {
            playerId: view.you.playerId,
            username: view.you.username,
            color: view.you.color,
            civilization: view.you.civilization?.name ?? null,
            porcelainTower: porcelainOwners.has(view.you.playerId),
            techs: view.you.techsChosen.map((tech) => ({
              name: tech.name,
              level: tech.level,
              hidden: tech.hidden,
              ...(tech.slot !== undefined ? { slot: tech.slot } : {}),
            })),
            placements: view.you.pyramidPlacements,
            techItems: view.you.techsChosen,
            hiddenTechs: view.you.techsChosen.filter((tech) => tech.hidden),
            chosenCount: view.you.techsChosen.length,
            own: true,
          },
        ]),
    ...view.opponents.map((opponent) => ({
      playerId: opponent.playerId,
      username: opponent.username,
      color: opponent.color,
      civilization: opponent.civilization?.name ?? null,
      porcelainTower: porcelainOwners.has(opponent.playerId),
      techs: opponent.revealedTechs.map((tech) => ({
        name: tech.name,
        level: tech.level,
        ...(tech.slot !== undefined ? { slot: tech.slot } : {}),
      })),
      placements: opponent.pyramidPlacements,
      techItems: opponent.revealedTechs,
      hiddenTechs: [],
      chosenCount: opponent.numberOfTechsChosen,
      own: false,
    })),
  ]
  const active = tabs.find((tab) => tab.playerId === selectedPlayerId) ?? tabs[0]
  const assistedAction = detailTech === null ? undefined : ASSISTED_TECH_ACTIONS.get(detailTech.name)
  const notreDame = view.you?.notreDame
  // The engine decides: why Research is refused for this tech now, if it is
  const researchRefusal = detailTech === null ? undefined : view.you?.researchRefusals?.[detailTech.name]
  const notreDameBlock =
    detailTech === null || notreDame === null || notreDame === undefined
      ? undefined
      : notreDame.status !== 'ready'
        ? notreDame.reason
        : notreDame.maxLevel === null || detailTech.level > notreDame.maxLevel
          ? `Notre-Dame: the second tech must be of level ${notreDame.maxLevel} or lower.`
          : undefined
  // The spectator's Techs panel is a tab when the panel stack shows tabs; its section id stays `techs`.
  const tab = usePanelTab('techs', 'Techs', 'techs', standalone)
  const tabbed = standalone && tab.tabbed

  const content = (
    <section
      {...(tabbed ? tabPanelProps('techs', 'techs', tab.active) : {})}
      {...(copy ? {} : { id: 'techs' })}
      className={standalone ? 'panel tech-panel' : 'tech-panel'}
      aria-label={standalone || copy ? undefined : 'Techs'}
      tabIndex={-1}
    >
      {standalone && !tabbed && <h2>Techs</h2>}
      {loadError !== null && <div className="error">{loadError}</div>}

      {!copy && <Tabs
        tabs={LEVELS.map((level) => ({ key: levelTabKey(level), label: `Level ${level}` }))}
        active={activeLevel === null ? '' : levelTabKey(activeLevel)}
        onSelect={(key) => {
          const level = Number(key) as Level
          // Clicking the already-active level again hides the grid and
          // returns to just the pyramid, instead of being stuck open once any
          // level has been picked.
          setActiveLevel((current) => (current === level ? null : level))
        }}
      />}
      {activeLevel !== null && (
        <ul className="card-grid">
          {available
            .filter((tech) => tech.level === activeLevel)
            .map((tech) => (
              <ItemCard
                key={tech.id}
                item={tech}
                role="button"
                tabIndex={0}
                onClick={(event) => {
                  detailOpenerRef.current = event.currentTarget
                  setDetailTech(tech)
                  setDetailCanResearch(true)
                  setDetailCanRemove(false)
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  detailOpenerRef.current = event.currentTarget
                  setDetailTech(tech)
                  setDetailCanResearch(true)
                  setDetailCanRemove(false)
                }}
              />
            ))}
          {available.filter((tech) => tech.level === activeLevel).length === 0 && (
            <li className="muted">No level {activeLevel} techs available to research.</li>
          )}
        </ul>
      )}

      {detailTech !== null && (
        <ReferenceDialog
          titleId="tech-detail-title"
          title={`${detailTech.name} — Level ${detailTech.level}`}
          returnFocusTo={detailOpenerRef}
          onClose={() => {
            setDetailTech(null)
            setDetailCanResearch(false)
            setDetailCanRemove(false)
          }}
        >
          <ReferenceCard
            name={detailTech.name}
            image={itemImageUrl(detailTech)}
            imageAlt={`${detailTech.name} tech card`}
          >
            {TECH_TEXT[detailTech.name] !== undefined && <p>{TECH_TEXT[detailTech.name]}</p>}
          </ReferenceCard>
          <p className="muted">
            Card text is shown for reference only; the engine records the chosen tech but does
            not enforce its effects.
          </p>
          {/* The same component and the same state as "Your actions"; own pyramid only. */}
          {detailCanRemove && assistedAction !== undefined && (
            <div className="row">
              <AssistedActionButton
                action={assistedAction}
                gameId={gameId}
                view={view}
                busy={busy}
                readOnly={historical !== null}
                run={run}
                reasonPlacement="inline"
                onBeforePress={
                  assistedAction === 'communism' || assistedAction === 'steamPower' || assistedAction === 'agriculture'
                    ? () => {
                        setDetailTech(null)
                        setDetailCanRemove(false)
                      }
                    : undefined
                }
                onDone={
                  isCancelTechAction(assistedAction)
                    ? () => {
                        setDetailTech(null)
                        setDetailCanRemove(false)
                      }
                    : undefined
                }
              />
            </div>
          )}
          {detailCanRemove && (
            <div className="row">
              <button
                disabled={busy}
                onClick={() => {
                  const techName = detailTech.name
                  setDetailTech(null)
                  setDetailCanRemove(false)
                  void run(() => api.removeTech(gameId, techName))
                }}
              >
                {t('General.Button.Remove')}
              </button>
            </div>
          )}
          {detailCanResearch && (
            <div className="row">
              <button
                disabled={busy || researchRefusal !== undefined}
                aria-describedby={researchRefusal === undefined ? undefined : 'research-refusal'}
                onClick={() => {
                  const techName = detailTech.name
                  // A tech with no room on the pyramid is a warning, not a refusal: the player may go on
                  const question = noRoomQuestion(view.you, detailTech)
                  if (question !== undefined && !window.confirm(question)) return
                  setDetailTech(null)
                  setDetailCanResearch(false)
                  void run(() => api.chooseTech(gameId, techName))
                }}
              >
                Research
              </button>
            </div>
          )}
          {/* Visible text, not a tooltip: a phone has no hover */}
          {detailCanResearch && researchRefusal !== undefined && (
            <p id="research-refusal" className="muted">
              {researchRefusal}
            </p>
          )}
          {detailCanResearch && notreDame !== null && notreDame !== undefined && (notreDame.status === 'ready' || notreDame.status === 'used') && (
            <div className="row">
              <button
                disabled={busy || notreDameBlock !== undefined}
                title={notreDameBlock ?? notreDame.reason}
                aria-describedby={notreDameBlock === undefined ? undefined : 'notre-dame-block'}
                onClick={() => {
                  const techName = detailTech.name
                  const question = noRoomQuestion(view.you, detailTech)
                  if (question !== undefined && !window.confirm(question)) return
                  setDetailTech(null)
                  setDetailCanResearch(false)
                  void pressOnce(
                    `${gameId}:${view.you?.playerId ?? ''}:notreDameResearch:${techName}`,
                    run,
                    (requestId) => api.actionWithArgs(gameId, 'notreDameResearch', requestId, view.rev, { techName }),
                    view,
                  )
                }}
              >
                Research as a second tech (Notre-Dame, 6 extra trade)
              </button>
              {notreDame.status === 'used' && <span className="tag">{t('General.Status.Used')}</span>}
            </div>
          )}
          {detailCanResearch && (notreDame?.status === 'ready' || notreDame?.status === 'used') && notreDameBlock !== undefined && (
            <p id="notre-dame-block" className="muted">
              {notreDameBlock}
            </p>
          )}
        </ReferenceDialog>
      )}

      <PlayerTabs
        tabs={tabs.map(
          ({ playerId, username, color }): PlayerTab => ({
            key: playerId,
            label: username,
            color,
          }),
        )}
        active={active?.playerId ?? ''}
        onSelect={setSelectedPlayerId}
        ariaLabel="Technologies by player"
        tabId={tabId}
        panelId={panelId}
      />

      {active !== undefined && (
        <div
          role="tabpanel"
          id={panelId(active.playerId)}
          aria-labelledby={tabId(active.playerId)}
        >
          {active.civilization !== null && <p className="muted">{active.civilization}</p>}
          <TechTree
            techs={active.techs}
            placements={active.placements}
            disabled={busy}
            civilization={active.civilization}
            porcelainTower={active.porcelainTower}
            onTechClick={(techName, opener) => {
              const item = active.techItems.find((candidate) => candidate.name === techName)
              if (item === undefined) return
              detailOpenerRef.current = opener
              setDetailTech(item)
              setDetailCanResearch(false)
              setDetailCanRemove(active.own && historical === null && !copy)
            }}
            {...(active.own && !copy
              ? {
                  onTechSlotChange: (techName: string, slot: Level) =>
                    void run(() => api.setTechSlot(gameId, techName, slot)),
                  onPlacementSlotChange: (name: string, slot: Level) =>
                    void run(() => api.setPyramidPlacementSlot(gameId, name, slot)),
                }
              : {})}
          />

          {copy ? null : active.own ? (
            <ul className="list scroll">
              {active.hiddenTechs.map((tech) => (
                <li key={tech.id}>
                  <span>{tech.name}</span>
                  <span className="muted">level {tech.level}</span>
                  <span className="tag hidden">hidden</span>
                  <span style={{ flex: 1 }} />
                  <button
                    className="small"
                    disabled={busy}
                    onClick={() => void run(() => api.revealTech(gameId, tech.name))}
                  >
                    Reveal now
                  </button>
                  <button
                    className="small"
                    disabled={busy}
                    onClick={() => void run(() => api.removeTech(gameId, tech.name))}
                  >
                    {t('General.Button.Remove')}
                  </button>
                </li>
              ))}
              {active.hiddenTechs.length > 0 && (
                <li className="muted" style={{ display: 'block' }}>
                  A tech you chose in Research is revealed automatically once every player has ended Research, so you do not need to reveal it. Use Reveal now to show it earlier, or for a tech you learned another way (for example in Start of Turn), which is not revealed automatically.
                </li>
              )}
              {active.hiddenTechs.length === 0 && (
                <li className="muted">
                  {active.chosenCount === 0
                    ? 'None chosen.'
                    : 'All researched techs are revealed.'}
                </li>
              )}
            </ul>
          ) : (
            active.techs.length === 0 && (
              <p className="muted">
                {active.chosenCount === 0
                  ? 'Has not researched any technologies.'
                  : 'Has researched technologies, but not revealed any.'}
              </p>
            )
          )}
        </div>
      )}
    </section>
  )
  return copy ? <CollapsiblePanel id="tech-copy" title="Tech tree" defaultOpen>{content}</CollapsiblePanel> : content
}
