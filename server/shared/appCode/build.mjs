// @typecheck strict
/**
 * The bundle of an app's code components: every component of the app in ONE CommonJS module,
 * `module.exports = { <Name>: <component>, ... }`, that the frame runtime of App Studio runs with
 * a `require` that knows only the frame's modules (agent-hub src/appCode/runtime). The bundler is
 * passed in (native esbuild on the server, esbuild-wasm in a browser share the build API); plain
 * functions, no platform API, no network: the files come as a map.
 *
 *   await bundleAppCode(esbuild, { files, components, packages })
 *     -> { ok, code, map, imports: { <file>: [<resolved file or package>] }, diagnostics }
 *
 * Imports are refused unless they are:
 *   - relative ('./Row', '../../lib/sum') and land on a file of the tree; the path may leave out
 *     the extension (.tsx, .ts) or name a folder with an index file; never above the tree's root;
 *   - one of `packages`, the modules the frame provides (react, react-dom, @beeflow/app,
 *     @beeflow/ui and the fixed vendor package the server allows).
 * Nothing is ever fetched: there is no fallback to a package host.
 *
 * Edit this file, never a copy.
 */

/** @typedef {{ file: string, line: number, col: number, code: string, source: 'bundle', message: string }} BundleDiagnostic */

export const APP_CODE_LOADERS = Object.freeze({ '.tsx': 'tsx', '.ts': 'ts' });
const EXTENSIONS = ['', '.tsx', '.ts', '/index.tsx', '/index.ts'];
const DIAGNOSTICS_MAX = 50;
const NS = 'bf-app-code';
/** The bundle's generated entry: a tree file may never carry this name (codeTree.mts refuses it). */
export const ENTRY = '__bf_entry.ts';

/** @param {string} p */
const loaderFor = (p) => (p.endsWith('.tsx') ? 'tsx' : 'ts');

/**
 * The tree path `spec` names from `importer`, or null when it leaves the tree. Pure string work.
 * @param {string} importer @param {string} spec
 */
export function joinTreePath(importer, spec) {
    const parts = importer.split('/').slice(0, -1);
    for (const seg of spec.split('/')) {
        if (seg === '' || seg === '.') continue;
        if (seg === '..') {
            if (!parts.length) return null;
            parts.pop();
        } else parts.push(seg);
    }
    return parts.join('/');
}

/**
 * The file of the tree an import lands on, or null.
 * @param {Record<string, string>} files @param {string} importer @param {string} spec
 */
export function resolveTreeImport(files, importer, spec) {
    const base = joinTreePath(importer, spec);
    if (base === null) return null;
    for (const ext of EXTENSIONS) {
        const candidate = `${base}${ext}`;
        if (Object.hasOwn(files, candidate)) return candidate;
    }
    return null;
}

/**
 * Why an import specifier is refused, or null when it may be used.
 * @param {string} spec @param {readonly string[]} packages
 */
export function importProblem(spec, packages) {
    if (spec.startsWith('./') || spec.startsWith('../')) return null;
    if (spec.startsWith('/') || spec.includes('://') || spec.includes('\\')) return `"${spec}" is not a path inside the app code: import with a relative path ('./Row').`;
    if (packages.includes(spec)) return null;
    return `"${spec}" is not available to app code. It may import relative files and: ${packages.join(', ')}.`;
}

/**
 * The part of esbuild's plugin build this plugin uses.
 * @typedef {{
 *   onResolve: (options: { filter: RegExp }, callback: (args: { path: string, importer: string, kind: string }) => unknown) => void,
 *   onLoad: (options: { filter: RegExp, namespace: string }, callback: (args: { path: string }) => unknown) => void,
 * }} PluginBuild
 */
/**
 * The part of esbuild (native or esbuild-wasm) the bundle uses.
 * @typedef {{ build: (options: Record<string, unknown>) => Promise<{ outputFiles?: Array<{ path: string, text: string }> }> }} Esbuild
 */

/**
 * @param {Record<string, string>} files
 * @param {readonly string[]} packages
 * @param {Record<string, Set<string>>} imports  filled: importer -> what it imports
 */
function treePlugin(files, packages, imports) {
    return {
        name: 'beeflow-app-code',
        /** @param {PluginBuild} build */
        setup(build) {
            build.onResolve({ filter: /.*/ }, (/** @type {{ path: string, importer: string, kind: string }} */ args) => {
                if (args.kind === 'entry-point') return { path: ENTRY, namespace: NS };
                const importer = args.importer === ENTRY ? '' : args.importer;
                const problem = importProblem(args.path, packages);
                if (problem) return { errors: [{ text: problem }] };
                const record = (/** @type {string} */ target) => {
                    if (!importer) return;
                    if (!imports[importer]) imports[importer] = new Set();
                    imports[importer].add(target);
                };
                if (!args.path.startsWith('.')) {
                    record(args.path);
                    return { path: args.path, external: true };
                }
                const resolved = resolveTreeImport(files, importer || ENTRY, args.path);
                if (!resolved) return { errors: [{ text: `Cannot find "${args.path}" from "${importer || 'the app code'}" in the app code.` }] };
                record(resolved);
                return { path: resolved, namespace: NS };
            });
            build.onLoad({ filter: /.*/, namespace: NS }, (/** @type {{ path: string }} */ args) => {
                if (args.path === ENTRY) return { contents: files[ENTRY], loader: 'ts' };
                return { contents: files[args.path], loader: loaderFor(args.path) };
            });
        },
    };
}

/** @param {unknown} err @returns {BundleDiagnostic[]} */
function diagnosticsOf(err) {
    const e = /** @type {{ errors?: Array<{ text?: string, location?: { file?: string, line?: number, column?: number } | null }>, message?: string }} */ (err || {});
    const list = Array.isArray(e.errors) && e.errors.length ? e.errors : [{ text: e.message || String(err), location: null }];
    return list.slice(0, DIAGNOSTICS_MAX).map((x) => ({
        file: x.location && x.location.file ? String(x.location.file).replace(`${NS}:`, '') : '',
        line: x.location && typeof x.location.line === 'number' ? x.location.line : 0,
        col: x.location && typeof x.location.column === 'number' ? x.location.column + 1 : 0,
        code: 'BF2001', source: 'bundle', message: String(x.text || '').slice(0, 600),
    }));
}

/**
 * Bundle the components of an app.
 * @param {Esbuild} esbuild
 * @param {{ files: Record<string, string>, components: Record<string, string>, packages: readonly string[] }} input
 *   files: tree path -> text; components: name -> entry path
 */
export async function bundleAppCode(esbuild, { files, components, packages }) {
    const names = Object.keys(components).sort();
    const entry = names.map((name) => `export { default as ${name} } from ${JSON.stringify(`./${components[name]}`)};`).join('\n');
    /** @type {Record<string, Set<string>>} */
    const seen = {};
    const all = { ...files, [ENTRY]: entry || 'export {};' };
    for (const name of names) {
        if (!Object.hasOwn(files, components[name])) {
            return { ok: false, code: '', map: '', imports: {}, diagnostics: [{ file: components[name], line: 0, col: 0, code: 'BF2002', source: 'bundle', message: `The entry file of ${name} (${components[name]}) is not in the app code.` }] };
        }
    }
    try {
        const result = await esbuild.build({
            entryPoints: [ENTRY], bundle: true, format: 'cjs', platform: 'browser', target: 'es2020',
            jsx: 'automatic', write: false, logLevel: 'silent', legalComments: 'none', minify: false,
            sourcemap: 'external', outfile: 'app-code.js', plugins: [treePlugin(all, packages, seen)],
        });
        const outputs = result.outputFiles || [];
        const code = outputs.find((o) => o.path.endsWith('.js'));
        const map = outputs.find((o) => o.path.endsWith('.map'));
        /** @type {Record<string, string[]>} */
        const imports = {};
        for (const [file, set] of Object.entries(seen)) imports[file] = [...set].sort();
        return { ok: true, code: code ? code.text : '', map: map ? map.text : '', imports, diagnostics: [] };
    } catch (err) {
        return { ok: false, code: '', map: '', imports: {}, diagnostics: diagnosticsOf(err) };
    }
}
