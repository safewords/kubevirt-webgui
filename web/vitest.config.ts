import { defineConfig, mergeConfig } from 'vitest/config'
import { testConfig } from './.storybook/kit/vitest.js'
import site from './vite.config.ts'

// Apart from vite.config.ts, so building the site needs none of this.
export default defineConfig(
  mergeConfig(site, {
    test: testConfig({
      root: import.meta.dirname,
      unit: ['src/**/*.test.ts'],
      environment: 'jsdom',
      setupFiles: ['src/test/setup.ts'],
      prebundle: ['@codemirror/state', '@vue/test-utils'],
    }),
  }),
)
