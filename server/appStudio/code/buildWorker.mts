/**
 * The one build path of an app's code components, on the server.
 *
 *   await buildAppCode({ appId, orgId, def, dataModel, userId })
 *     -> { buildId, treeHash, schema, status: 'ok' | 'failed', diagnostics, cached }
 *
 * The steps:
 *   1. The working tree becomes a stored tree (stores/studioAppCode), by hash.
 *   2. The types: envTypes.mts writes `beeflow-env.d.ts` from the component schemas and the data
 *      model (only what a schema names), and `__check.ts` says each component's default export
 *      takes its <Name>Props: code that drifted from its schema fails the build.
 *   3. build_id = sha256(tree, schema, types, toolchain, the frame's modules): an identical build
 *      is not run again, its stored outcome is the answer.
 *   4. TypeScript 7 checks every .ts/.tsx file with the fixed strict config (typecheck.mts: a fresh
 *      directory, an explicit file list, `types: []`, declarations only from the pinned packages,
 *      an empty environment, the time and memory limits of STUDIO_APP_CODE_BUILD_MS and
 *      STUDIO_APP_CODE_BUILD_MEMORY_MB, the pool of STUDIO_APP_CODE_BUILD_CONCURRENCY).
 *   5. esbuild bundles every component into one module (shared/appCode/build.mjs): imports are
 *      refused unless relative inside the tree or a module of the frame (vendorPackage.mts).
 * An app may pin releases of its organisation's libraries (`def.code.libraries`, orgLibraries.mts): their
 * files join the tree under `__lib/<name>/` for both compilers and `@org/<name>` resolves to them. The
 * build id names the pinned release hashes, and the files are read only from the app's own organisation.
 * The build is green only when both pass. Its bundle and source map are stored as blobs (the
 * artifact), its diagnostics ({ file, line, col, code, source, message }, at most 50) and the
 * import graph of its files with it.
 *
 * Both compilers run as their own processes (tsc from the pool, esbuild's service), so a hostile
 * source never runs inside the server process; the bundle step has the same time limit.
 */

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { bundleAppCode } from '../../shared/appCode/build.mjs';
import type { CodeStore } from '../../stores/studioAppCode/codeStore.mts';
import { componentDecl, isObject, schemaHash } from './codeComponents.mts';
import { codeComponentEnvTypes } from './envTypes.mts';
import { buildMs, DIAGNOSTICS_MAX, toolchainName, typecheckFiles, type TypeDiagnostic } from './typecheck.mts';
import { frameModules, refreshVendorSettings, unavailableVendorSentence, vendorReadRoots, vendorTypes } from './vendorPackage.mts';
import { libraryIdPart, libraryPinsOf, LIBRARY_PREFIX, resolveLibraries, type LibraryDiagnostic } from './orgLibraries.mts';

const nodeRequire = createRequire(import.meta.url);

export const ENV_FILE = 'beeflow-env.d.ts';
export const CHECK_FILE = '__check.ts';

export interface Diagnostic { file: string; line: number; col: number; code: string; source: string; message: string }
export interface BuildInput {
    appId: string; orgId: string | null; def: unknown; dataModel?: unknown; userId: string | null; store?: CodeStore;
    /** The organisation libraries (default: the server's). */
    libraryStore?: import('../../stores/studioAppCode/orgLibraries.mts').OrgLibraryStore;
    /** A stored tree to build (a definition's pinned one) instead of the working tree. */
    tree?: string;
}
export interface BuildOutcome {
    buildId: string;
    treeHash: string;
    schema: string;
    status: 'ok' | 'failed';
    diagnostics: Diagnostic[];
    cached: boolean;
    imports?: Record<string, string[]>;
    /** The stored bundle of a green build (its blob's sha256), which the frame loads. */
    bundle?: string;
}

function defaultStore(): CodeStore {
    return (nodeRequire('../../stores/studioAppCode/index.mts') as { codeStore: () => CodeStore }).codeStore();
}

function components(def: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    const decls = isObject(def) && isObject(def.codeComponents) ? def.codeComponents : {};
    for (const name of Object.keys(decls)) {
        const decl = componentDecl(def, name);
        if (decl && typeof decl.entry === 'string') out[name] = decl.entry;
    }
    return out;
}

/** `__check.ts`: each component's default export must take the props its schema gives it. */
export function checkSource(entries: Record<string, string>): string {
    const lines = ["import type { ComponentType } from 'react';"];
    Object.keys(entries).sort().forEach((name, i) => {
        const spec = `./${entries[name].replace(/\.tsx?$/, '')}`;
        lines.push(`import C${i} from ${JSON.stringify(spec)};`);
        lines.push(`export const _${name}: ComponentType<${name}Props> = C${i};`);
    });
    return `${lines.join('\n')}\n`;
}

/** The toolchain a build id names: TypeScript, esbuild, and the frame's modules. */
export function buildToolchain(): string {
    const esbuild = nodeRequire('esbuild') as { version: string };
    return `${toolchainName()}+esbuild-${esbuild.version}+frame-${frameModules().join(',')}`;
}

/** The build id of a tree, a schema and its types: what an identical build would be called. */
export function buildIdOf(treeHash: string, schema: string, envTypes: string, toolchain: string, libraries: string | null = null): string {
    // An app without libraries keeps the id it always had.
    const parts = libraries === null ? [treeHash, schema, envTypes, toolchain] : [treeHash, schema, envTypes, toolchain, libraries];
    return `sha256:${createHash('sha256').update(JSON.stringify(parts)).digest('hex')}`;
}

/** The id the current tree pin, schema and data model would build to; the publish gate compares. */
export function expectedBuildId(def: unknown, dataModel: unknown): string | null {
    if (!isObject(def) || !isObject(def.code) || typeof def.code.tree !== 'string') return null;
    const envTypes = codeComponentEnvTypes({ components: def.codeComponents, dataModel });
    return buildIdOf(def.code.tree, schemaHash(def.codeComponents), envTypes, buildToolchain(), libraryIdPart(libraryPinsOf(def)));
}

function withDeadline<T>(work: Promise<T>, ms: number, onTimeout: () => T): Promise<T> {
    if (ms <= 0) return work;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(onTimeout()), ms); });
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** A failed vendor import, said the way the person can act on. */
function vendorSentences(diagnostics: Diagnostic[]): Diagnostic[] {
    return diagnostics.map((d) => {
        const end = d.message.indexOf('" is not available to app code');
        const sentence = d.message.startsWith('"') && end > 1 ? unavailableVendorSentence(d.message.slice(1, end)) : null;
        return sentence ? { ...d, message: `${sentence} ${d.message}` } : d;
    });
}

/** A problem in a library file is said by the name apps import it by (`@org/finance/rates.ts`), never by the folder the build keeps it in. */
function libraryNamed(d: Diagnostic): Diagnostic {
    const named = (text: string): string => text.split('__lib/').join(LIBRARY_PREFIX);
    return d.file.startsWith('__lib/') || d.message.includes('__lib/') ? { ...d, file: named(d.file), message: named(d.message) } : d;
}

/** The codes of a build that failed only because a pinned library release could not be read (orgLibraries.mts resolveLibraries). */
const LIBRARY_PROBLEM_CODES: readonly string[] = Object.freeze(['BF4001', 'BF4002']);

/** A component's entry file that exports nothing at all (empty, or only comments): BF1101. */
export const ENTRY_EMPTY_CODE = 'BF1101';
/** A component's entry file that is not there: BF1102. */
export const ENTRY_MISSING_CODE = 'BF1102';
/** A component's default export that does not take the props its declaration gives it: BF1103. */
export const ENTRY_MISMATCH_CODE = 'BF1103';

/**
 * A problem the generated `__check.ts` reports is a problem of a component's entry file: said on
 * that file (line 1), never on the file the build writes itself. An entry that is not a module
 * (TS2306: empty, or no export at all) gets its own code and sentence.
 */
function onEntryFile(d: Diagnostic, entries: Record<string, string>): Diagnostic {
    if (d.file !== CHECK_FILE) return d;
    const names = Object.keys(entries).sort();
    // checkSource: line 1 imports react, then two lines per component in name order.
    const name = names[Math.floor((d.line - 2) / 2)];
    const entry = name ? entries[name] : undefined;
    if (!name || !entry) return d;
    if (d.code === 'TS2306') {
        return { file: entry, line: 1, col: 1, code: ENTRY_EMPTY_CODE, source: d.source, message: `${entry} exports nothing: the file of the component ${name} must export the component as its default export.` };
    }
    if (d.code === 'TS2307') {
        return { file: entry, line: 1, col: 1, code: ENTRY_MISSING_CODE, source: d.source, message: `${entry} does not exist: the component ${name} names it as its file.` };
    }
    return { file: entry, line: 1, col: 1, code: ENTRY_MISMATCH_CODE, source: d.source, message: `The default export of ${entry} does not fit the component ${name}: ${d.message}` };
}

/** TypeScript over the tree with its types and the component check; the diagnostics, nothing stored. */
async function typecheckTree(texts: Record<string, string>, entries: Record<string, string>, envTypes: string, libraries: { files: Record<string, string>; names: string[] } = { files: {}, names: [] }): Promise<{ ok: boolean; diagnostics: Diagnostic[] }> {
    // The generated files are written last, so a tree file of the same name (codeTree.mts refuses
    // one; an older tree might hold it) can never stand in for them.
    const sources = Object.keys(texts).filter((p) => (p.endsWith('.ts') || p.endsWith('.tsx')) && p !== ENV_FILE && p !== CHECK_FILE).sort();
    const files: Record<string, string> = {};
    for (const p of sources) files[p] = texts[p];
    // The files of the pinned library releases are checked with the app's own types, as part of the app.
    const libSources = Object.keys(libraries.files).sort();
    for (const p of libSources) files[p] = libraries.files[p];
    const libPaths: Record<string, string> = {};
    for (const name of libraries.names) {
        libPaths[`@org/${name}`] = `./__lib/${name}/index`;
        libPaths[`@org/${name}/*`] = `./__lib/${name}/*`;
    }
    files[ENV_FILE] = envTypes;
    files[CHECK_FILE] = checkSource(entries);
    // The modules the import gate lets through: the frame's and the libraries THIS app pins (nothing else of the form @org/…).
    const modules = [...frameModules(), ...libraries.names.map((n) => `@org/${n}`)];
    const typed = await typecheckFiles(files, [...sources, ...libSources, ENV_FILE, CHECK_FILE], { extra: { paths: { ...vendorTypes(), ...libPaths }, readRoots: vendorReadRoots() }, modules });
    const diagnostics: Diagnostic[] = typed.diagnostics.map((d: TypeDiagnostic) => onEntryFile({ ...d }, entries));
    if (!typed.ok && !typed.diagnostics.length && typed.error) diagnostics.push({ file: '', line: 0, col: 0, code: `BF3${typed.errorCode === 'timeout' ? '001' : typed.errorCode === 'memory' ? '002' : '000'}`, source: 'typescript', message: typed.error });
    return { ok: typed.ok, diagnostics };
}

async function runBuild(texts: Record<string, string>, entries: Record<string, string>, envTypes: string, libraries: { files: Record<string, string>; names: string[] }): Promise<{ ok: boolean; diagnostics: Diagnostic[]; code: string; map: string; imports: Record<string, string[]> }> {
    const typed = await typecheckTree(texts, entries, envTypes, libraries);
    const esbuild = nodeRequire('esbuild');
    const bundled = await withDeadline(
        bundleAppCode(esbuild, { files: { ...texts, ...libraries.files }, components: entries, packages: frameModules(), libraries: libraries.names }),
        buildMs(),
        () => ({ ok: false, code: '', map: '', imports: {}, diagnostics: [{ file: '', line: 0, col: 0, code: 'BF2003', source: 'bundle' as const, message: `The bundle step was stopped after ${buildMs()} ms (STUDIO_APP_CODE_BUILD_MS).` }] }),
    );
    const diagnostics = [...typed.diagnostics, ...vendorSentences(bundled.diagnostics)].slice(0, DIAGNOSTICS_MAX).map(libraryNamed);
    return { ok: typed.ok && bundled.ok, diagnostics, code: bundled.code, map: bundled.map, imports: bundled.imports };
}

/**
 * Before a data-model save: would the pinned code still type-check against `dataModel`? Runs only
 * when the model changes the types the pinned build was made with (its build id would differ);
 * stores nothing. `changed: false` means the save leaves the code's types as they are.
 */
export async function trialTypecheck(input: { appId: string; orgId?: string | null; def: unknown; dataModel: unknown; store?: CodeStore }): Promise<{ changed: boolean; ok: boolean; diagnostics: Diagnostic[] }> {
    const def = input.def;
    const expected = expectedBuildId(def, input.dataModel);
    if (!isObject(def) || !isObject(def.code) || typeof def.code.tree !== 'string' || expected === null || expected === def.code.build) return { changed: false, ok: true, diagnostics: [] };
    const store = input.store || defaultStore();
    const texts = (await store.treeTexts(input.appId, def.code.tree)) || {};
    const envTypes = codeComponentEnvTypes({ components: def.codeComponents, dataModel: input.dataModel });
    const libs = await resolveLibraries({ orgId: input.orgId ?? null, pins: libraryPinsOf(def) });
    if (libs.problems.length) return { changed: true, ok: false, diagnostics: libs.problems.slice(0, DIAGNOSTICS_MAX) };
    const typed = await typecheckTree(texts, components(def), envTypes, libs);
    return { changed: true, ok: typed.ok, diagnostics: typed.diagnostics.slice(0, DIAGNOSTICS_MAX) };
}

/** Build the app's code as it is now. Never throws for code that does not build: that is a red build. */
export async function buildAppCode(input: BuildInput): Promise<BuildOutcome> {
    // The administrator's switches of the vendor libraries decide what the frame modules (and with them the build id) are.
    await refreshVendorSettings();
    const store = input.store || defaultStore();
    const treeHash = input.tree ?? (await store.snapshotTree(input.appId)).treeHash;
    const schema = schemaHash(isObject(input.def) ? input.def.codeComponents : undefined);
    const envTypes = codeComponentEnvTypes({ components: isObject(input.def) ? input.def.codeComponents : undefined, dataModel: input.dataModel });
    const pins = libraryPinsOf(input.def);
    const buildId = buildIdOf(treeHash, schema, envTypes, buildToolchain(), libraryIdPart(pins));
    const existing = await store.getBuild(input.appId, buildId);
    // A red build that only says a pinned release could not be read is asked again: the release may be there now.
    if (existing && !(existing.status === 'failed' && existing.diagnostics.some((d) => LIBRARY_PROBLEM_CODES.includes(String((d as Diagnostic).code))))) {
        return { buildId, treeHash, schema, status: existing.status, diagnostics: existing.diagnostics as Diagnostic[], cached: true, imports: existing.imports, bundle: existing.artifacts.bundle };
    }

    // Library code is read from the app's own organisation on THIS server, here, for this build: a bundle
    // that came with an import or a template is never run, and a pin that names nothing is a red build.
    const libs = await resolveLibraries({ orgId: input.orgId, pins, store: input.libraryStore });
    if (libs.problems.length) {
        await store.saveBuild(input.appId, { buildId, treeHash, status: 'failed', diagnostics: libs.problems, artifacts: {}, sourcemaps: {}, imports: {}, libraries: pins, toolchain: buildToolchain(), createdBy: input.userId });
        return { buildId, treeHash, schema, status: 'failed', diagnostics: libs.problems as LibraryDiagnostic[], cached: false };
    }
    const texts = (await store.treeTexts(input.appId, treeHash)) || {};
    const out = await runBuild(texts, components(input.def), envTypes, libs);
    const artifacts: Record<string, string> = {};
    const sourcemaps: Record<string, string> = {};
    if (out.ok) {
        artifacts.bundle = await store.putBlob(input.orgId, input.appId, out.code);
        if (out.map) sourcemaps.bundle = await store.putBlob(input.orgId, input.appId, out.map);
    }
    const status = out.ok ? 'ok' : 'failed';
    await store.saveBuild(input.appId, { buildId, treeHash, status, diagnostics: out.diagnostics, artifacts, sourcemaps, imports: out.imports, libraries: pins, toolchain: buildToolchain(), createdBy: input.userId });
    return { buildId, treeHash, schema, status, diagnostics: out.diagnostics, cached: false, imports: out.imports, bundle: artifacts.bundle };
}

/** The pin a definition gets for a build: the bundle only for a green one. */
export function pinOf(outcome: BuildOutcome): { tree: string; build: string; schema: string; bundle?: string } {
    const pin: { tree: string; build: string; schema: string; bundle?: string } = { tree: outcome.treeHash, build: outcome.buildId, schema: outcome.schema };
    if (outcome.status === 'ok' && outcome.bundle) pin.bundle = outcome.bundle;
    return pin;
}
