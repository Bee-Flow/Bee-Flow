// SPDX-License-Identifier: AGPL-3.0-or-later
import { generateKeyPairSync } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'

test('Signatures bind the version and the complete archive to the pinned release key', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'onespace-signature-'))
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const key = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64')
  const input = privateKey.export({ format: 'pem', type: 'pkcs8' })
  for (const file of ['package.json', 'package-lock.json', 'onespace_beeflow', 'onespace_beeflow.tar.gz', 'onespace_beeflow.tar.gz.sha256']) {
    cpSync(file, join(cwd, file), { recursive: true })
  }
  cpSync('scripts/extension-zip.py', join(cwd, 'extension-zip.py'))
  const version = JSON.parse(readFileSync('package.json')).version
  const script = readFileSync('scripts/signature.mjs', 'utf8')
  const file = join(cwd, 'onespace_beeflow.zip')
  writeFileSync(file, readFileSync('onespace_beeflow.zip'))
  function run(action, release = version) {
    const result = spawnSync(process.execPath, ['signature.mjs', action, release], { cwd, input })
    assert.doesNotMatch(result.stdout + result.stderr, /BEGIN PRIVATE KEY/)
    return result.status
  }
  writeFileSync(join(cwd, 'signature.mjs'), script)
  assert.equal(run('sign'), 1)
  assert.equal(existsSync(file + '.sig'), false)
  writeFileSync(join(cwd, 'signature.mjs'), script.replace(/Buffer.from\('[A-Za-z0-9+/]{43}='/, "Buffer.from('" + key + "'"))
  assert.equal(run('sign', '0.0.1'), 1)
  assert.equal(run('sign'), 0)
  assert.equal(run('verify'), 0)
  assert.equal(run('verify', '0.0.1'), 1)
  writeFileSync(file, 'changed')
  assert.equal(run('verify'), 1)
})
