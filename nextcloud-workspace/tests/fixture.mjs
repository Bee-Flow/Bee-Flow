// Temporary loopback ports and fictional users only.
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { join } from 'node:path'
import { connectorDirectory, releaseDirectory } from '../release.mjs'
import { createWorkspace } from '../server/application.mjs'
import { loadConnector } from '../server/proxy.mjs'
import { issuers } from './addresses.mjs'

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}

export function answer(claims, pathname, res) {
  // The example organisation stores Bee Flow roles separately from Nextcloud.
  const isOrgAdmin = claims.sub === 'ada'
  const permissions = isOrgAdmin ? ['all'] : []
  const user = {
    id: 'u-' + claims.sub,
    username: claims.sub,
    name: claims.name,
    displayName: claims.name,
    email: claims.email,
    organizationId: 'org-1',
    permissions,
    isAdmin: false,
    role: 'user',
    orgRole: isOrgAdmin ? 'org_admin' : 'agent_editor',
  }
  const features = { core: ['projects', 'meeting_notes', 'webpages', 'learning_center'] }
  const answers = {
    '/auth/user': {
      authenticated: true,
      user,
      featureFlags: { deploymentMode: 'self-hosted' },
      encryptionEnabled: false,
    },
    '/auth/my-permissions': { permissions, groups: [], organizations: [], isHomeOrgAdmin: isOrgAdmin },
    '/auth/setup-status': { deploymentMode: 'self-hosted', isSetupComplete: true },
    '/auth/my-entitlements': {
      tier: 'enterprise',
      mode: 'self-hosted',
      effective: features,
      ceiling: features,
      registry: [],
    },
    '/api/license/status': { tier: 'enterprise', source: 'license', features: [], limits: {} },
    '/api/cms/site': { enabled: false, appOnly: true },
    '/api/webpages': { webpages: [] },
    '/api/studio/attention': { rows: [], total: 0, unavailable: [], gated: [], capped: [], complete: true },
    '/ai/user-settings': {},
    '/api/projects/p1/pins': { items: [] },
    '/api/projects': [
      { id: 'p1', name: 'Onboarding', permission: 'owner', kind: 'workspace', color: '#22c55e' },
    ],
    '/ai/direct/conversations': [
      {
        id: 'c1',
        title: 'Planning a workshop',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
  }
  if (pathname === '/delivery/open') {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    return res.write('data: first\n\n')
  }
  if (pathname === '/delivery/stream') {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write('data: first\n\n')
    return setTimeout(() => res.end('data: last\n\n'), 10)
  }
  if (pathname === '/delivery/image') {
    res.writeHead(200, { 'content-type': 'image/svg+xml' })
    return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="17" height="18"></svg>')
  }
  if (pathname === '/delivery/redirect') {
    res.writeHead(302, { location: 'https://unused.invalid/' })
    return res.end()
  }
  res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'unused=dummy' })
  res.end(JSON.stringify(answers[pathname] || []))
}

export async function fixture(bridgeRoot, pairing = {}) {
  const tenantKey = randomBytes(32).toString('hex')
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const requests = []
  const directory = connectorDirectory
  const require = createRequire(join(directory, 'package.json'))
  const jwt = require('jsonwebtoken')
  const authRoute = pairing.createAuthRoute?.(tenantKey)
  const api = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost')
    const body = []
    for await (const chunk of req) body.push(chunk)
    const claims = jwt.verify(req.headers.authorization?.slice(7), tenantKey, {
      audience: 'beeflow.nl',
      issuer: 'nextcloud-connector',
      algorithms: ['HS256'],
    })
    requests.push({
      path: pathname,
      url: req.url,
      body: Buffer.concat(body).toString(),
      method: req.method,
      headers: req.headers,
      claims,
    })
    if (authRoute && pathname === '/auth/user') return authRoute(req, res)
    answer(claims, pathname, res)
  })
  const apiBase = await listen(api)
  const server = createServer()
  const address = await listen(server)
  const origin = pairing.origin || address
  const connector = loadConnector({
    directory,
    tenantKey,
    api: apiBase,
    nextcloud: 'http://bee-flow-nc-sandbox',
  })
  server.on(
    'request',
    createWorkspace({
      connector,
      origin,
      issuers,
      publicKey: pairing.publicKey || publicKey.export({ format: 'jwk' }).x,
      webRoot: process.env.TEST_WEB_ROOT || join(releaseDirectory, 'public'),
      bridgeRoot,
    }),
  )
  function proof(nonce, { uid = 'ada', admin = true, issuer = issuers[0] } = {}) {
    const iat = Math.floor(Date.now() / 1000)
    const raw = Buffer.from(
      JSON.stringify({
        iss: issuer,
        aud: origin,
        sub: uid,
        name: admin ? 'Ada Member' : 'Max Member',
        email: uid + '@example.invalid',
        nc_admin: admin,
        nonce,
        iat,
        exp: iat + 30,
      }),
    )
    return { payload: raw.toString('base64'), signature: sign(null, raw, privateKey).toString('base64') }
  }
  function close() {
    for (const service of [server, api]) {
      service.close()
      service.closeAllConnections()
    }
  }
  return { address, origin, proof, requests, close }
}
