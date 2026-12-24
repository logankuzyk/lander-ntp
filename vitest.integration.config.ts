import { resolve } from 'node:path'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  esbuild: {
    // The Layout's registry of Widgets brings their Views with it.
    tsconfigRaw: JSON.stringify({
      compilerOptions: { jsx: 'react-jsx', jsxImportSource: 'preact', target: 'ES2023' },
    }),
  },
  resolve: { alias: { '@': resolve(import.meta.dirname, 'src') } },
  test: {
    environment: 'node',
    exclude: configDefaults.exclude,
    include: ['integration/**/*.test.ts'],
    setupFiles: ['./integration/setup.ts'],
  },
})
