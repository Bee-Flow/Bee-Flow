// Browser origins must not contain credentials, paths or query strings.
function address(value, label, internal = false) {
  const url = new URL(value)
  if (url.origin !== value || !(url.protocol === 'https:' ||
    (url.protocol === 'http:' && (internal || ['127.0.0.1', 'localhost'].includes(url.hostname))))) {
    throw new Error('Invalid origin for ' + label)
  }
  return value
}

export function configuration(env) {
  const origin = address(env.WORKSPACE_ORIGIN, 'workspace')
  const issuers = env.NEXTCLOUD_ORIGINS.split(',').map(s => address(s.trim(), 'Nextcloud'))
  if (issuers.includes(origin)) throw new Error('The workspace requires a separate origin')
  const port = Number(env.WORKSPACE_PORT || new URL(origin).port || 5187)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid local port')
  return {
    origin, issuers, port,
    api: address(env.BEEFLOW_API_BASE_URL, 'Bee Flow server', true),
    nextcloud: address(env.NEXTCLOUD_URL, 'Nextcloud callback', true),
  }
}
