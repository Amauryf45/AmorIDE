import { defineConfig } from 'vitest/config'

// Logic tests only: pure functions, no window and no Claude call.
// The window itself is driven by the scripts in scripts/.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts']
  }
})
