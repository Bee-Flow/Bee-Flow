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

/** @param {{ root?: string }} [options] */
export function appCodeRuntime({ root = import.meta.dirname } = {}) {
    const dirs = ['src/appCode', 'src/marketing/reactBlock/runtime'].map((d) => path.resolve(root, d))
    const entry = path.resolve(root, 'src/appCode/runtime/entry.ts')
    /** @type {Promise<string> | null} */
    let pending = null
    const bundle = () => {
        if (!pending) pending = bundleCmsReactRuntime(root, entry).catch((err) => { pending = null; throw err })
        return pending
    }
    return {
        name: 'beeflow-app-code-runtime',
        resolveId(id) {
            return id === VIRTUAL_ID ? RESOLVED_ID : null
        },
        async load(id) {
            if (id !== RESOLVED_ID) return null
            return `export default ${JSON.stringify(await bundle())};`
        },
        configureServer(server) {
            server.watcher.on('change', (file) => {
                if (!dirs.some((dir) => file.startsWith(dir + path.sep))) return
                pending = null
                const mod = server.moduleGraph.getModuleById(RESOLVED_ID)
                if (mod) server.moduleGraph.invalidateModule(mod)
            })
        },
    }
}
