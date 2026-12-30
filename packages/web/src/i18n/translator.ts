/**
 * Pure, React-free translation core for `packages/web` (issue #467).
 *
 * Uses TypeScript template-literal types to check both message keys and `{param}`
 * placeholder names at compile time against the default catalog, and uses
 * `Intl.PluralRules` so future translated locales (#468) can supply any CLDR
 * plural category (`zero`, `one`, `two`, `few`, `many`, `other`).
 */

export type BaseCatalog = Readonly<Record<string, string>>

export type MessageParamValue = string | number

export type PluralCategory = Intl.LDMLPluralRule

export type ParamNames<S extends string> = S extends `${string}{${infer Name}}${infer Rest}`
  ? Name | ParamNames<Rest>
  : never

export type TranslateArgs<
  Catalog extends BaseCatalog,
  K extends keyof Catalog & string,
> = [ParamNames<Catalog[K]>] extends [never]
  ? [key: K]
  : [key: K, params: Readonly<Record<ParamNames<Catalog[K]>, MessageParamValue>>]

/** Keys whose template has no `{param}` placeholders and can be passed to `t(key)` with one argument. */
export type PlainMessageKeyOf<Catalog extends BaseCatalog> = {
  [K in keyof Catalog & string]: [ParamNames<Catalog[K]>] extends [never] ? K : never
}[keyof Catalog & string]

export type PluralKeyOf<Catalog extends BaseCatalog> = {
  [K in keyof Catalog & string]: K extends `${infer Base}.other` ? Base : never
}[keyof Catalog & string]

type PluralTemplateParams<
  Catalog extends BaseCatalog,
  Base extends PluralKeyOf<Catalog>,
> = {
  [C in PluralCategory]: `${Base}.${C}` extends keyof Catalog & string
    ? ParamNames<Catalog[`${Base}.${C}`]>
    : never
}[PluralCategory]

type ExtraPluralParamNames<
  Catalog extends BaseCatalog,
  Base extends PluralKeyOf<Catalog>,
> = Exclude<PluralTemplateParams<Catalog, Base>, 'count'>

export type PluralArgs<
  Catalog extends BaseCatalog,
  Base extends PluralKeyOf<Catalog>,
> = [ExtraPluralParamNames<Catalog, Base>] extends [never]
  ? [key: Base, count: number]
  : [key: Base, count: number, params: Readonly<Record<ExtraPluralParamNames<Catalog, Base>, MessageParamValue>>]

export type LocaleCatalog<Catalog extends BaseCatalog> = Readonly<
  Partial<Record<(keyof Catalog & string) | `${PluralKeyOf<Catalog>}.${PluralCategory}`, string>>
>

export interface Translator<Catalog extends BaseCatalog> {
  readonly locale: string
  readonly t: <K extends keyof Catalog & string>(...args: TranslateArgs<Catalog, K>) => string
  readonly tPlural: <Base extends PluralKeyOf<Catalog>>(...args: PluralArgs<Catalog, Base>) => string
}

export interface TranslatorOptions<Catalog extends BaseCatalog> {
  readonly locale?: string
  readonly messages?: LocaleCatalog<Catalog>
  readonly defaultLocale?: string
}

const MAX_PLURAL_RULES_CACHE = 32
const pluralRulesCache = new Map<string, Intl.PluralRules>()
let cachedEnglishPluralRules: Intl.PluralRules | undefined

function defaultEnglishPluralRules(): Intl.PluralRules {
  if (cachedEnglishPluralRules === undefined) {
    cachedEnglishPluralRules = new Intl.PluralRules('en')
  }
  return cachedEnglishPluralRules
}

function pluralRulesFor(locale: string): Intl.PluralRules {
  const cached = pluralRulesCache.get(locale)
  if (cached !== undefined) return cached
  try {
    const rules = new Intl.PluralRules(locale)
    if (pluralRulesCache.size < MAX_PLURAL_RULES_CACHE) {
      pluralRulesCache.set(locale, rules)
    }
    return rules
  } catch {
    return defaultEnglishPluralRules()
  }
}

function ownValue<T>(
  record: Readonly<Record<string, T | undefined>> | undefined,
  key: string,
): T | undefined {
  if (record === undefined || !Object.hasOwn(record, key)) return undefined
  return record[key]
}

/** Replaces `{name}` placeholders in `template`, leaving unknown placeholders untouched. */
export function formatMessage(
  template: string,
  params?: Readonly<Record<string, MessageParamValue>>,
): string {
  if (params === undefined) return template
  return template.replace(/\{([^{}]+)\}/g, (match, name: string) => {
    const value = ownValue(params, name)
    return value === undefined ? match : String(value)
  })
}

export function createTranslator<const Catalog extends BaseCatalog>(
  defaultCatalog: Catalog,
  options?: TranslatorOptions<Catalog>,
): Translator<Catalog> {
  const defaultLocale = options?.defaultLocale ?? 'en'
  const locale = options?.locale ?? defaultLocale
  const activeDict: Readonly<Record<string, string | undefined>> | undefined = options?.messages
  const defaultDict: Readonly<Record<string, string | undefined>> = defaultCatalog

  const t = <K extends keyof Catalog & string>(...args: TranslateArgs<Catalog, K>): string => {
    const [key, params] = args as unknown as readonly [string, Readonly<Record<string, MessageParamValue>> | undefined]
    const template = ownValue(activeDict, key) ?? ownValue(defaultDict, key) ?? key
    return formatMessage(template, params)
  }

  const tPlural = <Base extends PluralKeyOf<Catalog>>(...args: PluralArgs<Catalog, Base>): string => {
    const [baseKey, count, extraParams] = args as unknown as readonly [
      string,
      number,
      Readonly<Record<string, MessageParamValue>> | undefined,
    ]

    let template: string | undefined
    if (activeDict !== undefined) {
      const category = pluralRulesFor(locale).select(count)
      template = ownValue(activeDict, `${baseKey}.${category}`) ?? ownValue(activeDict, `${baseKey}.other`)
    }
    if (template === undefined) {
      // Pick the fallback plural category using defaultLocale so e.g. Russian count 21 ("one")
      // falling back to English chooses English "other" ("21 cards"), not "21 card".
      const defaultCategory = pluralRulesFor(defaultLocale).select(count)
      template = ownValue(defaultDict, `${baseKey}.${defaultCategory}`) ?? ownValue(defaultDict, `${baseKey}.other`) ?? baseKey
    }

    const params = extraParams === undefined ? { count } : { ...extraParams, count }
    return formatMessage(template, params)
  }

  return { locale, t, tPlural }
}
