/**
 * The code tree of an app as the rest of App Studio uses it: write, edit and delete a file within
 * the budget, build and pin, restore the tree a definition pins, prune what nothing pins, and the
 * tree as an app part (appParts.mts) that travels with an export, a template and a Solution.
 *
 *   codeBytesBudget()                       STUDIO_APP_CODE_BYTES (0 = unlimited)
 *   codeFileProblem(path, text)             why a file cannot be in a tree, or null
 *   writeCodeFile(ctx, path, text, opts)    within the budget; a conflict says the version there now
 *   buildAndPin(ctx)                        builds the working tree, writes def.code, prunes
 *   restorePinnedTree(appId, def, userId)   the working tree back to what def.code pins
 *   pruneAppCode(appId, extra?)             drops builds and trees no stored definition pins
 *   captureCodePart / sanitizeCodePart / installCodePart   the part `code` of the register
 *
 * The store is stores/studioAppCode; a test passes its own through `ctx.store`.
 */

import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import type { CodeStore, FileOrigin, WriteOutcome } from '../../stores/studioAppCode/codeStore.mts';
import { ENTRY } from '../../shared/appCode/build.mjs';
import { buildAppCode, CHECK_FILE, ENV_FILE, pinOf, type BuildOutcome, type Diagnostic } from './buildWorker.mts';
import { isObject, isTreePath } from './codeComponents.mts';
import { LIBRARY_DIR, libraryPinsOf, resolveLibraries } from './orgLibraries.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;

/** The files a tree holds: what the build compiles (a stylesheet or data file would be imported, and the build has no loader for either). */
export const CODE_EXTENSIONS: readonly string[] = Object.freeze(['.ts', '.tsx']);
/**
 * The names the build writes next to the tree (the generated types, the schema check, the bundle's
 * entry, the compiler config): no segment of a tree path may be one, or the tree's file would
 * stand in for the generated one.
 */
export const RESERVED_NAMES: readonly string[] = Object.freeze([ENV_FILE, CHECK_FILE, ENTRY, 'tsconfig.json', LIBRARY_DIR]);
const DIAGNOSTICS_SHOWN = 20;

export interface CodeCtx {
    appId: string;
    orgId: string | null;
    userId: string | null;
    def: Obj;
    dataModel?: unknown;
    store?: CodeStore;
    libraryStore?: import('../../stores/studioAppCode/orgLibraries.mts').OrgLibraryStore;
}

export interface BuildReport {
    status: 'ok' | 'failed';
    buildId: string;
    cached: boolean;
    diagnostics: Array<Pick<Diagnostic, 'file' | 'line' | 'col' | 'code' | 'message'>>;
}

export function defaultCodeStore(): CodeStore {
    return (nodeRequire('../../stores/studioAppCode/index.mts') as { codeStore: () => CodeStore }).codeStore();
}

const storeOf = (ctx: { store?: CodeStore }): CodeStore => ctx.store || defaultCodeStore();

/** STUDIO_APP_CODE_BYTES: what the working tree of one app may hold, in bytes; 0 = unlimited. */
export function codeBytesBudget(): number {
    return envInt('STUDIO_APP_CODE_BYTES', 16 * 1024 * 1024, { min: 0 });
}

/** Which rule a refused code file broke: the screen says it in the person's language. */
export type CodeFileReason = 'path' | 'extension' | 'spaces' | 'reserved' | 'text' | 'budget';

/** Why `path` with `text` cannot be a file of a code tree (the rule and its sentence), or null. */
export function codeFileRefusal(path: unknown, text: unknown): { reason: CodeFileReason; error: string } | null {
    if (!isTreePath(path)) return { reason: 'path', error: 'A path is relative and "/"-separated, without "." or ".." segments, such as components/OrderTimeline/index.tsx.' };
    if (!CODE_EXTENSIONS.some((ext) => path.endsWith(ext))) return { reason: 'extension', error: `A code file ends in one of ${CODE_EXTENSIONS.join(', ')}.` };
    // An import names a file by its path: a space in it is a typing slip, not a name to keep.
    if ([...path].some((c) => c.trim() === '')) return { reason: 'spaces', error: 'A path has no spaces, such as components/OrderTimeline/index.tsx.' };
    const reserved = path.split('/').find((seg) => RESERVED_NAMES.includes(seg));
    if (reserved) return { reason: 'reserved', error: `${reserved} is a name the build writes itself; pick another name.` };
    if (typeof text !== 'string') return { reason: 'text', error: 'The text of a file is a string.' };
    return null;
}

/** Why `path` with `text` cannot be a file of a code tree, or null. */
export function codeFileProblem(path: unknown, text: unknown): string | null {
    return codeFileRefusal(path, text)?.error ?? null;
}

export type WriteResult = WriteOutcome | { ok: false; conflict: false; error: string; reason?: CodeFileReason };

/** Write one file within the budget. `expectedVersion`: undefined any, 0 create only, n replace version n only. */
export async function writeCodeFile(ctx: CodeCtx, path: string, text: string, opts: { expectedVersion?: number; origin: FileOrigin }): Promise<WriteResult> {
    const refused = codeFileRefusal(path, text);
    if (refused) return { ok: false, conflict: false, ...refused };
    const store = storeOf(ctx);
    const budget = codeBytesBudget();
    if (budget > 0) {
        const before = await store.readFile(ctx.appId, path);
        const total = (await store.totalBytes(ctx.appId)) - (before ? before.size : 0) + Buffer.byteLength(text, 'utf8');
        if (total > budget) return { ok: false, conflict: false, reason: 'budget', error: `The code of one app holds at most ${budget} bytes (STUDIO_APP_CODE_BYTES); this write would make it ${total}.` };
    }
    return store.writeFile({ orgId: ctx.orgId, appId: ctx.appId, path, text, expectedVersion: opts.expectedVersion, userId: ctx.userId, origin: opts.origin });
}

export function buildReport(out: BuildOutcome): BuildReport {
    return {
        status: out.status, buildId: out.buildId, cached: out.cached,
        diagnostics: out.diagnostics.slice(0, DIAGNOSTICS_SHOWN).map(({ file, line, col, code, message }) => ({ file, line, col, code, message })),
    };
}

/** Build the working tree against the definition, pin it in `ctx.def.code`, and prune the rest. */
export async function buildAndPin(ctx: CodeCtx): Promise<BuildReport> {
    const store = storeOf(ctx);
    const out = await buildAppCode({ appId: ctx.appId, orgId: ctx.orgId, def: ctx.def, dataModel: ctx.dataModel, userId: ctx.userId, store, libraryStore: ctx.libraryStore });
    const pin = pinOf(out);
    const before = isObject(ctx.def.code) ? ctx.def.code : {};
    // What a build does not decide stays: the reason code is off, and the library pins of the app.
    ctx.def.code = { ...(typeof before.off === 'string' ? { off: before.off } : {}), ...(isObject(before.libraries) ? { libraries: before.libraries } : {}), ...pin };
    await pruneAppCode(ctx.appId, { builds: [pin.build], trees: [pin.tree] }, store).catch(() => null);
    return buildReport(out);
}

/** Drop every build and tree that no stored definition pins (and that `extra` does not name). */
export async function pruneAppCode(appId: string, extra: { builds: string[]; trees: string[] } = { builds: [], trees: [] }, store: CodeStore = defaultCodeStore()) {
    const pinned = await store.pinnedRefs(appId);
    return store.prune(appId, { builds: [...pinned.builds, ...extra.builds], trees: [...pinned.trees, ...extra.trees] });
}

/** The tree a definition pins. */
export function pinnedTree(def: unknown): string | null {
    return isObject(def) && isObject(def.code) && typeof def.code.tree === 'string' ? def.code.tree : null;
}

/**
 * Make the working tree what `def.code` pins (a version restore). The pinned build stays in the
 * store (pruneAppCode keeps what a saved version pins), so the app draws again without a build.
 * False when the definition pins nothing or the tree is gone.
 */
export async function restorePinnedTree(appId: string, def: unknown, userId: string | null, store: CodeStore = defaultCodeStore()): Promise<boolean> {
    const tree = pinnedTree(def);
    return tree ? store.restoreTree(appId, tree, userId) : false;
}

// ── The part `code` of the register of app parts ───────────────────────────────────────────

export interface CodePartFile { path: string; text: string }

/** The tree the app's draft pins (else its working tree), as files. `def`: the draft when the caller holds it. */
export async function captureCodePart(appId: string, store: CodeStore = defaultCodeStore(), def?: unknown): Promise<CodePartFile[]> {
    const draft = def !== undefined ? def : (await (nodeRequire('../../stores/studioAppStore') as { getStudioApp: (id: string) => Promise<Obj | null> }).getStudioApp(appId))?.definition;
    const tree = pinnedTree(draft);
    let texts = tree ? await store.treeTexts(appId, tree) : null;
    if (!texts) {
        texts = {};
        for (const f of await store.listFiles(appId)) {
            const file = await store.readFile(appId, f.path);
            if (file) texts[f.path] = file.text;
        }
    }
    return Object.keys(texts).sort().map((path) => ({ path, text: (texts as Record<string, string>)[path] }));
}

/** A file is a claim: what is not a code file is dropped and said, and the budget holds. */
export function sanitizeCodePart(raw: unknown): { items: CodePartFile[]; warnings: string[] } {
    const items: CodePartFile[] = [];
    const warnings: string[] = [];
    const seen = new Set<string>();
    const budget = codeBytesBudget();
    let bytes = 0;
    for (const entry of Array.isArray(raw) ? raw : []) {
        const path = isObject(entry) ? entry.path : undefined;
        const text = isObject(entry) ? entry.text : undefined;
        const problem = codeFileProblem(path, text);
        if (problem || seen.has(path as string)) {
            warnings.push(`A code file was left out: ${problem || `"${String(path)}" came twice`}`);
            continue;
        }
        bytes += Buffer.byteLength(text as string, 'utf8');
        if (budget > 0 && bytes > budget) {
            warnings.push(`The code is larger than ${budget} bytes (STUDIO_APP_CODE_BYTES): "${path}" and what follows were left out.`);
            break;
        }
        seen.add(path as string);
        items.push({ path: path as string, text: text as string });
    }
    return { items, warnings };
}

interface AppRow { id: string; userId: string; organizationId?: string | null; definition?: Obj; definitionVersion?: number }

/** Remove the files the incoming tree does not have, then write the incoming ones. */
async function replaceWorkingTree(store: CodeStore, app: AppRow, items: CodePartFile[], userId: string): Promise<void> {
    const incoming = new Set(items.map((i) => i.path));
    for (const f of await store.listFiles(app.id)) if (!incoming.has(f.path)) await store.deleteFile(app.id, f.path);
    for (const item of items) {
        await store.writeFile({ orgId: app.organizationId ?? null, appId: app.id, path: item.path, text: item.text, userId, origin: 'import' });
    }
}

type AppStoreLike = {
    getStudioApp: (id: string) => Promise<AppRow | null>;
    saveDefinition: (id: string, ownerId: string, def: Obj, opts: { expectedVersion: number }) => Promise<{ ok?: boolean }>;
};
type DataStoreLike = { getDataModel: (appId: string, ownerId: string) => Promise<{ model?: unknown } | null> };

/** Whether a build may run now: null, or the sentence of why not (code components off, the build budget spent). */
export type BuildGate = (orgId: string | null, userId: string) => Promise<string | null>;

/** The real gate: code components on for the organisation, then the person's build budget (buildBudget.mts). */
async function realBuildGate(orgId: string | null, userId: string): Promise<string | null> {
    const { codeComponentsRefusal } = nodeRequire('../codePolicy.mts') as typeof import('../codePolicy.mts');
    const off = await codeComponentsRefusal(orgId);
    if (off) return off;
    const { buildRefusal } = nodeRequire('./buildBudget.mts') as typeof import('./buildBudget.mts');
    return buildRefusal(userId);
}

/**
 * The files into the app, then a build against its stored definition and data model, when the
 * organisation has code components on and the person's build budget has room (`gate`): otherwise
 * the files are kept and the build waits for the next one, which the warning says. A build id
 * that differs from the carried pin (another toolchain, another data model) is pinned in the
 * stored definition; a red build is said, never fatal.
 */
type InstallDeps = { store?: CodeStore; apps?: AppStoreLike; data?: DataStoreLike; gate?: BuildGate; libraryStore?: import('../../stores/studioAppCode/orgLibraries.mts').OrgLibraryStore };

/** The stores and the build gate an install uses: the real ones unless a test hands its own. */
function installDeps(deps: InstallDeps): Required<Omit<InstallDeps, 'libraryStore'>> {
    return {
        store: deps.store || defaultCodeStore(),
        apps: deps.apps || (nodeRequire('../../stores/studioAppStore') as AppStoreLike),
        data: deps.data || (nodeRequire('../../stores/studioAppDataStore') as DataStoreLike),
        gate: deps.gate || realBuildGate,
    };
}

export async function installCodePart(appId: string, items: CodePartFile[], userId: string, given: InstallDeps = {}): Promise<{ added: number; warnings: string[] }> {
    const { store, apps, data, gate } = installDeps(given);
    const app = await apps.getStudioApp(appId);
    if (!app) return { added: 0, warnings: ['The code could not be installed: the app is gone.'] };
    await replaceWorkingTree(store, app, items, userId);
    const held = await gate(app.organizationId ?? null, userId);
    if (held) return { added: items.length, warnings: [`The code was installed but not built: ${held}`] };
    const def: Obj = { ...(app.definition || {}) };
    // Pins on libraries that arrived with an import or a template name releases of the SENDER's organisation:
    // only this organisation's own libraries are ever read, and a pin it does not have is said, with no build.
    const missing = await missingLibraries(app.organizationId ?? null, def, given.libraryStore);
    if (missing.length) return { added: items.length, warnings: [`The code was installed but not built: it uses the libraries ${missing.join(', ')}, and this organisation has no such release. Add the library here or remove it from the code, then build.`] };
    const dataModel = await modelOf(data, appId, app.userId);
    const report = await buildAndPin({ appId, orgId: app.organizationId ?? null, userId, def, dataModel, store });
    const warnings: string[] = [];
    if (report.status !== 'ok') warnings.push(`The code was installed but does not build (${report.diagnostics.length} problem(s)); open the code of the app to see them.`);
    if (!samePin(app.definition?.code, def.code)) {
        const saved = await apps.saveDefinition(appId, app.userId, def, { expectedVersion: Number(app.definitionVersion) || 1 }).catch(() => null);
        if (!saved?.ok) warnings.push('The code was built again but its build could not be pinned in the app; save the app once to pin it.');
    }
    return { added: items.length, warnings };
}

/** The names of the pinned libraries this organisation has no such release of. */
async function missingLibraries(orgId: string | null, def: Obj, libraryStore?: InstallDeps['libraryStore']): Promise<string[]> {
    const pins = libraryPinsOf(def);
    if (!Object.keys(pins).length) return [];
    const { problems } = await resolveLibraries({ orgId, pins, store: libraryStore });
    return problems.length ? Object.keys(pins).sort() : [];
}

async function modelOf(data: DataStoreLike, appId: string, ownerId: string): Promise<unknown> {
    const meta = await data.getDataModel(appId, ownerId).catch(() => null);
    return meta?.model ?? null;
}

function samePin(a: unknown, b: unknown): boolean {
    return isObject(a) && isObject(b) && a.build === b.build && a.tree === b.tree;
}
