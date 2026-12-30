/**
 * Wonders across all three eras in print order, with printed text, production
 * cost and optional tech discount.
 */

import type { WonderItem } from '../item.js'

export type WonderEra = WonderItem['type']

export interface WonderDiscount {
  readonly tech: string
  readonly cost: number
}

export interface WonderDefinition {
  readonly name: string
  readonly type: WonderEra
  readonly description: string
  readonly cost: number
  readonly discount?: WonderDiscount
}

export const WONDERS: readonly WonderDefinition[] = [
  {
    name: 'Chichen Itza',
    type: 'Ancient',
    description: 'City Management: Each of your cities produces an extra 3 hammers.',
    cost: 15,
    discount: { tech: 'Currency', cost: 10 },
  },
  {
    name: 'Statue of Zeus',
    type: 'Ancient',
    description: 'Combat Bonus : +6',
    cost: 15,
  },
  {
    name: 'Stonehenge',
    type: 'Ancient',
    description: 'Start of Turn: Gain 1 culture.',
    cost: 10,
  },
  {
    name: 'The Colossus',
    type: 'Ancient',
    description: 'Start of Turn: Gain 3 trade.',
    cost: 15,
    discount: { tech: 'Metalworking', cost: 10 },
  },
  {
    name: 'The Great Lighthouse',
    type: 'Ancient',
    description: 'Each empty water square in the outskirts of your cities generates 1 extra trade.',
    cost: 15,
    discount: { tech: 'Navigation', cost: 10 },
  },
  {
    name: 'The Great Wall',
    type: 'Ancient',
    description: 'When you lose a battle, your opponent gains one less loot.\nStart of Turn: Build city walls in one of your cities for free.',
    cost: 15,
    discount: { tech: 'Masonry', cost: 10 },
  },
  {
    name: 'The Hanging Gardens',
    type: 'Ancient',
    description: 'Start of Turn: Build a figure in the square containing the Hanging Gardens for free.',
    cost: 15,
    discount: { tech: 'Animal Husbandry', cost: 10 },
  },
  {
    name: 'The Oracle',
    type: 'Ancient',
    description: 'Battle: Your opponent must play with his or her hand faceup for you to see.',
    cost: 15,
    discount: { tech: 'Code of Laws', cost: 10 },
  },
  {
    name: 'The Pyramids',
    type: 'Ancient',
    description: "Unlock all governments. You are immune to Anarchy. If obsoleted, revert to a government you've unlocked normally.",
    cost: 15,
    discount: { tech: 'Pottery', cost: 10 },
  },
  {
    name: 'Angkor Wat',
    type: 'Medieval',
    description: 'City Management: Once per turn, as a city action, you may harvest twice with that city (even from the same square twice).',
    cost: 20,
    // The old spreadsheet listed 10 with Theology; the card and human ruling say 15.
    discount: { tech: 'Theology', cost: 15 },
  },
  {
    name: 'Brandenburg Gate',
    type: 'Medieval',
    description: "Enemy figures cannot end their movement in your cities' outskirts. Any enemies already in your city outskirts must move out when able.",
    cost: 15,
  },
  {
    name: 'Himeji Samurai Castle',
    type: 'Medieval',
    description: 'Battle: All of your units are +1 strength.',
    cost: 20,
    discount: { tech: 'Monarchy', cost: 15 },
  },
  {
    name: "Leonardo's Workshop",
    type: 'Medieval',
    description: 'City Management : Your unit cards never cost more than 5 hammers to build',
    cost: 20,
    discount: { tech: 'Mathematics', cost: 15 },
  },
  {
    name: 'Machu Pichu',
    type: 'Medieval',
    description: 'Start of Turn: Once per turn, after you invest a coin, gain 1 resource of your choice from the market.',
    cost: 20,
    discount: { tech: 'Irrigation', cost: 15 },
  },
  {
    name: 'Notre-Dame',
    type: 'Medieval',
    description: 'Research : When researching a tech, you may spend 6 extra trades to learn a second tech of the same level or lower.',
    cost: 20,
    discount: { tech: 'Education', cost: 15 },
  },
  {
    name: 'Porcelain Tower',
    type: 'Medieval',
    description: 'Research: Techs cost you 5 less trade to research. You may still only research once per turn.',
    cost: 20,
    discount: { tech: 'Construction', cost: 15 },
  },
  {
    name: 'Taj Mahal',
    type: 'Medieval',
    description: "Start of Turn: Build a building you've unlocked in one of your cities for free.",
    cost: 20,
    discount: { tech: 'Chivalry', cost: 15 },
  },
  {
    name: 'The Louvre',
    type: 'Medieval',
    description: 'Start of Turn: Gain 3 culture.',
    cost: 20,
    discount: { tech: 'Printing Press', cost: 15 },
  },
  {
    name: 'Big Ben',
    type: 'Modern',
    description: 'Start of Turn: Gain one of every resource in the market.',
    cost: 25,
    discount: { tech: 'Banking', cost: 20 },
  },
  {
    name: 'Cristo Redentor',
    type: 'Modern',
    description: 'Your culture hand size is increased by 4.\nStart of Turn: Draw two culture events from the deck of your choice.',
    cost: 25,
    discount: { tech: 'Mass Media', cost: 15 },
  },
  {
    name: 'Panama Canal',
    type: 'Modern',
    description: 'Start of Turn: Add 1 coin token to this wonder.',
    cost: 25,
    discount: { tech: 'Engineering', cost: 20 },
  },
  {
    name: 'Statue of Liberty',
    type: 'Modern',
    description: 'Start of Turn: Research one tech known by any other player for free. You may still research normally this turn.',
    cost: 25,
    discount: { tech: 'Metal Casting', cost: 20 },
  },
  {
    name: 'Sydney Opera House',
    type: 'Modern',
    description: 'Start of Turn: Advance one space on the culture track for free.',
    cost: 25,
  },
  {
    name: 'The Internet',
    type: 'Modern',
    description: 'The maximum number of coins you can add to each of your techs is increased by 2.',
    cost: 25,
    discount: { tech: 'Computers', cost: 15 },
  },
  {
    name: 'The Kremlin',
    type: 'Modern',
    description: 'Any Time: Once per turn, you may spend any two resources instead of a spy.',
    cost: 25,
    discount: { tech: 'Communism', cost: 20 },
  },
  {
    name: 'The Pentagon',
    type: 'Modern',
    description: 'Battle : Your units cannot be trumped.',
    cost: 25,
    discount: { tech: 'Ballistics', cost: 15 },
  },
  {
    name: 'United Nations',
    type: 'Modern',
    description: 'Any Time: Culture events cannot target you against your will.',
    cost: 20,
  },
]
