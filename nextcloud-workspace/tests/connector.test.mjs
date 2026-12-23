import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { loadConnector } from '../server/proxy.mjs'
import { connectorDirectory } from '../release.mjs'
import { fixture } from './fixture.mjs'
import { prefix } from '../workspace.mjs'
import { issuers } from './addresses.mjs'

test('native sign-in reaches the original connector, including roles, streams and files', async (t) => {
  const { origin, proof, requests, close } = await fixture(
    process.env.BRIDGE_ROOT || resolve(import.meta.dirname, '../build/bridge'),
  )
  t.after(close)
  assert.throws(() => loadConnector({
    directory: connectorDirectory,
    tenantKey: randomBytes(32).toString('hex'),
    api: origin,
    nextcloud: 'http://bee-flow-nc-sandbox',
  }), /one process per workspace/)
  const call = (path, body) =>
    fetch(origin + '/_workspace/' + path, {
      method: 'POST',
      headers: { origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  const target = origin + prefix
  const shell = await (await fetch(target + '/app')).text()
  const asset = shell.match(/data-entry="([^"]+)"/)?.[1]
  assert.ok(asset?.startsWith(prefix + '/assets/'))
  const script = await fetch(origin + asset, { method: 'HEAD' })
  assert.equal(script.status, 200)
  assert.equal(script.headers.get('x-content-type-options'), 'nosniff')
  assert.match(script.headers.get('content-type'), /javascript/)
  assert.equal((await fetch(origin + '//app')).status, 400)
  assert.equal((await fetch(target + '/auth/user')).status, 401)
  const challenge = await (await call('challenge', { issuer: issuers[0] })).json()
  const signed = proof(challenge.challenge)
  const session = await (await call('exchange', signed)).json()
  assert.equal(session.subject, 'ada')
  assert.equal((await call('exchange', signed)).status, 403)
  const headers = {
    'x-workspace-session': session.id,
    cookie: 'other=dummy',
    'x-session-token': 'other',
    authorization: 'Bearer other',
    'x-beeflow-nc-uid': 'other',
  }
  const response = await fetch(target + '/auth/user', { headers })
  assert.equal(response.status, 200)
  const { user } = await response.json()
  assert.equal(user.isAdmin, false)
  assert.equal(user.orgRole, 'org_admin')
  assert.equal(response.headers.get('set-cookie'), null)
  const first = requests[0]
  assert.equal(first.headers.cookie, undefined)
  assert.equal(first.headers['x-session-token'], undefined)
  assert.equal(first.headers['x-workspace-session'], undefined)
  assert.equal(first.headers['x-beeflow-nc-uid'], 'ada')
  assert.equal(first.headers['x-beeflow-source'], 'nextcloud-connector')
  assert.equal(first.headers['x-beeflow-nc-instance-id'], 'nc-host:bee-flow-nc-sandbox')
  assert.equal(first.claims.sub, 'ada')
  assert.equal(first.claims.email, 'ada@example.invalid')
  assert.equal(first.claims.nc_admin, true)
  const patch = await fetch(target + '/projects/p1?update=true', {
    headers: { ...headers, 'x-http-method-override': 'PATCH', 'content-type': 'application/json' },
    method: 'POST',
    body: '{"name":"planning"}',
  })
  assert.equal(patch.status, 200)
  assert.equal(requests.at(-1).method, 'PATCH')
  assert.equal(requests.at(-1).url, '/projects/p1?update=true')
  assert.equal(requests.at(-1).body, '{"name":"planning"}')
  const named = await fetch(target + '/delivery/plan%2Epdf', { headers })
  assert.equal(named.status, 200)
  assert.equal(requests.at(-1).url, '/delivery/plan%2Epdf')
  const data = new FormData()
  data.append('file', new Blob(['attachment']), 'file.txt')
  await fetch(target + '/delivery/upload', { headers, method: 'POST', body: data })
  assert.match(requests.at(-1).body, /filename="file.txt"/)
  assert.match(requests.at(-1).body, /attachment/)
  assert.equal(
    await (await fetch(target + '/delivery/stream', { headers })).text(),
    'data: first\n\ndata: last\n\n',
  )
  const redirect = await fetch(target + '/delivery/redirect', { headers, redirect: 'manual' })
  assert.equal(redirect.status, 502)
  assert.equal(redirect.headers.get('location'), null)
  const second = await (await call('challenge', { issuer: issuers[1] })).json()
  const member = await (
    await call('exchange', proof(second.challenge, { uid: 'max', admin: false, issuer: issuers[1] }))
  ).json()
  const memberResponse = await fetch(target + '/auth/user', {
    headers: { ...headers, 'x-workspace-session': member.id },
  })
  assert.equal((await memberResponse.json()).user.orgRole, 'agent_editor')
  assert.equal(requests.at(-1).claims.sub, 'max')
  assert.equal(
    (await fetch(target + '/auth/user', { headers: { ...headers, origin: 'https://unpaired.invalid' } }))
      .status,
    401,
  )
  const live = await fetch(target + '/delivery/open', { headers })
  const stream = live.body.getReader()
  assert.equal(new TextDecoder().decode((await stream.read()).value), 'data: first\n\n')
  // SSE uses Connection: close framing. EOF and aborted reads both mean
  // the stream closed. No more payload may arrive after revocation.
  const closed = stream.read().catch(error => {
    assert.match(error.message, /terminated|aborted/i)
    return { done: true }
  })
  await fetch(origin + '/_workspace/close', {
    headers: { ...headers, origin, 'content-type': 'application/json' },
    method: 'POST',
    body: '{}',
  })
  assert.equal((await closed).done, true)
  assert.equal((await fetch(target + '/auth/user', { headers })).status, 401)
  assert.equal((await fetch(target + '/auth/user', { headers: { 'x-workspace-session': member.id } })).status, 200)
})
