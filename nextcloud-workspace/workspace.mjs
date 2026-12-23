// This prefix stays inside the workspace. It matches the official Bee Flow
// bundle so its own Nextcloud behaviour runs without an AppAPI installation.
export const prefix = '/index.php/apps/app_api/proxy/bee_flow'

export function localPath(path) {
  return path.startsWith(prefix + '/') ? path.slice(prefix.length) : path
}

export function isDocument(path) {
  return path === '/' || path === '/app' || path.startsWith('/app/') || path === '/index.html'
}

// The official bundle uses both prefixed and relative URLs. Do not maintain a
// list of Bee Flow features here. New API families must work on day one.
export function isResource(path) {
  return (
    isDocument(path) ||
    /^\/(?:_workspace|assets|fonts|js|img|monaco|module-shims|automation-samples|studio-documents)(?:\/|$)/.test(
      path,
    ) ||
    /^\/(?:favicon[^/]*|app-icon\.svg|n8n-color\.png|(?:BeeFlow|bee-flow)-logo[^/]*|beeflow-runtime\.js|LICENSE\.md|NOTICE\.md)$/.test(
      path,
    )
  )
}
