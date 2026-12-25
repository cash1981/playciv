// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { Item } from '../lib/api.js'
import { ItemCard, itemImageUrl } from './ItemCard.js'

const artillery: Item = {
  kind: 'artillery',
  sheetName: 'ARTILLERY',
  id: 'unit-1',
  itemNumber: 43,
  description: null,
  used: false,
  hidden: false,
  ownerId: 'player-cash1981',
  attack: 1,
  health: 3,
  level: 0,
  killed: false,
  inBattle: false,
}

describe('ItemCard', () => {
  it('looks up the image from the item passed in, not from labelOverride', () => {
    // itemImage() builds the filename from the item's own attack/health
    // (e.g. "Artillery1.3.png"). A caller showing a different live value —
    // an arena unit's current stats, edited away from the card's own — must
    // not be able to point the lookup at a file that does not exist by
    // passing a labelOverride (issue #71 follow-up: this broke the art).
    const markup = renderToStaticMarkup(
      <ItemCard item={artillery} labelOverride="Artillery 9.9" />,
    )
    const url = itemImageUrl(artillery)
    expect(url).not.toBeNull()
    expect(markup).toContain(url ?? '')
    expect(markup).not.toContain('Artillery9.9')
    expect(markup).toContain('Artillery 9.9')
  })

  it('falls back to the computed label when no override is given', () => {
    const markup = renderToStaticMarkup(<ItemCard item={artillery} />)
    expect(markup).toContain('Artillery 1.3')
  })
})

/** The text of rendered markup, read through the DOM rather than by stripping tags. */
function textOf(markup: string): string {
  const holder = document.createElement('div')
  holder.innerHTML = markup
  return holder.textContent ?? ''
}

describe('ItemCard civ', () => {
  const greeks: Item = {
    kind: 'civ',
    sheetName: 'CIV',
    id: 'civ-1',
    itemNumber: 5,
    description: 'Greek text',
    used: false,
    hidden: false,
    ownerId: 'p1',
    name: 'Greeks',
    type: null,
    startingTech: {
      kind: 'tech',
      sheetName: 'LEVEL_1_TECH',
      id: 't-1',
      itemNumber: 6,
      description: null,
      used: false,
      hidden: true,
      ownerId: null,
      name: 'Democracy',
      type: null,
      level: 1,
    },
  }

  it('shows the starting tech and its level (issue #388)', () => {
    const markup = renderToStaticMarkup(<ItemCard item={greeks} />)
    // Only the label is marked up, so read the text with the tags stripped
    expect(textOf(markup)).toContain('Starting Tech: Democracy (2nd level)')
    expect(markup).toContain('<strong>Starting Tech:</strong>')
    // It closes the caption, after the description
    expect(markup.indexOf('Starting Tech')).toBeGreaterThan(markup.indexOf('Greek text'))
  })

  it('does not show it on a public face', () => {
    const markup = renderToStaticMarkup(<ItemCard item={greeks} reveal="public" />)
    expect(markup).not.toContain('Starting Tech')
  })

  it('says a culture card\'s level in its caption', () => {
    const card = { kind: 'cultureII', sheetName: 'CULTURE_2', id: 'c1', name: 'Migrants', itemNumber: 7, description: null, used: false, hidden: true, ownerId: 'me' } as unknown as Item
    const markup = renderToStaticMarkup(<ItemCard item={card} />)
    expect(markup).toContain('Culture · Level 2 · #7')
    expect(markup).not.toContain('CULTURE_2')
  })
})
