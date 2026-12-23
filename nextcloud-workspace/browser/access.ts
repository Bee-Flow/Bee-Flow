import { isResource, localPath, prefix } from '../workspace.mjs'
import { beginSession, issuers, showMessage } from './signIn'

type Session = Awaited<ReturnType<typeof beginSession>>
const originalFetch = window.fetch.bind(window)

// Fetch is sufficient for sign-in and normal API calls even where browsers
// disable service workers inside frames. A worker also covers native image,
// media, upload and EventSource requests, with no cookies or tokens in URLs.
async function enableResources(session: Session) {
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker) return false
  const service = navigator.serviceWorker
  const script = new URL('/_workspace/requests.js', location.origin).href
  service.addEventListener('message', (event) => {
    const source = event.source
    if (
      !source ||
      event.data !== 'workspace.request-session' ||
      event.origin !== location.origin ||
      source !== service.controller ||
      service.controller?.scriptURL !== script ||
      !event.ports[0]
    )
      return
    const reply = event.ports[0]
    void session.current().then(
      ({ id }) => reply.postMessage(id),
      () => reply.postMessage(null),
    )
  })
  await service.register(script, { scope: '/', updateViaCache: 'none' })
  if (!service.controller) {
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timeout)
        service.removeEventListener('controllerchange', finish)
        resolve()
      }
      const timeout = setTimeout(finish, 1800)
      service.addEventListener('controllerchange', finish)
      if (service.controller) finish()
    })
  }
  return service.controller?.scriptURL === script
}

async function start(load: () => Promise<unknown>) {
  const session = await beginSession()
  try {
    if (!await enableResources(session).catch(() => false)) {
      session.stop()
      showMessage('This browser blocks the service worker needed for images, uploads and live updates. Open the classic Bee Flow app or allow service workers for this workspace and retry.')
      return
    }
    const { id } = await session.current()
    // Provision the user once before the product requests permissions, the
    // organization and personal settings in parallel. Reuse this first answer.
    let firstUser: Response | undefined = await originalFetch(prefix + '/auth/user', {
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers: { 'x-workspace-session': id },
      signal: AbortSignal.timeout(15000),
    })
    if (!session.isActive()) return
    if (firstUser.status >= 500) {
      session.stop()
      showMessage('Bee Flow is unavailable. Try again when the service is running.')
      return
    }

    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href)
      const path = localPath(url.pathname)
      if (url.origin !== location.origin || isResource(path)) return originalFetch(input, init)
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
      if (method === 'POST' && path === '/auth/logout') {
        firstUser = undefined
        await session.signOut()
        return Response.json({ success: true })
      }
      // The product can request setup details while it unmounts after logout.
      // Fail closed without sending a stale request or reporting a network error.
      if (!session.isActive()) return Response.json({ authenticated: false }, { status: 403 })
      const { id } = await session.current()
      if (firstUser && method === 'GET' && path === '/auth/user' && !url.search) {
        const response = firstUser
        firstUser = undefined
        return response
      }
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
      headers.set('x-workspace-session', id)
      return originalFetch(input, {
        ...init,
        headers,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
      })
    }
    await load()
  } catch (error) {
    session.stop()
    throw error
  }
}

export async function boot(load: () => Promise<unknown>) {
  if (window.parent === window) {
    location.replace(issuers[0] + '/apps/beeflow_link/?full=1')
    return
  }
  try {
    await start(load)
  } catch {
    if (!document.querySelector('.sign-in-state'))
      showMessage('Bee Flow could not open. Check the service and try again.')
  }
}
