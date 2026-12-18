// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const id = 'onespace_beeflow'
const key = Buffer.from('MYXufoBy9wU8EiFyT7xYnWOVvQfMZOi5ZR6hH3z3Y9k=', 'base64')
const publicKey = createPublicKey({
  key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), key]),
  format: 'der',
  type: 'spki',
})
const [command, version] = process.argv.slice(2)
if (!/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/.test(version)) {
  throw new Error('Expected the release version, for example 1.2.0')
}
const file = id + '.zip'
const body = readFileSync(file)
if (!body.length || body.length > 4 * 1024 * 1024) throw new Error('Unexpected package size')
const message = Buffer.concat([Buffer.from('OneSpace extension v1\n' + id + '\n' + version + '\n'), body])
if (command === 'sign') {
  const builder = fileURLToPath(new URL('./extension-zip.py', import.meta.url))
  execFileSync('python3', [builder, '--check', version], { input: body })
  // Read only from stdin. Never write the private key to the working tree or logs.
  const signer = createPrivateKey(readFileSync(0))
  if (signer.asymmetricKeyType !== 'ed25519' || !createPublicKey(signer).equals(publicKey)) {
    throw new Error('Unexpected extension signing key')
  }
  writeFileSync(file + '.sig', sign(null, message, signer).toString('base64') + '\n', { flag: 'wx' })
} else if (command !== 'verify') {
  throw new Error('Use sign or verify')
}
const signature = readFileSync(file + '.sig', 'utf8').trim()
if (!/^[A-Za-z0-9+/]{86}==$/.test(signature) || !verify(null, message, publicKey, Buffer.from(signature, 'base64'))) {
  throw new Error('Invalid OneSpace extension signature')
}
console.log('Verified', id, version)
