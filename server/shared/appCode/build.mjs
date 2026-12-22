// @typecheck strict
/**
 * Pure module resolution shared by the Studio TypeScript gate and Vite project plugin.
 * App code and each organisation library have separate roots. Only exact frame packages
 * are external. There is deliberately no filesystem or package-manager fallback.
 */
const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];
/** The import prefix of an organisation library, and the folder its files take in `files`. */
export const LIBRARY_PREFIX = '@org/';
export const LIBRARY_DIR = '__lib';
/** The bundle's generated entry: a tree file may never carry this name (codeTree.mts refuses it). */
export const ENTRY = '__bf_entry.ts';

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
    // TypeScript prefers TSX for a JSX import, then TS, then the
    // literal stem (such as data.jsx.ts or data.jsx/index.ts).
    if (base.endsWith('.jsx')) {
        const stem = base.slice(0, -4);
        for (const ext of ['.tsx', '.ts']) {
            if (Object.hasOwn(files, stem + ext)) return stem + ext;
        }
    }
    const name = base.endsWith('.js') ? base.slice(0, -3) : base;
    for (const ext of EXTENSIONS) {
        const candidate = `${name}${ext}`;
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
    if (spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('@/')) return null;
    if (spec.startsWith('/') || spec.includes('://') || spec.includes('\\')) return `"${spec}" is not a path inside the app code: import with a relative path ('./Row').`;
    if (packages.includes(spec)) return null;
    if (spec.startsWith(LIBRARY_PREFIX)) {
        // A library the app does not pin is refused like any other module, whether or not it exists anywhere.
        const lib = libraryImport(spec);
        if (lib && libraries.includes(lib.name)) return null;
    }
    return `"${spec}" is not available to app code. It may import relative files and: ${[...packages, ...libraries.map((l) => `${LIBRARY_PREFIX}${l}`)].join(', ')}.`;
}

/** The home of one file is the app root or one library's own folder.
 * @param {string} file */
export function homeOf(file) {
    return file.startsWith(LIBRARY_DIR + '/') ? file.split('/').slice(0, 2).join('/') + '/' : '';
}

/**
 * An alias or a relative import cannot cross a library boundary, even in a type-only file.
 * @param {string} importer @param {string} spec
 */
export function localImportProblem(importer, spec) {
    const alias = spec.startsWith('@/');
    const target = alias ? joinTreePath('', spec.slice(2)) : joinTreePath(importer, spec);
    if (target === null || spec.includes('\\')) return `"${spec}" is not a path inside the app code.`;
    const home = homeOf(importer);
    if (home && (alias || !target.startsWith(home))) return `"${spec}" leaves the library: a library imports only its own files.`;
    if (!home && (homeOf(target) || target === LIBRARY_DIR)) return `"${spec}" leaves the app code: a library is imported as @org/<name>.`;
    return null;
}

/**
 * Resolve a checked project import. Never defer a missing local file to a host resolver.
 * @param {{ files: Record<string, string>, packages: readonly string[], libraries: readonly string[] }} project
 * @param {string} importer @param {string} spec
 * @returns {{ id: string, external: boolean } | { error: string }}
 */
export function projectImport(project, importer, spec) {
    const problem = importProblem(spec, project.packages, project.libraries);
    if (problem) return { error: problem };
    if (project.packages.includes(spec)) return { id: spec, external: true };
    const lib = libraryImport(spec);
    const outside = lib ? null : localImportProblem(importer, spec);
    if (outside) return { error: outside };
    const base = lib ? `${LIBRARY_DIR}/${lib.name}/index.ts` : spec.startsWith('@/') ? '' : importer;
    const rel = lib ? lib.sub || 'index' : spec.startsWith('@/') ? spec.slice(2) : spec;
    const id = resolveTreeImport(project.files, base, rel);
    if (!id || id.endsWith('.d.ts')) return { error: `Cannot find "${spec}" from "${importer}" in the app code.` };
    return { id, external: false };
}
