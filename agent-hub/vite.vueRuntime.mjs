import { resolve } from 'node:path'
import { bundleCmsReactRuntime } from './vite.cmsReactRuntime.mjs'

// The build and dev server resolve historical TSX imports to Vue. The two
// sandboxed code editors build their own user code separately.
export function vueBindings() {
    const source = file => resolve(import.meta.dirname, 'src/vueRuntime', file)
    return {
        'react/jsx-runtime': source('index.ts'),
        'react/jsx-dev-runtime': source('index.ts'),
        'react-dom/client': source('client.ts'),
        'react-dom': source('index.ts'),
        react: source('index.ts'),
        'lucide-react': '@lucide/vue',
        '@tanstack/react-query': source('query.ts'),
        '@tanstack/react-virtual': source('ports/tanstack-react-virtual.ts'),
        '@tanstack/react-table': source('ports/tanstack-react-table.ts'),
        '@dnd-kit/core/dist/store': source('ports/dnd-kit-core-dist-store.ts'),
        '@dnd-kit/core': source('ports/dnd-kit-core.ts'),
        '@dnd-kit/utilities': source('ports/dnd-kit-utilities.ts'),
        '@dnd-kit/sortable': source('ports/dnd-kit-sortable.ts'),
        '@xyflow/react/dist/style.css': source('ports/xyflow-react.css'),
        '@xyflow/react': source('ports/xyflow-react.ts'),
        '@monaco-editor/react': source('ports/monaco-editor-react.ts'),
        'react-markdown': source('ports/react-markdown.ts'),
        'emoji-picker-react': source('ports/emoji-picker-react.ts'),
        recharts: source('ports/recharts.ts'),
    }
}

// Inspect the emitted graph, including lazy routes and dynamically loaded icons.
// User code in isolated sandbox frames is a string asset outside this graph.
export function assertVueRenderer() {
    return {
        name: 'beeflow-single-vue-renderer',
        apply: 'build',
        generateBundle(_options, bundle) {
            const modules = Object.values(bundle)
                .filter(item => item.type === 'chunk')
                .flatMap(item => Object.keys(item.modules))
                .map(id => id.replaceAll('\\', '/'))
            const unexpected = modules.find(id => /\/node_modules\/(react|react-dom|react-reconciler)\//.test(id))
            if (unexpected) this.error('Unexpected React renderer in application bundle: ' + unexpected)
            if (!modules.some(id => id.includes('/node_modules/@vue/runtime-dom/'))) {
                this.error('Application bundle does not contain the Vue DOM renderer')
            }
        },
    }
}

// Third-party Studio extensions import the public React SDK. Keep their ABI
// out of the application bundle and load it only on entry into a remote view.
// Serve ordinary module code, including under a CSP that forbids eval.
export function installedModuleRuntime() {
    const name = 'virtual:installed-module-runtime'
    const entry = resolve(import.meta.dirname, 'src/moduleRuntime/sharedRuntime.ts')
    return {
        name: 'beeflow-installed-module-runtime',
        resolveId(id) {
            return id === name ? '\0' + name : null
        },
        async load(id) {
            if (id !== '\0' + name) return null
            this.addWatchFile(entry)
            return bundleCmsReactRuntime(import.meta.dirname, entry)
        },
    }
}
