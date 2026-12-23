// Manual local preview only. Nothing here starts or updates Nextcloud or Bee Flow.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createWorkspace } from './server/application.mjs'
import { loadConnector } from './server/proxy.mjs'
import { configuration } from './server/config.mjs'
import { connectorDirectory, releaseDirectory } from './release.mjs'

const credential = (name) => {
  if (!process.env.CREDENTIALS_DIRECTORY) throw new Error('Workspace credentials are missing')
  return readFileSync(resolve(process.env.CREDENTIALS_DIRECTORY, name), 'utf8').trim()
}

const { origin, issuers, api, nextcloud, port } = configuration(process.env)
const connector = loadConnector({
  directory: connectorDirectory,
  tenantKey: credential('tenant'),
  api,
  nextcloud,
  instanceId: process.env.BEEFLOW_NC_INSTANCE_ID,
})
const app = createWorkspace({
  connector, origin, issuers,
  publicKey: credential('issuer.pub'),
  webRoot: resolve(releaseDirectory, 'public'),
  bridgeRoot: resolve(releaseDirectory, 'bridge'),
})
app.listen(port, '127.0.0.1', () => {
  console.log(`Bee Flow Workspace ready. Connector ${connector.version}.`)
})
