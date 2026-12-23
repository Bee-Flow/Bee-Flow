// Offline checks for the native sign-in boundary. No real accounts or keys.
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { test } from 'node:test'
import { createIdentity } from '../server/identity.mjs'
import { origin, issuers } from './addresses.mjs'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
let clock = 1234567890
const identity = createIdentity({
  publicKey: publicKey.export({ format: 'jwk' }).x,
  origin,
  issuers,
  now: () => clock,
})

function proof(overrides = {}) {
  const data = Buffer.from(
    JSON.stringify({
      iss: issuers[0],
      aud: origin,
      sub: 'demo',
      email: 'demo@example.invalid',
      name: 'Demo User',
      iat: clock,
      exp: clock + 30,
      nonce: identity.challenge(issuers[0]),
      ...overrides,
    }),
  )
  return { payload: data.toString('base64'), signature: sign(null, data, privateKey).toString('base64') }
}

test('one use, no implicit admin, logout and expiration', () => {
  const packet = proof({ isAdmin: true })
  const session = identity.redeem({ ...packet, nc_admin: true })
  assert.equal(session.subject, 'demo')
  assert.equal(identity.redeem(packet), null)
  assert.deepEqual(identity.user(session.id), {
    uid: 'demo',
    email: 'demo@example.invalid',
    displayName: 'Demo User',
    isNcAdmin: false,
  })
  identity.revoke(session.id)
  assert.equal(identity.user(session.id), null)
  const admin = identity.redeem(proof({ nc_admin: true }))
  assert.equal(identity.user(admin.id).isNcAdmin, true)
  clock += admin.lifetime
  assert.equal(identity.user(admin.id), null)
})

test('the origin, destination, signed role, signature and lifetime must all match', () => {
  assert.equal(identity.challenge('https://unpaired.invalid'), null)
  assert.equal(identity.redeem(proof({ iss: issuers[1] })), null)
  assert.equal(identity.redeem(proof({ aud: 'https://other.invalid' })), null)
  assert.equal(identity.redeem(proof({ iat: clock - 60, exp: clock - 30 })), null)
  assert.equal(identity.redeem(proof({ nc_admin: 'true' })), null)
  assert.equal(identity.redeem({ ...proof(), signature: '' }), null)
  const packet = proof()
  clock += 31
  assert.equal(identity.redeem(packet), null)
})

test('a stream survives a valid renewal but closes on revocation, identity change or expiry', async () => {
  const { EventEmitter } = await import('node:events')
  for (const reason of ['logout', 'role', 'account', 'expiry']) {
    const session = identity.redeem(proof())
    const response = new EventEmitter()
    let closed = 0
    response.destroy = () => { closed++; response.emit('close') }
    identity.track(session.id, response)
    clock += 70
    assert.equal(identity.redeem(proof(), session.id).id, session.id)
    clock += 25
    assert.equal(identity.user(session.id).uid, 'demo')
    assert.equal(closed, 0)
    if (reason === 'expiry') clock += 70
    else if (reason === 'logout') identity.revoke(session.id)
    else assert.equal(identity.redeem(proof(reason === 'role' ? { nc_admin: true } : { sub: 'other' }), session.id), null)
    assert.equal(identity.user(session.id), null)
    assert.equal(closed, 1)
    assert.equal(identity.redeem(proof(), session.id), null)
  }
})

test('fresh handles after expiry distinguish accounts, emails and administrator changes', () => {
  const first = identity.redeem(proof())
  clock += first.lifetime + 1
  assert.equal(identity.redeem(proof()).principal, first.principal)
  for (const change of [{ sub: 'other' }, { email: 'new@example.invalid' }, { nc_admin: true }]) {
    assert.notEqual(identity.redeem(proof(change)).principal, first.principal)
  }
})
