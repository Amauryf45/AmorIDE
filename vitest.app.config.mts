import { defineConfig } from 'vitest/config'

// App tests: Playwright drives the real window, on the fake thread backend.
// They need a build first (npm run test:app does it) and never call Claude.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/app/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000
  }
})
