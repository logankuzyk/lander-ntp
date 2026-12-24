import { build } from 'esbuild'
import { resolve } from 'node:path'

const external = ['@hono/node-server', 'aws4fetch', 'better-auth', 'hono', 'sharp', 'stripe']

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
  target: 'node24',
  tsconfigRaw: { compilerOptions: { target: 'ES2023' } },
})
