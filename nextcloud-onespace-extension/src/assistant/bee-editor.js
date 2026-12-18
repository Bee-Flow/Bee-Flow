// SPDX-License-Identifier: AGPL-3.0-or-later

// Keep the panel usable beside the active editor. Only a single matching
// top-level editor may be active. A confirmation always takes precedence.
export function activeEditor(owner){
  if(!owner?.screenSupport||!['tasks','planner'].includes(owner.app))return null
  const {doc,app}=owner
  const selector='dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true],input[type=password]'
  const shown=Array.from(doc.querySelectorAll(selector)).filter(el=>!el.closest('[inert]')&&
    el.getClientRects().length&&doc.defaultView.getComputedStyle(el).visibility!=='hidden')
  if(shown.length!==1)return null
  const el=shown[0]
  if(app==='planner'&&el.matches('#wp-planner > dialog.pl-aside[open]')&&el.querySelector('form.pl-card-editor')?.onespaceCard)return el
  if(app==='tasks'&&el.matches('#wp-tasks > dialog.wt-editor[open]')&&el.onespaceTask)return el
  return null
}
