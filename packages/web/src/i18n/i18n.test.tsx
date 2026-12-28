// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { I18nProvider, createTranslator, formatMessage, t, tPlural, useI18n, useT, useTPlural } from './index.js'
import type { PlainMessageKey } from './index.js'

afterEach(cleanup)

const sampleCatalog = {
  'Greeting.Simple': 'Hello',
  'Greeting.Named': 'Hello, {name}!',
  'Greeting.Hyphen': 'Hi {first-name}',
  'Greeting.Turn': '{player} ended turn {turn}',
  'Cards.Remaining.one': '{count} card',
  'Cards.Remaining.other': '{count} cards',
  'Cards.PlayerRemaining.one': '{player} has {count} card',
  'Cards.PlayerRemaining.other': '{player} has {count} cards',
} as const

const russianDefaultCatalog = {
  'Items.few': '{count} элемента ({kind})',
  'Items.other': '{count} элементов',
} as const

describe('i18n default catalog', () => {
  it('looks up default English messages by key', () => {
    expect(t('General.Button.Cancel')).toBe('Cancel')
    expect(t('General.Button.Ok')).toBe('OK')
    expect(t('General.Status.Working')).toBe('Working …')
    expect(t('Footer.Copyright')).toBe('Copyright \u00a9 2015\u20132026 by Shervin Asgari. All rights reserved.')
    expect(tPlural('General.Field.CharactersLeft', 1)).toBe('1 character left')
    expect(tPlural('General.Field.CharactersLeft', 49)).toBe('49 characters left')
  })
})

describe('formatMessage and createTranslator interpolation', () => {
  it('interpolates single and multiple named parameters including numbers', () => {
    const tr = createTranslator(sampleCatalog)
    expect(tr.t('Greeting.Simple')).toBe('Hello')
    expect(tr.t('Greeting.Named', { name: 'Ada' })).toBe('Hello, Ada!')
    expect(tr.t('Greeting.Turn', { player: 'Alice', turn: 3 })).toBe('Alice ended turn 3')
  })

  it('preserves special replacement sequences verbatim', () => {
    const tr = createTranslator(sampleCatalog)
    expect(tr.t('Greeting.Named', { name: '$& $1 $$' })).toBe('Hello, $& $1 $$!')
  })

  it('leaves placeholders untouched when no runtime parameter is provided', () => {
    expect(formatMessage('Hello, {name} and {other}!', { name: 'Bob' })).toBe('Hello, Bob and {other}!')
    expect(formatMessage('Plain text')).toBe('Plain text')
  })

  it('ignores Object.prototype property names in placeholder lookup', () => {
    expect(formatMessage('Hello {toString} {constructor}', { name: 'Ada' })).toBe(
      'Hello {toString} {constructor}',
    )
  })

  it('supports hyphenated placeholder names matching ParamNames', () => {
    const tr = createTranslator(sampleCatalog)
    expect(tr.t('Greeting.Hyphen', { 'first-name': 'Ada' })).toBe('Hi Ada')
  })
})

describe('locale overrides and fallback', () => {
  it('uses translated strings when present and falls back to the default catalog', () => {
    const tr = createTranslator(sampleCatalog, {
      locale: 'ru',
      messages: {
        'Greeting.Simple': 'Привет',
      },
    })
    expect(tr.locale).toBe('ru')
    expect(tr.t('Greeting.Simple')).toBe('Привет')
    expect(tr.t('Greeting.Named', { name: 'Ada' })).toBe('Hello, Ada!')
  })

  it('preserves an explicit empty-string override instead of falling back', () => {
    const tr = createTranslator(sampleCatalog, {
      locale: 'ru',
      messages: {
        'Greeting.Simple': '',
      },
    })
    expect(tr.t('Greeting.Simple')).toBe('')
  })
})

describe('pluralization via Intl.PluralRules', () => {
  it('selects English singular and plural forms', () => {
    const tr = createTranslator(sampleCatalog)
    expect(tr.tPlural('Cards.Remaining', 0)).toBe('0 cards')
    expect(tr.tPlural('Cards.Remaining', 1)).toBe('1 card')
    expect(tr.tPlural('Cards.Remaining', 2)).toBe('2 cards')
  })

  it('supports Russian one/few/many plural categories', () => {
    const tr = createTranslator(sampleCatalog, {
      locale: 'ru',
      messages: {
        'Cards.Remaining.one': '{count} карта',
        'Cards.Remaining.few': '{count} карты',
        'Cards.Remaining.many': '{count} карт',
        'Cards.Remaining.other': '{count} карты',
      },
    })
    expect(tr.tPlural('Cards.Remaining', 1)).toBe('1 карта')
    expect(tr.tPlural('Cards.Remaining', 2)).toBe('2 карты')
    expect(tr.tPlural('Cards.Remaining', 3)).toBe('3 карты')
    expect(tr.tPlural('Cards.Remaining', 4)).toBe('4 карты')
    expect(tr.tPlural('Cards.Remaining', 5)).toBe('5 карт')
    expect(tr.tPlural('Cards.Remaining', 11)).toBe('11 карт')
    expect(tr.tPlural('Cards.Remaining', 20)).toBe('20 карт')
    expect(tr.tPlural('Cards.Remaining', 21)).toBe('21 карта')
  })

  it('uses defaultLocale plural rules when a partial locale falls back at count 21', () => {
    const tr = createTranslator(sampleCatalog, {
      locale: 'ru',
      messages: {},
    })
    // In Russian 21 is "one", but English fallback must select "other" ("21 cards").
    expect(tr.tPlural('Cards.Remaining', 21)).toBe('21 cards')
  })

  it('interpolates extra parameters alongside count including zero', () => {
    const tr = createTranslator(sampleCatalog)
    expect(tr.tPlural('Cards.PlayerRemaining', 0, { player: 'Alice' })).toBe('Alice has 0 cards')
    expect(tr.tPlural('Cards.PlayerRemaining', 1, { player: 'Alice' })).toBe('Alice has 1 card')
    expect(tr.tPlural('Cards.PlayerRemaining', 4, { player: 'Alice' })).toBe('Alice has 4 cards')
  })

  it('falls back to active locale .other when a category such as ru few is omitted', () => {
    const tr = createTranslator(sampleCatalog, {
      locale: 'ru',
      messages: {
        'Cards.Remaining.one': '{count} карта',
        'Cards.Remaining.other': '{count} карт (запас)',
      },
    })
    expect(tr.tPlural('Cards.Remaining', 2)).toBe('2 карт (запас)')
  })

  it('supports a non-English defaultLocale with extra params declared only in .few', () => {
    const ruTr = createTranslator(russianDefaultCatalog, { defaultLocale: 'ru' })
    expect(ruTr.tPlural('Items', 2, { kind: 'карта' })).toBe('2 элемента (карта)')
    expect(ruTr.tPlural('Items', 5, { kind: 'карта' })).toBe('5 элементов')
  })

  it('falls back to English plural rules for an invalid locale tag without throwing', () => {
    const activeInvalid = createTranslator(sampleCatalog, {
      locale: 'invalid_locale_tag!!!',
      messages: {},
    })
    expect(activeInvalid.tPlural('Cards.Remaining', 1)).toBe('1 card')
    expect(activeInvalid.tPlural('Cards.Remaining', 5)).toBe('5 cards')

    const defaultInvalid = createTranslator(sampleCatalog, {
      defaultLocale: 'invalid_locale_tag!!!',
    })
    expect(defaultInvalid.tPlural('Cards.Remaining', 1)).toBe('1 card')
    expect(defaultInvalid.tPlural('Cards.Remaining', 5)).toBe('5 cards')
  })

  it('enforces keys and parameters at compile time', () => {
    const tr = createTranslator(sampleCatalog)
    const ruTr = createTranslator(russianDefaultCatalog, { defaultLocale: 'ru' })
    const check = false
    if (check) {
      // @ts-expect-error unknown key must fail typecheck
      tr.t('Missing.Key')
      // @ts-expect-error missing required param must fail typecheck
      tr.t('Greeting.Named')
      // @ts-expect-error unexpected param on paramless key must fail typecheck
      tr.t('Greeting.Simple', { name: 'Ada' })
      // @ts-expect-error wrong param name must fail typecheck
      tr.t('Greeting.Named', { wrong: 'Ada' })
      // @ts-expect-error missing extra param on tPlural must fail typecheck
      tr.tPlural('Cards.PlayerRemaining', 2)
      // @ts-expect-error missing extra param declared only in .few must fail typecheck
      ruTr.tPlural('Items', 2)
      const _okPlainKey: PlainMessageKey = 'General.Button.Cancel'
      void _okPlainKey
      // @ts-expect-error parameterized key must not be assignable to PlainMessageKey
      const _badPlainKey: PlainMessageKey = 'General.Field.CharactersLeft.one'
      void _badPlainKey
    }
    expect(tr.t('Greeting.Simple')).toBe('Hello')
    expect(ruTr.tPlural('Items', 2, { kind: 'x' })).toBe('2 элемента (x)')
  })
})

describe('React I18nProvider and hooks', () => {
  const pluralRefs: Array<ReturnType<typeof useTPlural>> = []

  function Probe(): React.JSX.Element {
    const translate = useT()
    const translatePlural = useTPlural()
    const { locale } = useI18n()
    pluralRefs.push(translatePlural)
    return (
      <div>
        <span data-testid="locale">{locale}</span>
        <span data-testid="cancel">{translate('General.Button.Cancel')}</span>
        <span data-testid="reload">{translate('General.Button.Reload')}</span>
        <span data-testid="has-plural">{String(typeof translatePlural === 'function')}</span>
      </div>
    )
  }

  it('renders default English strings without a provider', () => {
    pluralRefs.length = 0
    render(<Probe />)
    expect(screen.getByTestId('locale').textContent).toBe('en')
    expect(screen.getByTestId('cancel').textContent).toBe('Cancel')
    expect(screen.getByTestId('reload').textContent).toBe('Reload')
    expect(screen.getByTestId('has-plural').textContent).toBe('true')
  })

  it('applies provider overrides, falls back for missing keys, and updates on prop changes', () => {
    pluralRefs.length = 0
    const { rerender } = render(
      <I18nProvider locale="ru" messages={{ 'General.Button.Cancel': 'Отмена' }}>
        <Probe />
      </I18nProvider>,
    )
    expect(screen.getByTestId('locale').textContent).toBe('ru')
    expect(screen.getByTestId('cancel').textContent).toBe('Отмена')
    expect(screen.getByTestId('reload').textContent).toBe('Reload')
    const firstPlural = pluralRefs.at(-1)

    rerender(
      <I18nProvider locale="en">
        <Probe />
      </I18nProvider>,
    )
    expect(screen.getByTestId('locale').textContent).toBe('en')
    expect(screen.getByTestId('cancel').textContent).toBe('Cancel')
    expect(screen.getByTestId('reload').textContent).toBe('Reload')
    expect(pluralRefs.at(-1)).not.toBe(firstPlural)
  })
})
