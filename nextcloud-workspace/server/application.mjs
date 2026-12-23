import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { isDocument, isResource, localPath, prefix } from '../workspace.mjs'
import { createIdentity } from './identity.mjs'

function readShell(webRoot) {
  const page = readFileSync(resolve(webRoot, 'index.html'), 'utf8')

  // Keep the product HTML (import maps, preloads, fonts, CSS, theme bootstrap)
  // intact. Defer just its entry point until Nextcloud authentication finishes.
  const entries = [...page.matchAll(/<script\b(?=[^>]*\btype="module")[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g)]
  const entry = entries[0]?.[1]
  if (
    entries.length !== 1 ||
    !entry?.startsWith(prefix + '/assets/') ||
    !/^\/assets\/[\w.-]+\.js$/.test(localPath(entry))
  ) {
    throw new Error('Unrecognised Bee Flow entry point. Check the Agent Hub build.')
  }
  return page.replace(
    entries[0][0],
    `<script type="module" id="workspace-boot" data-entry="${entry}" src="/_workspace/boot.js"></script>`,
  )
}

function handshake({ express, origin, auth }) {
  const router = express.Router()
  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    if (req.method !== 'POST' || req.headers.origin !== origin || !req.is('application/json')) {
      return res.status(403).json({})
    }
    next()
  })
  router.use(express.json({ limit: 8192, inflate: false }))
  router.post('/challenge', (req, res) => {
    const challenge = auth.challenge(req.body?.issuer)
    return res.status(challenge ? 200 : 403).json({ challenge })
  })
  router.post('/exchange', (req, res) => {
    const session = auth.redeem(req.body ?? {}, req.headers['x-workspace-session'])
    return res.status(session ? 200 : 403).json(session || {})
  })
  router.post('/close', (req, res) => {
    auth.revoke(req.headers['x-workspace-session'])
    return res.status(204).end()
  })
  router.use((_req, res) => res.status(404).end())
  return router
}

function assetHeaders(res, file) {
  // Only compiled product assets live here. Never execute a navigated
  // HTML file as another authenticated workspace document.
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (/\.html?$/i.test(file)) {
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'")
    res.setHeader('Content-Disposition', 'attachment')
  }
}

export function createWorkspace({ connector, origin, issuers, publicKey, webRoot, bridgeRoot }) {
  const auth = createIdentity({ publicKey, origin, issuers })
  const { express, forward, isSpaShellPath } = connector
  const app = express()
  const host = new URL(origin).host
  const shell = readShell(webRoot).replace('id="workspace-boot"',
    'id="workspace-boot" data-issuers="' + encodeURIComponent(JSON.stringify(issuers)) + '"')
  const publicDir = realpathSync(webRoot)
  const files = express.static(publicDir, {
    index: false,
    redirect: false,
    dotfiles: 'deny',
    fallthrough: false,
    setHeaders: assetHeaders,
  })
  const bridge = realpathSync(bridgeRoot)
  const policy = "frame-ancestors 'self' " + issuers.join(' ') + "; base-uri 'self'; object-src 'none'"
  app.disable('x-powered-by')
  app.disable('etag')
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': policy,
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cache-Control': 'private, no-store',
    })
    if (req.headers.host !== host || req.url[0] !== '/' || req.url[1] === '/' || req.url[1] === '\\') return res.status(400).end()
    const raw = req.url.split('?', 1)[0]
    const path = localPath(raw)
    // Only reject dot segments, preserving legitimate encoded filename dots.
    const normalized = path.replace(/%2e/gi, '.').replace(/%2f/gi, '/')
    if (/(?:^|\/)\.{1,2}(?:\/|$)|\\|%(?:00|5c)/i.test(normalized) || normalized.startsWith('//')) {
      return res.status(400).end()
    }
    req.url = path + req.url.slice(raw.length)
    next()
  })
  app.get('/_workspace/boot.js', (_req, res) => res.sendFile('boot.js', { root: bridge }))
  app.get('/_workspace/requests.js', (_req, res) => {
    res.set('Service-Worker-Allowed', '/')
    return res.sendFile('requests.js', { root: bridge })
  })
  app.use('/_workspace', handshake({ express, origin, auth }))
  app.use((req, res, next) => {
    const path = req.path
    const read = req.method === 'GET' || req.method === 'HEAD'
    if (read && isDocument(path)) {
      if (req.headers['sec-fetch-dest'] === 'document') {
        const url = new URL('/apps/beeflow_link/', issuers[0])
        url.searchParams.set('full', '1')
        if (path.startsWith('/app/')) url.searchParams.set('path', req.url)
        return res.redirect(url.href)
      }
      return res.type('html').send(shell)
    }
    if (read && path === '/beeflow-runtime.js') return res.type('js').send('/* no runtime settings */\n')
    if (isSpaShellPath(path) || isResource(path)) {
      if (!read) return res.status(405).end()
      return files(req, res, next)
    }
    // Never expose the ExApp's setup, registration or callback handlers.
    if (/^\/setup(?:\/|$)/i.test(path)) return res.status(404).json({ error: 'Managed by Nextcloud' })
    const user = auth.user(req.headers['x-workspace-session'])
    if (
      !user ||
      (req.headers.origin && req.headers.origin !== origin) ||
      (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
    ) {
      return res.status(401).json({ error: 'Nextcloud sign-in required' })
    }
    if (!read && !['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) return res.status(405).end()
    if (
      req.headers['x-http-method-override'] &&
      (req.method !== 'POST' || req.headers['x-http-method-override'].toUpperCase() !== 'PATCH')
    ) {
      return res.status(405).end()
    }
    auth.track(req.headers['x-workspace-session'], res)
    return forward(req, res, next, user)
  })
  app.use((error, _req, res, _next) => {
    if (res.headersSent) return res.destroy()
    const status = [400, 403, 404, 405, 413, 415].includes(error.status) ? error.status : 502
    res.status(status).json({ error: 'Workspace request failed' })
  })
  return app
}
