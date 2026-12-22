/**
 * One rejected build per interactive proposal. Keep only the hashes of the
 * files actually submitted. A repair id selects this turn's attempt, never
 * a database build, an arbitrary blob, or the editor's working tree.
 */
import { randomBytes } from 'node:crypto';
import { sha256Of, treeHashOf } from '../../stores/studioAppCode/codeStore.mts';
import { isObject } from './codeComponents.mts';
import { pinnedTree, type BuildReport } from './codeTree.mts';
import { SourceEditFailure } from '../../utils/sourceEdits.mts';
import { editProjectText, RANGE_HINT } from './projectEdits.mts';
import { visualDraft, type VisualDraft } from './visualDraft.mts';
import { OutdatedProject, proposalFiles } from './visualDraftFiles.mts';
import type { ProjectEdit, RejectedFile } from './visualProject.mts';

type Obj = Record<string, unknown>;
type Wrap = {
    appId?: string | null; userId?: string; orgId?: string | null; def: Obj;
    version?: number | null; builderSessionId?: string | null; dataModelVersion?: number; buildRole?: string;
};
type Target = { path: string; component?: string; schema?: Obj };
type Attempt = {
    id: string; base: string; files: RejectedFile[]; target: Target; build: BuildReport; asked?: boolean;
};
const attempts = new WeakMap<VisualDraft, Attempt>();
const READ_LINES_MAX = 400;
const EMPTY = treeHashOf([]);
const UNAVAILABLE = new Set(['BF2000', 'BF2003', 'BF2004', 'BF3000', 'BF3001', 'BF3002', 'BF3003', 'BF3004']);

export const REPAIR_HINT = 'This proposal failed and is not active. Use app_code_read with repairId and the exact file path, '
    + 'then app_code_edit with the same repairId, path, version and edits. The other proposed files are included automatically. '
    + 'Use app_code_types with repairId to check proposed props. For schema or file set changes resubmit the whole corrected proposal. '
    + 'A normal read or rebuild only sees the previous version.';

export const expiredRepair = () => ({ error: 'This repair is no longer available. Read the current project and resubmit the complete corrected change.' });

/** Both the live attempt and the next-turn diagnostic belong to one owner,
 * conversation, app revision and data model. */
export function repairScope(wrap: Wrap) {
    if (wrap.buildRole === 'builder' || !wrap.appId || !wrap.userId || !wrap.builderSessionId || !Number.isSafeInteger(wrap.version)) return null;
    return sha256Of(JSON.stringify([wrap.orgId, wrap.appId, wrap.userId, wrap.builderSessionId, wrap.version, wrap.dataModelVersion ?? 0]));
}

function baseOf(wrap: Wrap) {
    const scope = repairScope(wrap);
    if (!scope) return null;
    const code = isObject(wrap.def.code) ? wrap.def.code : {};
    return sha256Of(JSON.stringify([scope, pinnedTree(wrap.def) ?? EMPTY, wrap.def.codeComponents, code.libraries]));
}

/** A forbidden helper name cannot be fixed in place. Tie that refusal
 * to the primary entry, which still needs a real accepted write. */
export function refusedEditPath(extra: Obj, out: { rejectedPath?: string; moveRequired?: boolean }) {
    if (!out.moveRequired) return out.rejectedPath;
    if (typeof extra.path === 'string') return extra.path;
    if (isObject(extra.schema) && typeof extra.schema.entry === 'string') return extra.schema.entry;
    return out.rejectedPath;
}

function repairTarget(extra: Obj, files: RejectedFile[]): Target | undefined {
    // Schema changes, promotions, imports and deletions have no primary file.
    const main = files.find(f => f.path === extra.path);
    if (!main) return;
    if (typeof extra.component === 'string' && isObject(extra.schema)) {
        return { path: main.path, component: extra.component, schema: extra.schema };
    }
    // A caller can include the unchanged entry alongside a broken helper.
    // In that case the error belongs to the helper, not the untouched entry.
    const changed = main.changed ? main : files.find(f => f.changed);
    if (changed) return { path: changed.path };
}

export function rememberRejection(wrap: Wrap, extra: Obj, build?: BuildReport, files?: RejectedFile[]) {
    const draft = visualDraft(wrap);
    if (!draft || !build || build.status !== 'failed') return;
    attempts.delete(draft);
    if (!files || !build.diagnostics.length || build.diagnostics.some(d => UNAVAILABLE.has(d.code))) return;
    const target = repairTarget(extra, files);
    const base = baseOf(wrap);
    if (!base || !target) return;
    const attempt = { id: randomBytes(6).toString('hex'), base, target, files, build };
    attempts.set(draft, attempt);
    return repairSummary(attempt);
}

export function repairSummary(attempt: Attempt) {
    const { id, target, files } = attempt;
    return { repairId: id, path: target.path, component: target.component, files: files.map(f => f.path) };
}

export function pendingRepair(wrap: Wrap) {
    const draft = visualDraft(wrap);
    const attempt = draft && !draft.stopped && attempts.get(draft);
    return attempt && attempt.base === baseOf(wrap) ? attempt : undefined;
}

export function settleRepair(wrap: Wrap) {
    const draft = visualDraft(wrap);
    const attempt = draft && attempts.get(draft);
    if (!draft || !attempt) return;
    // A rebuild or unchanged write is not a correction. Don't resurrect
    // a stale attempt if a later edit happens to restore the previous hash.
    if (attempt.base !== baseOf(wrap)) attempts.delete(draft);
}

export function repairReminder(wrap: Wrap) {
    const attempt = pendingRepair(wrap);
    return attempt ? { pendingRepair: { ...repairSummary(attempt), hint: REPAIR_HINT } } : {};
}

export function repairDefinition(wrap: Wrap, id: unknown) {
    const attempt = pendingRepair(wrap);
    if (!attempt || attempt.id !== id) return null;
    const { component, schema } = attempt.target;
    if (!component) return wrap.def;
    const all = isObject(wrap.def.codeComponents) ? wrap.def.codeComponents : {};
    if (!schema || Object.hasOwn(all, component)) return null;
    return { ...wrap.def, codeComponents: { ...all, [component]: schema } };
}

async function load(wrap: Wrap, file: RejectedFile) {
    const blob = await proposalFiles(wrap).getBlob(String(wrap.appId), file.sha256);
    if (!blob || sha256Of(blob) !== file.sha256) throw new OutdatedProject();
    return blob.toString('utf8');
}

async function repairFile(wrap: Wrap, id: unknown, path: string) {
    const attempt = pendingRepair(wrap);
    if (!attempt || attempt.id !== id) return null;
    const file = attempt.files.find(f => f.path === path);
    if (!file) return null;
    // Recheck the working tree just as an ordinary proposal read would.
    await proposalFiles(wrap).listFiles(String(wrap.appId));
    // Stored versions are nonnegative. A rejected read must never authorize
    // a line edit on the accepted text if the assistant drops repairId.
    // Bind this temporary integer to one immutable attempt and path. Only
    // repairedBatch uses the actual store versions for the final comparison.
    const fileVersion = -1 - Number.parseInt(sha256Of(attempt.id + path).slice(-12), 16);
    return { text: await load(wrap, file), fileVersion };
}

/** An ordinary read stays on the last accepted proposal, even after a red build. */
export async function sourceFile(wrap: Wrap, path: string, id: unknown) {
    if (id !== undefined) return await repairFile(wrap, id, path) ?? expiredRepair();
    const store = proposalFiles(wrap);
    const file = await store.readFile(String(wrap.appId), path);
    if (file) return file;
    const matches = (await store.listFiles(String(wrap.appId))).filter(f => f.path.toLowerCase() === path.toLowerCase());
    const suggestedPath = matches.length === 1 ? matches[0].path : undefined;
    const hint = suggestedPath ? 'Read the exact suggestedPath with app_code_read, then retry with that path and version.'
        : 'Check app_code_list for existing files. Use app_code_write only to create a new file.';
    return { error: `No file ${JSON.stringify(path)}.`, _fixHint: hint, suggestedPath, ...repairReminder(wrap) };
}

export async function readProjectFile(wrap: Wrap, a: Obj): Promise<Obj> {
    const path = typeof a.path === 'string' ? a.path : '';
    const file = await sourceFile(wrap, path, a.repairId);
    if ('error' in file) return file;
    const lines = file.text.split('\n');
    const from = Math.max(1, Number.isInteger(a.from) ? Number(a.from) : 1);
    const to = Math.min(lines.length, Number.isInteger(a.to) ? Number(a.to) : lines.length, from + READ_LINES_MAX - 1);
    const text = lines.slice(from - 1, to).map((l, i) => `${from + i}| ${l}`).join('\n');
    const scope = a.repairId === undefined ? repairReminder(wrap) : { repairId: a.repairId };
    return { path, ...scope, version: file.fileVersion, lines: lines.length, from, to, editHint: RANGE_HINT, text };
}

/** Validate the read against its own source before resolving line numbers.
 * The save path still compares the original nonnegative store versions. */
export async function prepareProjectEdit(wrap: Wrap, path: string, a: Obj) {
    const expected = typeof a.version === 'number' && Number.isSafeInteger(a.version) ? a.version : undefined;
    if (a.version !== undefined && expected === undefined) return { error: 'Supply the integer version returned by app_code_read.' };
    if (expected !== undefined && expected < 0 && a.repairId === undefined) {
        return { error: 'This version belongs to a rejected proposal. Nothing was changed.', _fixHint: REPAIR_HINT, ...repairReminder(wrap) };
    }
    const file = await sourceFile(wrap, path, a.repairId);
    if ('error' in file) return file;
    if (expected !== undefined && expected !== file.fileVersion) {
        return { error: `The file is at version ${file.fileVersion}, not ${expected}; nothing was changed.`,
            _fixHint: a.repairId === undefined ? 'Read it again with app_code_read.' : REPAIR_HINT };
    }
    try {
        return { text: editProjectText(file.text, a.edits, path, expected), fileVersion: file.fileVersion };
    } catch (e) {
        if (e instanceof SourceEditFailure) return { error: e.message, _fixHint: e.fixHint };
        throw e;
    }
}

/** Rebuild the complete rejected batch against the same base versions.
 * The ordinary proposal path still enforces all limits, CAS and checks. */
export async function repairedBatch(wrap: Wrap, id: unknown, path: string, text: string) {
    const attempt = pendingRepair(wrap);
    const def = repairDefinition(wrap, id);
    if (!attempt || !def || !attempt.files.some(f => f.path === path)) return null;
    const edits: ProjectEdit[] = [];
    for (const file of attempt.files) {
        edits.push({ path: file.path, version: file.version, text: file.path === path ? text : await load(wrap, file) });
    }
    return { def, edits, target: attempt.target };
}
