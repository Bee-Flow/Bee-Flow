/**
 * Compile an immutable Studio project. TypeScript 7 checks the complete tree and the generated
 * component and data contracts. Vite 8 builds its React entries in a fresh, restricted process.
 * CSS class names and asset types come from the same files Vite receives. The frame loads a
 * single self-contained artifact with lazy chunk factories, local styles and a visual catalogue.
 * Only a successful result from both compilers becomes a publishable build.
 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { activeRules } from '../activeRules.mts';
import type { BuildRow, CodeStore } from '../../stores/studioAppCode/codeStore.mts';
import { componentDecl, isObject, schemaHash } from './codeComponents.mts';
import { codeComponentEnvTypes } from './envTypes.mts';
import { DIAGNOSTICS_MAX, typecheckFiles } from './typecheck.mts';
import { bundledVendors, frameModules, refreshVendorSettings, unavailableVendorSentence, vendorReadRoots, vendorTypes } from './vendorPackage.mts';
import { CORE_MODULES, VENDORS, installedRelease } from './vendorCatalog.mts';
import { sha256Of, treeHashOf, verifiedManifest } from '../../stores/studioAppCode/treeContent.mts';
import { libraryIdPart, libraryPinsOf, LIBRARY_PREFIX, resolveLibraries } from './orgLibraries.mts';
import { CHECK_FILE, ENV_FILE, ENTRY, codeFileRefusal } from './projectFiles.mts';
import { buildStyles, buildVite, projectTypes } from './projectCompiler.mts';
import { ISOLATION_CODE } from './compilerProcess.mts';
import { projectToolchain } from './compilerToolchain.mts';
import { intactProject, projectArtifacts } from './projectArtifacts.mts';
import { problem, type Diagnostic, type Files, type Project, type Styles } from './compiler/project.mts';

export { CHECK_FILE, ENV_FILE, type Diagnostic };
const nodeRequire = createRequire(import.meta.url);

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

function components(def: unknown, files: Files): Record<string, string> {
    const out: Record<string, string> = {};
    const decls = isObject(def) && isObject(def.codeComponents) ? def.codeComponents : {};
    for (const name of Object.keys(decls)) {
        const decl = componentDecl(def, name);
        if (decl && typeof decl.entry === 'string') out[name] = decl.entry;
        // A project may provide a stable context/layout across its full React screens.
        if (decl?.visual === true && Object.hasOwn(files, 'app/Root.tsx')) out.__bfRoot = 'app/Root.tsx';
    }
    return out;
}

/** `__check.ts`: each component's default export must take the props its schema gives it. */
export function checkSource(entries: Record<string, string>): string {
    const lines = ["import type { ComponentType } from 'react';"];
    Object.keys(entries).sort().forEach((name, i) => {
        const spec = `./${entries[name].replace(/\.tsx?$/, '')}`;
        lines.push(`import C${i} from ${JSON.stringify(spec)};`);
        const props = name === '__bfRoot' ? '{ children: import("react").ReactNode; screen: string; screenId: string }' : name + 'Props';
        lines.push(`export const _${name}: ComponentType<${props}> = C${i};`);
    });
    return `${lines.join('\n')}\n`;
}


export function buildToolchain(modules = frameModules()): string {
    try { return projectToolchain(modules).toolchain; }
    catch { return 'studio-compiler-unavailable'; }
}

function environment(def: unknown, dataModel: unknown): string {
    const input = { components: isObject(def) ? def.codeComponents : undefined, dataModel, definition: def };
    return codeComponentEnvTypes(input);
}

/** Only active rules affect a build. Editing an unpublished rule must leave the app usable. */
function rulesPart(model: unknown): string {
    const rules = activeRules(model);
    return rules ? schemaHash(rules) : '';
}

function identity(treeHash: string, def: unknown, dataModel: unknown, packages = frameModules(), toolchain = buildToolchain(packages)) {
    const schema = schemaHash(isObject(def) ? def.codeComponents : undefined);
    const env = environment(def, dataModel);
    const pins = libraryPinsOf(def);
    const buildId = buildIdOf(treeHash, schema, env + rulesPart(dataModel), toolchain, libraryIdPart(pins));
    return { treeHash, buildId, toolchain, schema, env, pins, packages };
}

type Identity = ReturnType<typeof identity>;
type Libraries = Awaited<ReturnType<typeof resolveLibraries>>;
type Compiled = { diagnostics: Diagnostic[]; code?: string; map?: string; manifest?: string; imports?: Record<string, string[]> };

/** The build id of a tree, a schema and its types: what an identical build would be called. */
export function buildIdOf(treeHash: string, schema: string, envTypes: string, toolchain: string, libraries: string | null = null): string {
    // An app without libraries keeps the id it always had.
    const parts = libraries === null ? [treeHash, schema, envTypes, toolchain] : [treeHash, schema, envTypes, toolchain, libraries];
    return `sha256:${createHash('sha256').update(JSON.stringify(parts)).digest('hex')}`;
}


/** The id the current tree pin, schema and model would produce now. */
export function expectedBuildId(def: unknown, dataModel: unknown, packages?: string[]): string | null {
    if (!isObject(def) || !isObject(def.code) || typeof def.code.tree !== 'string') return null;
    return identity(def.code.tree, def, dataModel, packages).buildId;
}

/** Recheck the typed contract of a retained release without invoking a compiler. */
export function retainedBuildId(def: unknown, dataModel: unknown, toolchain: string): string | null {
    if (!isObject(def) || !isObject(def.code) || typeof def.code.tree !== 'string') return null;
    return identity(def.code.tree, def, dataModel, [], toolchain).buildId;
}

type StoredProject = { appId: string; store: CodeStore; def: unknown; dataModel: unknown; packages?: string[] };

/**
 * Allow a verified green build made before the administrator approved another package.
 * Recompute its full identity with today's compiler and its original, still approved inputs.
 * A revoked package, changed revision, altered model or broken manifest still invalidates it.
 */
export async function buildMatches(input: StoredProject, build: BuildRow): Promise<boolean> {
    const { appId, store, def, dataModel, packages = frameModules() } = input;
    if (expectedBuildId(def, dataModel, packages) === build.buildId) return true;
    if (build.status !== 'ok' || retainedBuildId(def, dataModel, build.toolchain) !== build.buildId) return false;
    const manifest = await verifiedManifest(store, appId, build);
    const revisions = manifest?.revisions;
    if (!isObject(revisions)) return false;
    const previous = VENDORS.filter(v => Object.hasOwn(revisions, v.name));
    if (previous.length !== Object.keys(revisions).length) return false;
    if (!previous.every(v => packages.includes(v.name) && installedRelease(v)?.revision === revisions[v.name])) return false;
    const modules = [...CORE_MODULES, ...previous.map(v => v.name)];
    return modules.length < packages.length && buildToolchain(modules) === build.toolchain;
}

/** Used when a model save would otherwise force a new build of the pinned tree. */
export async function matchingPin(input: StoredProject): Promise<boolean> {
    const { def, store, appId } = input;
    if (!isObject(def) || !isObject(def.code) || typeof def.code.build !== 'string') return false;
    const row = await store.getBuild(appId, def.code.build);
    return !!row && buildMatches(input, row);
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


/** The compiler never treats a stored legacy file as a generated file or project setting. */
function projectOf(texts: Files | null, libs: Libraries, packages: string[]): Project | { diagnostics: Diagnostic[] } {
    if (libs.problems.length) return { diagnostics: libs.problems.slice(0, DIAGNOSTICS_MAX) };
    if (!texts) return { diagnostics: [problem('', 'The source revision is incomplete. Restore the code and build again.', 'BF3003')] };
    const files: Files = {};
    for (const [file, text] of Object.entries(texts)) {
        if ([CHECK_FILE, ENV_FILE, ENTRY].includes(file)) continue;
        const refused = codeFileRefusal(file, text);
        if (refused) return { diagnostics: [problem(file, refused.error, 'BF1003')] };
        files[file] = text;
    }
    return { files: { ...files, ...libs.files }, packages, libraries: libs.names };
}

function typePaths(project: Project): Files {
    const paths: Files = { ...vendorTypes(project.packages), '@/*': './*' };
    for (const name of project.libraries) {
        paths[`@org/${name}`] = `./__lib/${name}/index`;
        paths[`@org/${name}/*`] = `./__lib/${name}/*`;
    }
    return paths;
}

async function typecheckTree(project: Project, styles: Styles, entries: Files, env: string) {
    const files = projectTypes(project, styles, env, checkSource(entries));
    const checked = Object.keys(files);
    const typed = await typecheckFiles(files, checked, {
        extra: { paths: typePaths(project), readRoots: vendorReadRoots(project.packages), project: true },
        modules: project.packages,
    });
    const diagnostics = typed.diagnostics.map((d) => onEntryFile(d, entries));
    if (!typed.ok && !diagnostics.length) {
        const codes: Record<string, string> = { timeout: 'BF3001', memory: 'BF3002', isolation: ISOLATION_CODE };
        const code = codes[typed.errorCode ?? ''] ?? 'BF3000';
        diagnostics.push({ ...problem('', typed.error || 'TypeScript could not check this project.', code), source: 'typescript' });
    }
    return { checked, diagnostics };
}

async function runBuild(project: Project, def: unknown, id: Identity, trial = false): Promise<Compiled> {
    const styles = await buildStyles(project);
    if (!('styles' in styles) || styles.diagnostics.length) return { diagnostics: styles.diagnostics };
    const entries = components(def, project.files);
    const { diagnostics, checked } = await typecheckTree(project, styles.styles, entries, id.env);
    // Vite can provide the administrator's reason for a denied package. Otherwise a failed
    // type check ends the build, without transforming or persisting any of the user's code.
    if (trial || (diagnostics.length && !diagnostics.some(d => d.code === 'BF1002'))) return { diagnostics };
    const classes = Object.fromEntries(Object.entries(styles.styles).map(([file, style]) => [file, style.classes]));
    const vendors = bundledVendors(project.packages);
    const out = await buildVite({ ...project, entries, components: isObject(def) ? def.codeComponents : {}, classes, vendors });
    diagnostics.push(...vendorSentences(out.diagnostics));
    if (!('chunks' in out) || diagnostics.length) return { diagnostics };
    const result = projectArtifacts({
        buildId: id.buildId, treeHash: id.treeHash, toolchain: id.toolchain,
        dependencies: projectToolchain(project.packages).dependencies, libraries: id.pins,
        revisions: projectToolchain(project.packages).revisions,
        project: project.files, styles: styles.styles, checked, out,
        external: project.packages.filter((name) => !Object.hasOwn(vendors, name)),
    });
    return result.error ? { diagnostics: [result.error] } : { diagnostics, ...result };
}

/** Before a model save, compare the pinned project using exactly the same type environment. */
export async function trialTypecheck(input: { appId: string; orgId?: string | null; def: unknown; dataModel: unknown; store?: CodeStore }): Promise<{ changed: boolean; ok: boolean; diagnostics: Diagnostic[] }> {
    const def = input.def;
    const unchanged = { changed: false, ok: true, diagnostics: [] };
    if (!isObject(def) || !isObject(def.code) || typeof def.code.tree !== 'string') return unchanged;
    await refreshVendorSettings(true);
    const id = identity(def.code.tree, def, input.dataModel);
    if (id.buildId === def.code.build) return unchanged;
    const store = input.store || defaultStore();
    if (await matchingPin({ ...input, store })) return unchanged;
    const texts = await store.treeTexts(input.appId, id.treeHash);
    const libs = await resolveLibraries({ orgId: input.orgId ?? null, pins: id.pins });
    const project = projectOf(texts, libs, id.packages);
    const out = 'diagnostics' in project ? project : await runBuild(project, def, id, true);
    return { changed: true, ok: !out.diagnostics.length, diagnostics: out.diagnostics.slice(0, DIAGNOSTICS_MAX).map(libraryNamed) };
}

async function storeResult(input: BuildInput, store: CodeStore, id: Identity, result: Compiled): Promise<BuildOutcome> {
    const { appId, orgId, userId } = input;
    const { buildId, treeHash, schema, pins, toolchain } = id;
    const imports = result.imports || {};
    const diagnostics = result.diagnostics.slice(0, DIAGNOSTICS_MAX).map(libraryNamed);
    const artifacts: Files = {};
    const sourcemaps: Files = {};
    if (!diagnostics.length && result.code && result.manifest) {
        artifacts.bundle = await store.putBlob(orgId, appId, result.code);
        artifacts.manifest = await store.putBlob(orgId, appId, result.manifest);
        if (result.map) sourcemaps.bundle = await store.putBlob(orgId, appId, result.map);
    }
    const status = artifacts.bundle ? 'ok' : 'failed';
    const accepted = await store.saveBuild(appId, { buildId, treeHash, status, diagnostics, artifacts, sourcemaps, imports, libraries: pins, toolchain, createdBy: userId });
    // A concurrent green result for this identity is immutable once published.
    // A later worker may supply a repair, but cannot assign it different bytes.
    if (!accepted && status === 'ok') {
        const winner = await store.getBuild(appId, buildId);
        if (winner && await intactProject(store, appId, winner)) {
            return { buildId, treeHash, schema, status, diagnostics, imports: winner.imports, bundle: winner.artifacts.bundle, cached: true };
        }
        return { buildId, treeHash, schema, status: 'failed', diagnostics: [problem('', 'The retained project could not be verified.', 'BF3003')], cached: false };
    }
    return { buildId, treeHash, schema, status, diagnostics, cached: false, imports, bundle: artifacts.bundle };
}

/** Build only this app's own source tree with this organisation's pinned releases. */
export async function buildAppCode(input: BuildInput): Promise<BuildOutcome> {
    await refreshVendorSettings(true);
    const store = input.store || defaultStore();
    const tree = input.tree ?? (await store.snapshotTree(input.appId)).treeHash;
    const id = identity(tree, input.def, input.dataModel);
    const { buildId, treeHash, schema } = id;
    const existing = await store.getBuild(input.appId, buildId);
    const libs = await resolveLibraries({ orgId: input.orgId, pins: id.pins, store: input.libraryStore });
    if (existing?.status === 'ok' && await intactProject(store, input.appId, existing)) {
        if (libs.problems.length) return { buildId, treeHash, schema, status: 'failed', diagnostics: libs.problems, cached: false };
        return { buildId, treeHash, schema, status: 'ok', diagnostics: [], cached: true, imports: existing.imports, bundle: existing.artifacts.bundle };
    }
    const project = projectOf(await store.treeTexts(input.appId, treeHash), libs, id.packages);
    const result = 'diagnostics' in project ? project : await runBuild(project, input.def, id);
    return storeResult(input, store, id, result);
}

/** The pin a definition gets for a build: the bundle only for a green one. */
export function pinOf(outcome: BuildOutcome): { tree: string; build: string; schema: string; bundle?: string } {
    const pin: { tree: string; build: string; schema: string; bundle?: string } = { tree: outcome.treeHash, build: outcome.buildId, schema: outcome.schema };
    if (outcome.status === 'ok' && outcome.bundle) pin.bundle = outcome.bundle;
    return pin;
}

/** Only a reviewed fixture can bypass the installation switch for an administrator's smoke test.
 * There is no app, proposed source, worker configuration or storage input on this path. */
export async function buildVendorProbe(name: string) {
    const vendor = VENDORS.find(item => item.name === name);
    if (!vendor?.probe || !installedRelease(vendor)) return null;
    const def = { codeComponents: { Check: { entry: 'Check.tsx' } } };
    const packages = [...CORE_MODULES, vendor.name];
    const tree = treeHashOf([{ path: 'Check.tsx', sha256: sha256Of(vendor.probe) }]);
    const id = identity(tree, def, {}, packages);
    const project = { files: { 'Check.tsx': vendor.probe }, packages, libraries: [] };
    const out = await runBuild(project, def, id);
    if (out.diagnostics.some(d => d.code === ISOLATION_CODE)) return { isolationFailed: true as const };
    if (!out.code || out.diagnostics.length) return null;
    return { code: out.code, toolchain: id.toolchain };
}
