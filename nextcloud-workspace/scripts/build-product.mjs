// Use the same checkout as the server bridge. No source download or local overlay.
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { releaseDirectory } from '../release.mjs'
import { prefix } from '../workspace.mjs'

const cwd = resolve(import.meta.dirname, '../../agent-hub')
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('VITE_')))
execFileSync('npm', ['run', 'build', '--', '--base=' + prefix + '/', '--outDir',
  resolve(releaseDirectory, 'public'), '--emptyOutDir'], {
  cwd, stdio: 'inherit', env: { ...env, VITE_API_URL: prefix },
})
