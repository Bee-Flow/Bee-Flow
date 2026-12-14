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
 *   - `@org/<name>` or `@org/<name>/<file>`, for a library the app pins (`libraries`): the files of the
 *     release come in `files` under `__lib/<name>/`. A library file imports only its own files, the
 *     frame's modules and the other libraries the app pins; an app file never names `__lib/` itself.
 * Nothing is ever fetched: there is no fallback to a package host.
 *
 * Edit this file, never a copy.
 */

/** @typedef {{ file: string, line: number, col: number, code: string, source: 'bundle', message: string }} BundleDiagnostic */

export const APP_CODE_LOADERS = Object.freeze({ '.tsx': 'tsx', '.ts': 'ts' });
const EXTENSIONS = ['', '.tsx', '.ts', '/index.tsx', '/index.ts'];
const DIAGNOSTICS_MAX = 50;
const NS = 'bf-app-code';
/** The import prefix of an organisation library, and the folder its files take in `files`. */
export const LIBRARY_PREFIX = '@org/';
export const LIBRARY_DIR = '__lib';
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
 * The library an `@org/` import names and the file of it, or null when `spec` is no library import
 * or names a path that leaves the library. Pure string work.
 * @param {string} spec
 * @returns {{ name: string, sub: string } | null}
 */
export function libraryImport(spec) {
    if (!spec.startsWith(LIBRARY_PREFIX)) return null;
    const rest = spec.slice(LIBRARY_PREFIX.length);
    const slash = rest.indexOf('/');
    const name = slash < 0 ? rest : rest.slice(0, slash);
    const sub = slash < 0 ? '' : rest.slice(slash + 1);
    if (!name || sub.split('/').some((seg) => seg === '.' || seg === '..' || (seg === '' && sub !== ''))) return null;
    return { name, sub };
}

/**
 * Why an import specifier is refused, or null when it may be used.
 * @param {string} spec @param {readonly string[]} packages @param {readonly string[]} [libraries]  the libraries the app pins
 */
export function importProblem(spec, packages, libraries = []) {
    if (spec.startsWith('./') || spec.startsWith('../')) return null;
    if (spec.startsWith('/') || spec.includes('://') || spec.includes('\\')) return `"${spec}" is not a path inside the app code: import with a relative path ('./Row').`;
    if (packages.includes(spec)) return null;
    if (spec.startsWith(LIBRARY_PREFIX)) {
        // A library the app does not pin is refused like any other module, whether or not it exists anywhere.
        const lib = libraryImport(spec);
        if (lib && libraries.includes(lib.name)) return null;
    }
    return `"${spec}" is not available to app code. It may import relative files and: ${[...packages, ...libraries.map((l) => `${LIBRARY_PREFIX}${l}`)].join(', ')}.`;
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
 * The file of a library an `@org/<name>[/file]` import lands on, or the esbuild error when the
 * release has no such file.
 * @param {Record<string, string>} files @param {{ name: string, sub: string }} lib
 * @returns {string | { errors: Array<{ text: string }> }}
 */
function resolveLibraryFile(files, lib) {
    const found = resolveTreeImport(files, `${LIBRARY_DIR}/${lib.name}/x`, `./${lib.sub || 'index'}`);
    if (found && found.startsWith(`${LIBRARY_DIR}/${lib.name}/`)) return found;
    return { errors: [{ text: `Cannot find "${LIBRARY_PREFIX}${lib.name}${lib.sub ? `/${lib.sub}` : ''}": the release of "${lib.name}" has no such file.` }] };
}

/**
 * A relative import that leaves where its importer lives: a library file stays in its library, an
 * app file never reaches into a library's folder. The esbuild error, or null.
 * @param {string} importer @param {string} resolved @param {string} spec
 */
function leavesHome(importer, resolved, spec) {
    const home = importer.startsWith(`${LIBRARY_DIR}/`) ? `${importer.split('/').slice(0, 2).join('/')}/` : null;
    const inside = home ? resolved.startsWith(home) : !resolved.startsWith(`${LIBRARY_DIR}/`);
    if (inside) return null;
    return { errors: [{ text: `"${spec}" leaves ${home ? 'the library' : 'the app code'}: ${home ? 'a library imports only its own files' : 'a library is imported as @org/<name>'}.` }] };
}

/**
 * @param {Record<string, string>} files
 * @param {readonly string[]} packages
 * @param {readonly string[]} libraries
 * @param {Record<string, Set<string>>} imports  filled: importer -> what it imports
 */
function treePlugin(files, packages, libraries, imports) {
    return {
        name: 'beeflow-app-code',
        /** @param {PluginBuild} build */
        setup(build) {
            build.onResolve({ filter: /.*/ }, (/** @type {{ path: string, importer: string, kind: string }} */ args) => {
                if (args.kind === 'entry-point') return { path: ENTRY, namespace: NS };
                const importer = args.importer === ENTRY ? '' : args.importer;
                const problem = importProblem(args.path, packages, libraries);
                if (problem) return { errors: [{ text: problem }] };
                const record = (/** @type {string} */ target) => {
                    if (!importer) return;
                    if (!imports[importer]) imports[importer] = new Set();
                    imports[importer].add(target);
                };
                const lib = libraryImport(args.path);
                if (lib) {
                    const found = resolveLibraryFile(files, lib);
                    if (typeof found !== 'string') return found;
                    record(found);
                    return { path: found, namespace: NS };
                }
                if (!args.path.startsWith('.')) {
                    record(args.path);
                    return { path: args.path, external: true };
                }
                const resolved = resolveTreeImport(files, importer || ENTRY, args.path);
                if (!resolved) return { errors: [{ text: `Cannot find "${args.path}" from "${importer || 'the app code'}" in the app code.` }] };
                const leaves = leavesHome(importer, resolved, args.path);
                if (leaves) return leaves;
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
 * @param {{ files: Record<string, string>, components: Record<string, string>, packages: readonly string[], libraries?: readonly string[] }} input
 *   files: tree path -> text (the files of pinned libraries under `__lib/<name>/`); components: name -> entry path;
 *   libraries: the names of the libraries the app pins
 */
export async function bundleAppCode(esbuild, { files, components, packages, libraries = [] }) {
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
            sourcemap: 'external', outfile: 'app-code.js', plugins: [treePlugin(all, packages, libraries, seen)],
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
