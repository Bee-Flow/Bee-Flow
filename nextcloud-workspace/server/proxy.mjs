import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'

// The upstream modules are a separate, pinned installation. Do not copy the
// connector code into the PHP app, or start its ExApp server and webhooks.
const configured = new WeakSet()
export function loadConnector({ directory, tenantKey, api, nextcloud, instanceId }) {
  if (!tenantKey || tenantKey.length < 24) throw new Error('Missing Bee Flow organization credential')
  const require = createRequire(resolve(directory, 'package.json'))
  const pkg = require('./package.json')
  const previous = new Map()
  const settings = {
    NEXTCLOUD_URL: nextcloud,
    BEEFLOW_API_BASE_URL: api,
    APP_VERSION: pkg.version,
    // Required at configuration import. No AppAPI endpoint or authentication
    // middleware is exposed and this process-local value is never shared.
    APP_SECRET: randomBytes(32).toString('hex'),
  }
  let config
  try {
    for (const [name, value] of Object.entries(settings)) {
      previous.set(name, process.env[name])
      process.env[name] = value
    }
    config = require('./src/config.js')
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
  // The upstream connector keeps its configuration in the Node module cache.
  // Never replace another workspace's tenant key in a live process.
  if (configured.has(config)) throw new Error('Use one process per workspace')
  if (config.apiBaseUrl !== api || config.nextcloudUrl !== nextcloud)
    throw new Error('Connector and workspace addresses do not agree')
  const { stableInstanceIdFallback } = require('./src/shared/orgNaming.js')
  configured.add(config)
  config.tenantKey = tenantKey
  config.ncInstanceId = instanceId || stableInstanceIdFallback(nextcloud)
  const { mintSaasJwt } = require('./src/auth.js')
  const { buildApiProxy, isSpaShellPath } = require('./src/proxy.js')
  const proxy = buildApiProxy()
  const express = require('express')

  function forward(req, res, next, user) {
    // All identity comes from the signed Nextcloud proof. A user-supplied
    // session or cookie must never supersede it.
    delete req.headers['x-session-token']
    req.beeflow = { user, jwt: mintSaasJwt(user) }
    restrictResponse(res)
    return proxy(req, res, next)
  }
  return { express, forward, isSpaShellPath, version: pkg.version }
}

// Keep the upstream's streaming implementation. Its usual Nextcloud reverse
// proxy is absent here, so contain browser-facing headers at this boundary.
function restrictResponse(res) {
  const writeHead = res.writeHead
  res.writeHead = function (status, ...args) {
    const fields = typeof args[0] === 'string' ? args[1] : args[0]
    if (fields) {
      if (Array.isArray(fields)) {
        for (let i = 0; i < fields.length; i += 2) this.setHeader(fields[i], fields[i + 1])
      } else {
        for (const [name, value] of Object.entries(fields)) this.setHeader(name, value)
      }
    }
    for (const header of this.getHeaderNames()) {
      if (
        /^(?:set-cookie2?|location|refresh|access-control-.*|service-worker-allowed|clear-site-data|link)$/i.test(
          header,
        )
      ) {
        this.removeHeader(header)
      }
    }
    this.setHeader('content-security-policy', "default-src 'none'; frame-ancestors 'none'; sandbox")
    this.setHeader('x-content-type-options', 'nosniff')
    this.setHeader('cache-control', 'private, no-store')
    this.setHeader('cross-origin-resource-policy', 'same-origin')
    return writeHead.call(this, status >= 300 && status < 400 && status !== 304 ? 502 : status)
  }
}
