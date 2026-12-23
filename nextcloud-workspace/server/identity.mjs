import { createHmac, createPublicKey, randomBytes, verify } from 'node:crypto'

const newId = () => randomBytes(32).toString('hex')
const unixTime = () => Math.floor(Date.now() / 1000)
const lifetime = 90

// This layer identifies the current Nextcloud user. Only the original
// connector, downstream, can issue Bee Flow credentials.
export function createIdentity({ publicKey, origin, issuers, now = unixTime }) {
  const raw = Buffer.from(publicKey, 'base64')
  if (raw.length !== 32) throw new Error('Invalid workspace pairing')
  const verifier = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') },
    format: 'jwk',
  })
  // Compare renewed identities even after the old handle expired. This
  // opaque marker grants no access and changes on a service restart.
  const instance = randomBytes(32)
  const pending = new Map()
  const sessions = new Map()
  function revoke(id) {
    const entry = sessions.get(id)
    if (!entry) return
    sessions.delete(id)
    clearTimeout(entry.timer)
    for (const close of entry.streams) close()
    entry.streams.clear()
  }

  function extend(id, entry, time) {
    clearTimeout(entry.timer)
    entry.expires = time + lifetime
    entry.timer = setTimeout(() => revoke(id), lifetime * 1000)
    entry.timer.unref()
    sessions.set(id, entry)
    const { uid, email, isNcAdmin } = entry.user
    const principal = createHmac('sha256', instance)
      .update(JSON.stringify([entry.issuer, uid, email, isNcAdmin])).digest('base64url')
    return { id, lifetime, subject: uid, principal }
  }

  function prune(map, time) {
    for (const [id, entry] of map) if (entry.expires <= time) map.delete(id)
  }

  function challenge(issuer) {
    const time = now()
    prune(pending, time)
    for (const [id, entry] of sessions) if (entry.expires <= time) revoke(id)
    if (!issuers.includes(issuer) || pending.size >= 256) return null
    const nonce = newId()
    pending.set(nonce, { issuer, expires: time + 30 })
    return nonce
  }

  function redeem({ payload, signature }, previousId) {
    if (typeof payload !== 'string' || typeof signature !== 'string') return null
    const body = Buffer.from(payload, 'base64')
    const sig = Buffer.from(signature, 'base64')
    if (sig.length !== 64 || !verify(null, body, verifier, sig)) return null
    let proof
    try {
      proof = JSON.parse(body.toString('utf8'))
    } catch {
      return null
    }
    const { iss, aud, sub, name, email, nc_admin, iat, exp, nonce } = proof ?? {}
    const record = pending.get(nonce)
    pending.delete(nonce)
    const time = now()
    if (
      !record ||
      record.expires <= time ||
      iss !== record.issuer ||
      aud !== origin ||
      !Number.isSafeInteger(iat) ||
      iat > time + 5 ||
      exp !== iat + 30 ||
      exp <= time ||
      typeof sub !== 'string' ||
      sub.trim() === '' ||
      sub.length > 255 ||
      /[^\x20-\x7e]/.test(sub) ||
      typeof name !== 'string' ||
      typeof email !== 'string' ||
      !email.includes('@') ||
      email.length > 320 ||
      (nc_admin !== undefined && typeof nc_admin !== 'boolean')
    )
      return null

    const user = Object.freeze({ uid: sub, email, displayName: name || sub, isNcAdmin: nc_admin === true })
    // Only the same signed identity can extend a live stream. Never transfer
    // privileges, response bodies or a session between browser accounts.
    if (previousId) {
      const current = sessions.get(previousId)
      if (!current) return null
      if (current.expires <= time || current.issuer !== iss || current.user.uid !== sub ||
          current.user.email !== email || current.user.isNcAdmin !== user.isNcAdmin) {
        revoke(previousId)
        return null
      }
      current.user = user
      return extend(previousId, current, time)
    }
    if (sessions.size >= 512) return null
    return extend(newId(), { issuer: iss, user, streams: new Set() }, time)
  }

  function user(id) {
    const active = sessions.get(id)
    if (!active) return null
    if (active.expires > now()) return active.user
    revoke(id)
    return null
  }

  function track(id, response) {
    const current = sessions.get(id)
    if (!current) return response.destroy()
    const close = () => response.destroy()
    current.streams.add(close)
    response.once('close', () => current.streams.delete(close))
  }

  return { challenge, redeem, user, revoke, track }
}
