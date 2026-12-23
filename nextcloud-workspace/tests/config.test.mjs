import { test } from 'node:test'
import assert from 'node:assert/strict'
import { configuration } from '../server/config.mjs'

test('accept separate HTTPS origins, reject unsafe or ambiguous browser addresses', () => {
  const env = {
    NEXTCLOUD_ORIGINS: 'https://cloud.example.test',
    WORKSPACE_ORIGIN: 'https://workspace.example.test',
    BEEFLOW_API_BASE_URL: 'http://api:3001',
    NEXTCLOUD_URL: 'http://nextcloud',
  }
  assert.equal(configuration(env).port, 5187)
  for (const origin of [env.NEXTCLOUD_ORIGINS, 'https://person@example.test', 'http://example.test', 'https://example.test/path', 'data:text/plain,x']) {
    assert.throws(() => configuration({ ...env, WORKSPACE_ORIGIN: origin }))
  }
})
