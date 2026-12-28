/**
 * Studio and the public demos already load English namespaces on demand.
 * Reuse the largest generated modules in the fallback catalogue too. Keep
 * smaller namespaces together to avoid many extra requests on sign-in.
 * Vitest still loads the plain generated dictionary natively.
 */
const shared = new Set(['learn', 'automations', 'compliance', 'cms_site', 'server_settings', 'admin', 'studio_apps_edit',
        'studio_files', 'studio_tests', 'studio_warehouse', 'studio_workspace', 'studio_apps_panels', 'studio_apps_bi', 'studio_apps_insp', 'studio_apps_runtime']);

export function shareEnglishNamespaces() {
    return {
        name: 'share-english-namespaces',
        apply: 'build',
        enforce: 'pre',
        transform(source, id) {
            if (!id.endsWith('/src/i18n/en-defaults.js')) return null;
            // Each namespace is one group of JSON key/value lines. Keep its
            // position and let Vite share its module with the scoped loaders.
            const imports = new Map();
            const body = [];
            for (const line of source.split('\n')) {
                const name = line.startsWith('    "') ? line.slice(5, line.indexOf('.')) : '';
                if (!shared.has(name)) {
                    body.push(line);
                } else if (!imports.has(name)) {
                    imports.set(name, `import ${name} from './en/${name}.generated.mjs';`);
                    body.push(`    ...${name},`);
                }
            }
            if (!imports.size) return null;
            return { code: [...imports.values(), ...body].join('\n'), map: null };
        },
    };
}
