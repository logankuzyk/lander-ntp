import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const external = ['@hono/node-server', 'aws4fetch', 'better-auth', 'hono', 'sharp', 'stripe']

/** A file imported with `?raw` is its text, as it is for Vitest. */
const raw = {
  name: 'raw',
  setup({ onLoad, onResolve }) {
    onResolve({ filter: /\?raw$/ }, ({ path, resolveDir }) => ({
      namespace: 'raw',
      path: resolve(resolveDir, path.slice(0, -'?raw'.length)),
    }))
    onLoad({ filter: /.*/, namespace: 'raw' }, async ({ path }) => ({
      contents: await readFile(path, 'utf8'),
      loader: 'text',
    }))
  },
}

await build({
  alias: { '@': resolve('../src') },
  bundle: true,
  entryPoints: [
    'src/main.ts',
    'src/restore.ts',
    'src/accountCli.ts',
    'src/billingCheck.ts',
    'src/photoCheck.ts',
    // Started by the others, which look for it beside them.
    'src/photoWorker.ts',
    'src/reconcileStripe.ts',
  ],
  external,
  format: 'esm',
  nodePaths: [resolve('node_modules')],
  outdir: process.argv[2] ?? 'dist',
  platform: 'node',
  plugins: [raw],
  target: 'node24',
  tsconfigRaw: { compilerOptions: { target: 'ES2023' } },
})
