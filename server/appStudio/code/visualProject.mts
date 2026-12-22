/** Studio edits and assistant edits share one candidate project and one commit point.
 * A failed candidate is never used as the editable working tree or the preview. */
import { knownSource, visualSources, type Sources } from '../../shared/appDefinition/visualSources.mts';
import { inputsMatch, validSource } from '../../shared/appDefinition/visualInputs.mts';
import { readVisualBundle, visualParts } from '../../shared/appDefinition/visualBundle.mts';
import { appliedDesign, designProblems, type VisualPart } from '../../shared/appDefinition/visualDesign.mts';
import { treeHashOf, type CodeFile, type CodeStore, type FileOrigin, type TreeEntry } from '../../stores/studioAppCode/codeStore.mts';
import { buildAppCode, pinOf } from './buildWorker.mts';
import { buildReport, codeBytesBudget, defaultCodeStore, pinnedTree, pruneAppCode, type BuildReport, type CodeCtx } from './codeTree.mts';
import { codeFileRefusal } from './projectFiles.mts';
import { canonCodeComponents, codeComponentNodes, isComponentName, isObject } from './codeComponents.mts';
import { moduleProblem } from './projectStructure.mts';
import { stampVisualSource } from './visualSource.mts';

type Obj = Record<string, unknown>;
export type ProjectEdit = { path: string; text: string | null; version?: number };
export type RejectedFile = TreeEntry & { version: number; changed: boolean };
type Proposal = { ok: true; build: BuildReport; files: CodeFile[]; writtenFiles: string[]; pin: Obj }
    | { ok: false; error: string; build?: BuildReport; structure?: boolean; rejected?: RejectedFile[]; rejectedPath?: string; moveRequired?: boolean };
const objectOf = (v: unknown): Obj => isObject(v) ? v : {};
const STALE = 'The project changed while you were editing. Read the current version and reapply the change. Nothing was replaced.';

export function visualDeclarations(def: Obj): [string, Obj][] {
    return Object.entries(objectOf(def.codeComponents))
        .filter((pair): pair is [string, Obj] => isObject(pair[1]) && pair[1].visual === true);
}

function instanceDesigns(def: Obj) {
    const designs = new Map<string, unknown[]>();
    for (const { props: { component, design } } of codeComponentNodes(def)) {
        if (!design || typeof component !== 'string') continue;
        const list = designs.get(component) || [];
        list.push(design);
        designs.set(component, list);
    }
    return designs;
}

function invalidEdits(parts: VisualPart[], decl: Obj, local: unknown, sources: Sources) {
    const design = appliedDesign(decl.design, local);
    const bad = designProblems(parts, design);
    for (const [id, patch] of Object.entries(design)) {
        if (patch.event && !Object.hasOwn(objectOf(decl.events), patch.event)) bad.push(id);
        if (patch.target && !Object.hasOwn(objectOf(decl.targets), patch.target)) bad.push(id);
        if (patch.target && patch.event) bad.push(id);
        if (!inputsMatch(decl, patch, sources)) {
            const names = Object.values(patch.inputs || {}).map(x => 'field' in x && x.field).filter(Boolean);
            bad.push(names.length ? id + ' (' + names.join(', ') + ')' : id);
        }
        for (const binding of [patch.field, patch.when]) {
            if (!binding) continue;
            if (!validSource(binding) || !knownSource(sources, binding)) bad.push(id + ' (' + binding + ')');
        }
    }
    return bad;
}

/** Never silently discard a visual edit when an assistant changes the markup. */
export async function designRefusal(def: Obj, appId: string, store: CodeStore, bundle?: string, dataModel?: unknown): Promise<string | null> {
    return (await designProblem(def, appId, store, bundle, dataModel))?.error ?? null;
}

type DesignProblem = { error: string; entry?: string };

async function designProblem(def: Obj, appId: string, store: CodeStore, bundle?: string, dataModel?: unknown): Promise<DesignProblem | null> {
    const declarations = visualDeclarations(def);
    if (!declarations.length) return null;
    const blob = bundle && await store.getBlob(appId, bundle);
    if (!blob) return { error: 'The editable design is missing. Build this app again.' };
    const { catalog } = readVisualBundle(blob.toString('utf8'));
    const placements = instanceDesigns(def);
    for (const [name, decl] of declarations) {
        const parts = visualParts(catalog, name);
        const entry = typeof decl.entry === 'string' ? decl.entry : undefined;
        if (!visualParts(catalog, name, false).length) return { entry, error: `${name} needs at least one editable JSX element. Use native JSX for the visible content.` };
        const sources = visualSources(decl, dataModel);
        for (const instance of [undefined, ...(placements.get(name) || [])]) {
            const bad = invalidEdits(parts, decl, instance, sources);
            if (bad.length) return { entry, error: `${name} would lose edits to ${bad.slice(0, 5).join(', ').slice(0, 380)}. Keep the existing data-bf-part ids, bindings and actions.` };
        }
    }
    return null;
}

function editProblem(edit: ProjectEdit, file: CodeFile | undefined) {
    const { path, text, version } = edit;
    if (version !== undefined && version !== (file?.fileVersion ?? 0)) return { error: STALE };
    if (text === null) return file ? null : { error: `No file ${path}.` };
    const refusal = codeFileRefusal(path, text);
    if (!refusal) return null;
    const moveRequired = ['path', 'extension', 'spaces', 'reserved'].includes(refusal.reason);
    return { error: refusal.error, moveRequired };
}

function pendingEdits(files: CodeFile[], edits: ProjectEdit[]) {
    const seen = new Set<string>();
    const current = new Map(files.map(f => [f.path, f]));
    const out: ProjectEdit[] = [];
    let total = files.reduce((sum, f) => sum + f.size, 0);
    for (const edit of edits) {
        const { path, text } = edit;
        const file = current.get(path);
        if (seen.has(path)) return { error: `Only change ${path} once per proposal.`, rejectedPath: path };
        const problem = editProblem(edit, file);
        if (problem) return { ...problem, rejectedPath: path };
        seen.add(path);
        total -= file?.size ?? 0;
        const source = text === null ? null : stampVisualSource(path, text);
        if (source !== null) total += Buffer.byteLength(source, 'utf8');
        out.push({ path, text: source });
    }
    const limit = codeBytesBudget();
    if (!limit || total <= limit) return out;
    const growth = out.find(e => e.text && Buffer.byteLength(e.text, 'utf8') > (current.get(e.path)?.size ?? 0));
    return { error: `The project would exceed its ${limit} byte budget.`, rejectedPath: growth?.path };
}

async function structureProblem(ctx: CodeCtx, store: CodeStore, files: CodeFile[], changes: ProjectEdit[]) {
    const current = new Map(files.map(f => [f.path, f.sha256]));
    for (const { path, text } of changes) {
        if (text === null) continue;
        const hash = current.get(path);
        const before = hash ? async () => (await store.getBlob(ctx.appId, hash))?.toString('utf8') : undefined;
        const error = await moduleProblem(path, text, before);
        if (error) return { error, rejectedPath: path, moveRequired: !hash && !path.includes('/') };
    }
    return null;
}

async function stage(ctx: CodeCtx, store: CodeStore, files: CodeFile[], edits: ProjectEdit[]) {
    const entries = new Map(files.map(f => [f.path, f.sha256]));
    for (const { path, text } of edits) {
        if (text === null) entries.delete(path);
        else entries.set(path, await store.putBlob(ctx.orgId, ctx.appId, text));
    }
    return store.snapshotVariant(ctx.appId, Array.from(entries, ([path, sha256]) => ({ path, sha256 })));
}

/** Create the first editable surface using the same build and storage as a custom interaction. */
export async function createVisualComponent(ctx: CodeCtx, name: string, label: string) {
    const current = objectOf(ctx.def.codeComponents);
    if (!isComponentName(name) || Object.hasOwn(current, name) || !label.trim()) {
        return { ok: false as const, error: 'Choose a unique component name.' };
    }
    const raw = { label, visual: true, events: { activate: { label: 'Activate' } } };
    const made = canonCodeComponents({ [name]: raw }, () => {});
    const declaration = made && objectOf(made[name]);
    if (!declaration) return { ok: false as const, error: 'This component could not be created.' };
    const starter = [
        `export default function ${name}() {`,
        '    return <section data-bf-part="container" style={{display:"flex",flexDirection:"column",gap:12,padding:16}}>',
        `        <h2 data-bf-part="heading" style={{margin:0}}>{${JSON.stringify(label)}}</h2>`,
        '    </section>;',
        '}',
    ].join('\n');
    const def = { ...ctx.def, codeComponents: { ...current, [name]: declaration } };
    const path = String(declaration.entry);
    const out = await proposeProject({ ...ctx, def }, [{ path, text: starter, version: 0 }], 'person');
    return out.ok ? { ...out, name, declaration, path } : out;
}

/** Keep only the submitted, versioned files, using their hashes after
 * Studio has stamped the JSX. Never put deletions into a repair batch. */
function rejectedFiles(edits: ProjectEdit[], entries: TreeEntry[], current: Map<string, CodeFile>) {
    const hashes = new Map(entries.map(f => [f.path, f.sha256]));
    const files: RejectedFile[] = [];
    for (const { path, text, version } of edits) {
        const sha256 = hashes.get(path);
        if (!sha256 || text === null || version === undefined) return;
        files.push({ path, sha256, version, changed: current.get(path)?.sha256 !== sha256 });
    }
    return files;
}

/** A batch can include an unchanged entry alongside the actual edit.
 * Associate the refusal with a changed file, preferring a diagnostic. */
function refusedPath(files: RejectedFile[] | undefined, build: BuildReport, entry?: string) {
    const changed = files?.filter(f => f.changed) ?? [];
    if (entry && changed.some(f => f.path === entry)) return entry;
    return (changed.find(f => build.diagnostics.some(d => d.file === f.path)) ?? changed[0])?.path;
}

/** The caller adopts the returned pin in its single normal editor change. */
export async function proposeProject(ctx: CodeCtx, edits: ProjectEdit[], origin: FileOrigin): Promise<Proposal> {
    const store = ctx.store ?? defaultCodeStore();
    const before = await store.listFiles(ctx.appId);
    const base = treeHashOf(before);
    const previous = pinnedTree(ctx.def);
    if (previous && base !== previous) return { ok: false, error: STALE };
    const changes = pendingEdits(before, edits);
    if (!Array.isArray(changes)) return { ok: false, ...changes };
    if (origin === 'ai') {
        const problem = await structureProblem(ctx, store, before, changes);
        if (problem) return { ok: false, ...problem, structure: true };
    }
    const { treeHash, entries } = await stage(ctx, store, before, changes);
    const out = await buildAppCode({ ...ctx, store, tree: treeHash });
    const build = buildReport(out);
    await pruneAppCode(ctx.appId, { builds: [out.buildId], trees: [treeHash], history: true }, store).catch(() => null);
    const current = new Map(before.map(f => [f.path, f]));
    const problem: DesignProblem | null = out.status === 'ok'
        ? await designProblem(ctx.def, ctx.appId, store, out.bundle, ctx.dataModel)
        : { error: 'The proposed change did not build. The current version is unchanged.' };
    if (problem) {
        const rejected = origin === 'ai' ? rejectedFiles(edits, entries, current) : undefined;
        return { ok: false, build, error: problem.error, rejected, rejectedPath: refusedPath(rejected, build, problem.entry) };
    }
    if (treeHashOf(await store.listFiles(ctx.appId)) !== base) return { ok: false, error: STALE };
    // Report the versions the editor will see after its normal CAS save. No mutable
    // file is written until the definition and the proposed sources can land together.
    const sizes = new Map(changes.map(f => [f.path, Buffer.byteLength(f.text ?? '')]));
    const writtenFiles: string[] = [];
    const files = entries.map(({ path, sha256 }) => {
        const old = current.get(path);
        if (old?.sha256 === sha256) return old;
        writtenFiles.push(path);
        return { path, sha256, fileVersion: (old?.fileVersion ?? 0) + 1, size: sizes.get(path) ?? 0,
            updatedAt: null, updatedBy: ctx.userId, origin };
    });
    const pin = { ...objectOf(ctx.def.code), ...pinOf(out) };
    return { ok: true, files, writtenFiles, build, pin };
}
