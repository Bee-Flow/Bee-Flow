import { build } from 'vite'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
for (const [source, output] of [
  ['product', 'boot'],
  ['requests', 'requests'],
]) {
  await build({
    root,
    configFile: false,
    publicDir: false,
    build: {
      target: 'es2022',
      emptyOutDir: false,
      outDir: 'build/bridge',
      lib: {
        entry: resolve(root, 'browser', source + '.ts'),
        name: output,
        formats: ['iife'],
        fileName: () => output + '.js',
      },
    },
  })
}
