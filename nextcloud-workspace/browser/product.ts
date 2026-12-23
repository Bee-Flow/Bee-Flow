// The standard loader uses the original, unmodified Agent Hub entry point.
import { boot } from './access'
import { prefix } from '../workspace.mjs'

const entry = document.getElementById('workspace-boot')?.dataset.entry
void boot(() => {
  if (!entry?.startsWith(prefix + '/assets/')) throw new Error('Missing product entry')
  return import(/* @vite-ignore */ entry)
})
