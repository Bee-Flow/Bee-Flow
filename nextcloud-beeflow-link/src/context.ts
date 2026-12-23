// A launch can supply a draft, never file contents or an instruction to submit.
function panel() {
    try {
        const owner = window.frameElement
        return window.parent !== window && window.parent === window.top
            && window.parent.location.origin === location.origin && owner?.isConnected
            && owner.getAttribute('data-onespace-bee-flow') === 'true'
            && !location.search && !location.hash
    } catch { return false }
}

export function workspaceContext() {
    if (panel()) {
        return { kind: 'onespace', compact: window.frameElement?.getAttribute('data-onespace-bee-ui') === 'compact-v1' }
    }
    const ids = location.hash.slice(7)
    if (window.top !== window || location.search || !location.hash.startsWith('#files=')
        || ids.length > 399 || !/^[1-9]\d{0,18}(?:,[1-9]\d{0,18}){0,19}$/.test(ids)) return
    const root = location.pathname.replace(/\/apps\/beeflow_link\/?$/, '')
    if (root === location.pathname) return
    return { kind: 'files', root, ids }
}

const fromHost = new Set(['hello', 'context', 'draft', 'page-action-result', 'document', 'document-close',
    'document-saved', 'cowork-discard', 'cowork-draft'].map(key => 'onespace:' + key))
const fromProduct = new Set(['ready', 'context-remove', 'context-result', 'draft-result', 'page-action',
    'page-cancel', 'document-close', 'document-result', 'document-save', 'cowork-closed', 'cowork-result',
    'cowork-saved'].map(key => 'bee-flow:' + key))

// OneSpace keeps its existing same-origin contract. Only the authenticated child
// of this launcher can talk to the marked panel, never a sibling tab or popup.
export function relay(event: MessageEvent, child: Window, destination: string) {
    if (event.data?.version !== 1 || !panel()) return
    if (event.source === window.parent && event.origin === location.origin && fromHost.has(event.data.type)) {
        child.postMessage(event.data, destination)
    } else if (event.source === child && event.origin === destination && fromProduct.has(event.data.type)) {
        window.parent.postMessage(event.data, location.origin)
    }
}
