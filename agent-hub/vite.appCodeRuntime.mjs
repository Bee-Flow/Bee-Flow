import path from 'path'
import { bundleCmsReactRuntime } from './vite.cmsReactRuntime.mjs'

/**
 * The frame runtime of App Studio's code components, as a string: `import runtime from
 * 'virtual:app-code-runtime'`.
 *
 * src/appCode/runtime/entry.ts is bundled the way the website's React runtime is
 * (vite.cmsReactRuntime.mjs: React 19 from this package's own node_modules, production build,
 * minified, one IIFE) and adds the two modules of Bee Flow a component may import
 * (src/appCode/app, src/appCode/ui) and the pinned vendor libraries the server offers
 * (server/appStudio/code/vendorPackage.mts, `inFrame`). The host inlines the text into the
 * component's sealed frame, so a viewer's browser loads nothing from anybody to draw it.
 */
export const VIRTUAL_ID = 'virtual:app-code-runtime'
const RESOLVED_ID = `\0${VIRTUAL_ID}`
const EDITOR_ID = 'virtual:app-code-editor-runtime'

/** @param {{ root?: string }} [options] */
export function appCodeRuntime({ root = import.meta.dirname } = {}) {
    const dirs = ['src/appCode', 'src/marketing/reactBlock/runtime'].map((d) => path.resolve(root, d))
    const entries = new Map([
        [RESOLVED_ID, path.resolve(root, 'src/appCode/runtime/entry.ts')],
        ['\0' + EDITOR_ID, path.resolve(root, 'src/appCode/runtime/editorEntry.ts')],
    ])
    /** @type {Map<string, Promise<string>>} */
    const pending = new Map()
    return {
        name: 'beeflow-app-code-runtime',
        resolveId(id) {
            return entries.has('\0' + id) ? '\0' + id : null
        },
        async load(id) {
            const entry = entries.get(id)
            if (!entry) return null
            if (!pending.has(id)) pending.set(id, bundleCmsReactRuntime(root, entry, id !== RESOLVED_ID)
                .catch((err) => { pending.delete(id); throw err }))
            return `export default ${JSON.stringify(await pending.get(id))};`
        },
        configureServer(server) {
            server.watcher.on('change', (file) => {
                if (!dirs.some((dir) => file.startsWith(dir + path.sep))) return
                pending.clear()
                for (const id of entries.keys()) {
                    const mod = server.moduleGraph.getModuleById(id)
                    if (mod) server.moduleGraph.invalidateModule(mod)
                }
            })
        },
    }
}
