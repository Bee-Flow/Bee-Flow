import { relay, workspaceContext } from './context'

type SessionReply =
    | { proof: { payload: string; signature: string } }
    | { error: 'sign_in_required' | 'missing_email' | 'pairing_unavailable' | 'unavailable' }

async function requestProof(endpoint: URL, challenge: string): Promise<SessionReply> {
    const host = window as Window & { OC?: { requestToken?: string } }
    const requesttoken = document.head.dataset.requesttoken || host.OC?.requestToken
    if (!requesttoken) return { error: 'sign_in_required' }
    try {
        const response = await fetch(endpoint, {
            method: 'POST',
            headers: { requesttoken, 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ challenge }),
            credentials: 'same-origin',
            cache: 'no-store',
            redirect: 'error',
            signal: AbortSignal.timeout(7000),
        })
        if (response.status >= 500) return { error: 'unavailable' }
        const data = await response.json()
        if (response.ok && typeof data.signature === 'string' && typeof data.payload === 'string') {
            return { proof: { payload: data.payload, signature: data.signature } }
        }
        if (data.error === 'missing_email' || data.error === 'pairing_unavailable') return { error: data.error }
        return { error: 'sign_in_required' }
    } catch {
        return { error: 'unavailable' }
    }
}

export function listenForSession(
    destination: string,
    endpoint: URL,
    frame: () => HTMLIFrameElement | undefined,
    connected: () => void,
    signedOut: () => void,
) {
    const viewer = document.getElementById('beeflow-workspace')?.dataset.viewer || document.head.dataset.user
    let pending = ''
    let paired: HTMLIFrameElement | undefined
    let proofChallenge = ''
    let validUntil = 0
    let proofUntil = 0
    let paused = false
    let clearId: string | undefined
    let closeId: string | undefined
    function notifyHost(state: 'pause' | 'resume' | 'reset') {
        if (workspaceContext()?.kind === 'onespace') {
            window.parent.postMessage({ type: 'bee-flow:workspace-' + state, version: 1 }, location.origin)
        }
    }
    function revoke() {
        if (paired || paused) notifyHost('reset')
        paused = false
        clearId = closeId = undefined
        pending = ''
        paired = undefined
        proofChallenge = ''
        validUntil = 0
    }
    function navigation(event: Event) {
        if (event.target === paired) revoke()
    }
    async function receive(event: MessageEvent) {
        if (!event.isTrusted) return
        const current = frame()
        if ((paused || (paired && Date.now() >= validUntil)) && event.source === window.parent && event.origin === location.origin
            && event.data?.version === 1 && workspaceContext()?.kind === 'onespace') {
            // Remember only revocations, never queue page data, files or actions.
            const { type, id, context, suspended } = event.data
            if (type === 'onespace:context' && context === null && !suspended) {
                clearId = typeof id === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(id) ? id : 'withdraw'
            }
            if (type === 'onespace:document-close' && typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)) closeId = id
            return
        }
        if (!paused && current?.isConnected && current === paired && Date.now() < validUntil && current.contentWindow && event.data?.version === 1) {
            relay(event, current.contentWindow, destination)
            return
        }
        if (!current?.isConnected || event.origin !== destination || event.source !== current.contentWindow) return
        const { type, challenge } = event.data ?? {}
        if (type === 'beeflow.session-ready') {
            if (proofChallenge && challenge === proofChallenge && Date.now() < proofUntil
                && viewer && event.data.subject === viewer) {
                paired = current
                proofChallenge = ''
                validUntil = proofUntil + 60_000
                if (paused || clearId || closeId) {
                    paused = false
                    if (clearId) current.contentWindow?.postMessage({
                        type: 'onespace:context', context: null, version: 1, id: clearId,
                    }, destination)
                    if (closeId) current.contentWindow?.postMessage({
                        type: 'onespace:document-close', version: 1, id: closeId,
                    }, destination)
                    clearId = closeId = undefined
                    notifyHost('resume')
                }
            }
            return
        }
        if (type === 'beeflow.session-pause' && paired === current) {
            paused = true
            notifyHost('pause')
            return
        }
        if (type === 'beeflow.session-end') return revoke()
        if (type === 'beeflow.signed-out') {
            revoke()
            signedOut()
            event.ports[0]?.postMessage('closed')
            return
        }
        if (type !== 'beeflow.sign-in' || typeof challenge !== 'string'
            || !/^[a-f0-9]{64}$/.test(challenge) || pending) return
        if (current !== paired) revoke()
        connected()
        pending = challenge
        const reply = await requestProof(endpoint, challenge)
        if (pending !== challenge) return
        pending = ''
        if (current.isConnected && current === frame() && event.source === current.contentWindow) {
            if ('proof' in reply) {
                proofChallenge = challenge
                proofUntil = Date.now() + 30_000
            }
            current.contentWindow?.postMessage({
                type: 'beeflow.sign-in-result', challenge, viewer, ...reply,
                context: 'proof' in reply ? workspaceContext() : undefined,
            }, destination)
        }
    }
    window.addEventListener('message', receive)
    window.addEventListener('load', navigation, true)
    return () => {
        revoke()
        window.removeEventListener('load', navigation, true)
        window.removeEventListener('message', receive)
    }
}
