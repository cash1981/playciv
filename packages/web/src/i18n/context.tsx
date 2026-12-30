/**
 * React context and hooks for the app-bound translator (issue #467).
 *
 * `I18nContext` defaults to the English `defaultTranslator` so standalone component
 * renders in tests work without a provider wrapper, while module-level `t` / `tPlural`
 * remain available for non-React utilities.
 */

import { createContext, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'

import { en } from './en.js'
import { createTranslator } from './translator.js'
import type { LocaleCatalog, PlainMessageKeyOf, Translator } from './translator.js'

export type MessageCatalog = typeof en
export type MessageKey = keyof MessageCatalog
export type PlainMessageKey = PlainMessageKeyOf<MessageCatalog>
export type AppLocaleCatalog = LocaleCatalog<MessageCatalog>
export type AppTranslator = Translator<MessageCatalog>
export type TranslateFn = AppTranslator['t']
export type PluralTranslateFn = AppTranslator['tPlural']

const defaultTranslator: AppTranslator = createTranslator(en)

export const t: TranslateFn = defaultTranslator.t
export const tPlural: PluralTranslateFn = defaultTranslator.tPlural

const I18nContext = createContext<AppTranslator>(defaultTranslator)

export interface I18nProviderProps {
  readonly locale?: string
  readonly messages?: AppLocaleCatalog
  readonly children: ReactNode
}

export function I18nProvider({
  locale = 'en',
  messages,
  children,
}: I18nProviderProps): React.JSX.Element {
  const translator = useMemo<AppTranslator>(() => {
    if (locale === 'en' && messages === undefined) return defaultTranslator
    const options = messages === undefined ? { locale } : { locale, messages }
    return createTranslator(en, options)
  }, [locale, messages])

  return <I18nContext.Provider value={translator}>{children}</I18nContext.Provider>
}

export function useI18n(): AppTranslator {
  return useContext(I18nContext)
}

export function useT(): TranslateFn {
  return useContext(I18nContext).t
}

export function useTPlural(): PluralTranslateFn {
  return useContext(I18nContext).tPlural
}
