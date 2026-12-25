import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'scripts/train-computer.test.mjs'],
    // The engine is pure functions, so the tests need no isolation
    pool: 'threads',
  },
})
