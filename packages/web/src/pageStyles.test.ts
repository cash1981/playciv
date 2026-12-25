import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const src = fileURLToPath(new URL('.', import.meta.url))

const styleSheets = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const path = join(directory, entry.name)
  if (entry.isDirectory()) return styleSheets(path)
  return entry.name.endsWith('.css') ? [`./${relative(src, path).replaceAll('\\', '/')}`] : []
})

describe('pageStyles', () => {
  it('lists every style sheet, so none arrives only with its page and changes the order', () => {
    const listed = [...readFileSync(join(src, 'pageStyles.ts'), 'utf8').matchAll(/^import '(.+\.css)'$/gm)]
      .map((match) => match[1])
    expect([...listed].sort()).toEqual(styleSheets(src).sort())
  })
})
