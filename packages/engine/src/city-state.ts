/** City action icons from the City-states sheet. The player chooses the resource for CS5. */
interface CityStateIcons {
  readonly production: number
  readonly trade: number
  readonly culture: number
  readonly resourceChoice: boolean
}

export const CITY_STATE_ICONS: Readonly<Record<string, CityStateIcons>> = {
  'city-states/cs1': { production: 0, trade: 3, culture: 0, resourceChoice: false },
  'city-states/cs2': { production: 0, trade: 0, culture: 3, resourceChoice: false },
  'city-states/cs3': { production: 1, trade: 0, culture: 0, resourceChoice: false },
  'city-states/cs4': { production: 0, trade: 0, culture: 1, resourceChoice: false },
  'city-states/cs5': { production: 1, trade: 1, culture: 0, resourceChoice: true },
}
