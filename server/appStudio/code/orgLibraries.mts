/**
 * The code libraries of an organisation, as the build and the routes use them.
 *
 * A library is a set of .ts/.tsx files an organisation keeps once and its apps import by name:
 * `import { vat } from '@org/finance'` (a file of it: '@org/finance/rates'). An app does not follow
 * a library: it pins a RELEASE, `code.libraries = { finance: "sha256:<hex>" }`, the hash of the
 * release's content. A new release changes nothing in an app until its owner upgrades the pin,
 * builds again and the type check passes.
 *
 *   isLibraryName(name)                  the names a library may have
 *   libraryFileRefusal(path, text)       why a file cannot be in a library (the rules of an app's tree)
 *   libraryBytesBudget / librariesPerOrg / librariesPerApp   the limits, from env (0 = unlimited)
 *   canonLibraryPins(value, push)        the pin of an app: names to release hashes, nothing else
 *   libraryPinsOf(def)                   the pins a definition holds
 *   resolveLibraries({ orgId, pins })    the files of the pinned releases of THAT organisation,
 *                                        under __lib/<name>/, or the diagnostics of what is missing
 *
 * A library is code that the app's own build compiles with the app's own types and runs in the app's
 * own frame: it declares no component, action, binding or capability, so it can reach nothing the app
 * does not give the component that imports it. It is resolved only from the organisation of the app
 * being built, and only from the release hash the app pins.
 */

import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import type { OrgLibraryStore } from '../../stores/studioAppCode/orgLibraries.mts';
import { isObject, isTreePath } from './codeComponents.mts';

export { canonLibraryPins, isLibraryName, libraryIdPart, libraryPinsOf, librariesPerApp, LIBRARY_PREFIX } from './libraryPins.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;

/** The folder a library's files take in a build; no tree path of an app may use it. */
export const LIBRARY_DIR = '__lib';
/** The names the build writes itself (buildWorker.mts ENV_FILE and CHECK_FILE, build.mjs ENTRY, the compiler config). */
export const GENERATED_NAMES: readonly string[] = Object.freeze(['beeflow-env.d.ts', '__check.ts', '__bf_entry.ts', 'tsconfig.json']);
const EXTENSIONS: readonly string[] = Object.freeze(['.ts', '.tsx']);

export interface LibraryDiagnostic { file: string; line: number; col: number; code: string; source: string; message: string }

export const libraryDir = (name: string): string => `${LIBRARY_DIR}/${name}/`;

/** STUDIO_APP_CODE_LIBRARY_BYTES: what the files of one library may hold together; 0 = unlimited. */
export function libraryBytesBudget(): number {
    return envInt('STUDIO_APP_CODE_LIBRARY_BYTES', 2 * 1024 * 1024, { min: 0 });
}

/** STUDIO_APP_CODE_LIBRARIES_PER_ORG: how many libraries one organisation keeps; 0 = unlimited. */
export function librariesPerOrg(): number {
    return envInt('STUDIO_APP_CODE_LIBRARIES_PER_ORG', 200, { min: 0 });
}

/** Why `path` with `text` cannot be a file of a library, or null. The rules of a file of an app's tree. */
export function libraryFileRefusal(path: unknown, text: unknown): string | null {
    if (!isTreePath(path)) return 'A path is relative and "/"-separated, without "." or ".." segments, such as rates.ts.';
    if (!EXTENSIONS.some((ext) => path.endsWith(ext))) return `A library file ends in one of ${EXTENSIONS.join(', ')}.`;
    if ([...path].some((c) => c.trim() === '')) return 'A path has no spaces.';
    const reserved = path.split('/').find((seg) => GENERATED_NAMES.includes(seg) || seg === LIBRARY_DIR);
    if (reserved) return `${reserved} is a name the build writes itself; pick another name.`;
    if (typeof text !== 'string') return 'The text of a file is a string.';
    return null;
}

/** The files of a library as sent by a client: a list of { path, text } to a map; the first problem as a sentence. */
export function libraryFilesFrom(raw: unknown): { files: Record<string, string> } | { error: string } {
    const files: Record<string, string> = {};
    let bytes = 0;
    const budget = libraryBytesBudget();
    for (const entry of Array.isArray(raw) ? raw : []) {
        const path = isObject(entry) ? entry.path : undefined;
        const text = isObject(entry) ? entry.text : undefined;
        const problem = libraryFileRefusal(path, text);
        if (problem) return { error: problem };
        if (Object.hasOwn(files, path as string)) return { error: `"${String(path)}" came twice.` };
        bytes += Buffer.byteLength(text as string, 'utf8');
        if (budget > 0 && bytes > budget) return { error: `A library holds at most ${budget} bytes (STUDIO_APP_CODE_LIBRARY_BYTES).` };
        files[path as string] = text as string;
    }
    return { files };
}

function defaultStore(): OrgLibraryStore {
    return (nodeRequire('../../stores/studioAppCode/index.mts') as { orgLibraryStore: () => OrgLibraryStore }).orgLibraryStore();
}

const problem = (code: string, message: string): LibraryDiagnostic => ({ file: '', line: 0, col: 0, code, source: 'library', message });

/**
 * The files of every pinned release, under `__lib/<name>/`, read from the organisation's own
 * libraries. A pin that names no release of this organisation (another organisation's hash, a
 * deleted library, a release this server never had) is a diagnostic, never a fallback.
 */
export async function resolveLibraries(input: { orgId: string | null; pins: Record<string, string>; store?: OrgLibraryStore }): Promise<{ files: Record<string, string>; names: string[]; problems: LibraryDiagnostic[] }> {
    const names = Object.keys(input.pins).sort();
    const files: Record<string, string> = {};
    const problems: LibraryDiagnostic[] = [];
    if (!names.length) return { files, names, problems };
    if (!input.orgId) {
        return { files, names, problems: [problem('BF4001', 'This app pins organisation libraries, but it does not belong to an organisation, so they cannot be read.')] };
    }
    const store = input.store ?? defaultStore();
    for (const name of names) {
        const release = await store.releaseFiles(input.orgId, name, input.pins[name]);
        if (!release) {
            problems.push(problem('BF4002', `The library "${name}" has no release ${input.pins[name].slice(0, 19)}… in this organisation. Pin a release that exists, or remove the library from this app.`));
            continue;
        }
        for (const [path, text] of Object.entries(release.files)) {
            if (libraryFileRefusal(path, text) === null) files[`${libraryDir(name)}${path}`] = text;
        }
    }
    return { files, names, problems };
}
