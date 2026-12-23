// Load the workspace only after Nextcloud has identified the current user.
export const issuers: string[] = JSON.parse(decodeURIComponent(
  document.getElementById('workspace-boot')?.dataset.issuers || '[]',
))
const originalFetch = window.fetch.bind(window)
const requestTimeout = 12_000
type Session = { id: string; lifetime: number; subject: string; principal: string }
type Proof = { payload: string; signature: string }

export function showMessage(message: string, action = 'Try again') {
  document.documentElement.hidden = false
  const host = document.createElement('main')
  host.className = 'sign-in-state'
  document.body.style.overflow = 'auto'
  host.style.cssText =
    'font: 15px/1.6 system-ui,sans-serif; text-align:center; margin: min(28vh, 220px) auto 0; max-width:32rem; padding:24px'
  const title = document.createElement('h1')
  title.textContent = 'Bee Flow'
  const description = document.createElement('p')
  description.setAttribute('role', 'status')
  description.textContent = message
  const button = document.createElement('button')
  button.style.cssText =
    'font: inherit; margin-top:14px; background:#1b5ebd; color:white; border:0; border-radius:9px; padding:7px 16px; cursor:pointer'
  button.textContent = action
  button.onclick = () => location.reload()
  host.append(title, description, button)
  document.body.replaceChildren(host)
}

const roundTrip = async <T>(route: string, value: unknown, renewId?: string): Promise<T> => {
  const response = await originalFetch('/_workspace/' + route, {
    method: 'POST',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(requestTimeout),
    headers: { 'Content-Type': 'application/json', ...(renewId && { 'x-workspace-session': renewId }) },
    body: JSON.stringify(value),
  })
  if (response.status === 403 && renewId) throw new Error('sign_in_required')
  if (!response.ok) throw new Error('Workspace unavailable')
  return response.json()
}

function getProof(parentOrigin: string, challenge: string): Promise<{ proof: Proof; context?: unknown; viewer: string }> {
  return new Promise((resolve, reject) => {
    function cleanup() {
      clearInterval(retry)
      clearTimeout(timeout)
      window.removeEventListener('message', receive)
    }
    function receive(event: MessageEvent) {
      if (
        event.origin !== parentOrigin ||
        event.source !== window.parent ||
        event.data?.type !== 'beeflow.sign-in-result' ||
        event.data?.challenge !== challenge
      )
        return
      cleanup()
      if (event.data.proof) resolve({ proof: event.data.proof, context: event.data.context, viewer: event.data.viewer })
      else reject(new Error(event.data.error || 'sign_in_required'))
    }
    const send = () => window.parent.postMessage({ type: 'beeflow.sign-in', challenge }, parentOrigin)
    const timeout = setTimeout(() => {
      cleanup()
      reject(new Error('sign_in_required'))
    }, requestTimeout)
    // The shell can be ready after its iframe, especially on a cold Nextcloud load.
    const retry = setInterval(send, 1500)
    window.addEventListener('message', receive)
    send()
  })
}

function parentOrigin() {
  // Internal navigation discards the original query. Only remember the public
  // Nextcloud origin. A reload must obtain a fresh proof from the same parent.
  const explicit = new URL(location.href).searchParams.get('workspace')
  let previous: string | null = null
  try {
    previous = sessionStorage.getItem('workspace.issuer')
  } catch {
    /* third-party storage disabled */
  }
  const ancestor = location.ancestorOrigins?.[0]
  const candidate = explicit ?? (issuers.includes(ancestor) ? ancestor : previous) ?? issuers[0]
  if (!issuers.includes(candidate)) throw new Error('Unexpected parent')
  return candidate
}

function revoke(id: string) {
  return originalFetch('/_workspace/close', {
    method: 'POST',
    keepalive: true,
    signal: AbortSignal.timeout(3500),
    credentials: 'omit',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'x-workspace-session': id },
    body: '{}',
  }).catch(() => undefined)
}

export async function beginSession() {
  const issuer = parentOrigin()
  let session: Session | undefined
  let renewing: Promise<Session> | undefined
  let refreshAt = 0
  let timer: number | undefined
  let stopped = false

  let validation = 0
  let paused = false
  let expiresAt = 0
  let expiryTimer: number | undefined
  function pause() {
    if (paused || stopped) return
    paused = true
    document.documentElement.hidden = true
    window.dispatchEvent(new Event('beeflow:workspace-pause'))
    window.parent.postMessage({ type: 'beeflow.session-pause' }, issuer)
  }
  const stop = () => {
    window.dispatchEvent(new Event('beeflow:workspace-pause'))
    window.parent.postMessage({ type: 'beeflow.session-end' }, issuer)
    window.clearTimeout(expiryTimer)
    stopped = true
    window.clearTimeout(timer)
    const currentId = session?.id
    session = undefined
    return currentId && revoke(currentId)
  }

  async function signOut() {
    await stop()
    // The client may navigate as soon as logout resolves. Let Nextcloud
    // receive the event while this document is still the verified source.
    await new Promise<void>((resolve) => {
      const { port1, port2 } = new MessageChannel()
      function finish() {
        clearTimeout(timeout)
        port1.close()
        resolve()
      }
      const timeout = setTimeout(() => {
        showMessage('You signed out of Bee Flow. You are still signed in to Nextcloud.', 'Reopen workspace')
        finish()
      }, 2500)
      port1.onmessage = finish
      window.parent.postMessage({ type: 'beeflow.signed-out' }, issuer, [port2])
    })
  }

  async function renew(): Promise<Session> {
    const started = validation
    // Routine renewals keep the channel open under the current proof.
    // On return to a tab, hide the old account until revalidation completes.
    if (session && Date.now() >= expiresAt) pause()
    const { challenge } = await roundTrip<{ challenge: string }>('challenge', { issuer })
    const { proof, context, viewer } = await getProof(issuer, challenge)
    const issued = Date.now()
    const previous = session
    const handle = issued < expiresAt ? previous?.id : undefined
    const next = await roundTrip<Session>('exchange', proof, handle)
    if (stopped || next.subject !== viewer || !next.principal || (session && session.principal !== next.principal)) {
      void revoke(next.id)
      throw new Error('sign_in_required')
    }
    if (started !== validation) {
      // The tab returned while this proof was in flight. Never uncover
      // the old account until Nextcloud has signed a post-return challenge.
      if (next.id !== previous?.id) void revoke(next.id)
      return renew()
    }
    if (!session && context && typeof context === 'object') {
      // Only a proof accepted by the paired server can enable this bridge.
      const surface = Object.freeze({ ...context, issuer, paused: () => paused && !stopped, active: () => !stopped && !paused && !!session && Date.now() < expiresAt })
      Object.defineProperty(window, '__beeFlowWorkspace', { value: surface })
    }
    expiresAt = issued + 1000 * (next.lifetime - 1)
    refreshAt = expiresAt - 19_000
    window.clearTimeout(expiryTimer)
    expiryTimer = window.setTimeout(pause, Math.max(0, expiresAt - Date.now()))
    session = next
    window.parent.postMessage({ type: 'beeflow.session-ready', challenge, subject: next.subject }, issuer)
    // Also check visible idle tabs. On a user switch, never show data from
    // the previous session under the next account.
    window.clearTimeout(timer)
    timer = window.setTimeout(
      () => {
        if (document.visibilityState === 'visible') refresh()
      },
      Math.max(1000, refreshAt - Date.now()),
    )
    if (paused) {
      paused = false
      window.dispatchEvent(new Event('beeflow:workspace-resume'))
      document.documentElement.hidden = false
    }
    if (previous && previous.id !== next.id) void revoke(previous.id)
    return next
  }

  async function current(): Promise<Session> {
    if (stopped) throw new Error('sign_in_required')
    if (!paused && session && Date.now() < refreshAt) return session
    if (!renewing) {
      renewing = renew()
        .catch((error) => {
          if (!stopped) {
            stop()
            switch (error.message) {
              case 'missing_email':
                showMessage('Add an email address to your Nextcloud profile to open Bee Flow.')
                break
              case 'pairing_unavailable':
                showMessage('Ask your administrator to reconnect this workspace to Nextcloud.')
                break
              case 'sign_in_required':
                showMessage('Reopen Bee Flow from Nextcloud to sign in again.')
                break
              default:
                showMessage('Could not connect to Nextcloud. Check your connection and try again.')
            }
          }
          throw error
        })
        .finally(() => {
          renewing = undefined
        })
    }
    return renewing
  }
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) stop()
    else { refreshAt = 0; pause() }
  })
  function refresh(revalidate = false) {
    if (stopped) return
    if (revalidate) {
      validation++
      pause()
    }
    refreshAt = 0
    void current().catch(() => {})
  }
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) refresh(true)
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh(true)
  })
  await current()
  try {
    sessionStorage.setItem('workspace.issuer', issuer)
  } catch {
    // Third-party storage is optional.
  }
  return { current, stop, signOut, isActive: () => !stopped }
}
