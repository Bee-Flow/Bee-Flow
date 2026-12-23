/// <reference lib="webworker" />
import { isResource, localPath } from '../workspace.mjs'

const worker = self as unknown as ServiceWorkerGlobalScope
worker.addEventListener('install', (event) => event.waitUntil(worker.skipWaiting()))
worker.addEventListener('activate', (event) => event.waitUntil(worker.clients.claim()))

// Ask the initiating tab only, never a sibling tab. Store no token in the
// worker, in a URL, in local storage or in the browser's HTTP cache.
async function withSession(request: Request, clientId: string): Promise<Response> {
  const client = await worker.clients.get(clientId)
  if (!client || client.type !== 'window' || new URL(client.url).origin !== worker.location.origin)
    return Response.error()
  const id = await new Promise<string | null>((resolve) => {
    const channel = new MessageChannel()
    function done(value: unknown) {
      clearTimeout(timer)
      channel.port1.close()
      resolve(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : null)
    }
    const timer = setTimeout(() => done(null), 14000)
    channel.port1.onmessage = (reply) => done(reply.data)
    client.postMessage('workspace.request-session', [channel.port2])
  })
  if (!id) return Response.error()
  const headers = new Headers(request.headers)
  headers.set('x-workspace-session', id)
  return fetch(request, {
    headers,
    mode: 'same-origin',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
  })
}

worker.addEventListener('fetch', (event) => {
  const { request, clientId } = event
  if (!clientId || request.headers.has('x-workspace-session')) return
  const url = new URL(request.url)
  if (url.origin !== worker.location.origin || isResource(localPath(url.pathname))) return
  event.respondWith(withSession(request, clientId))
})
