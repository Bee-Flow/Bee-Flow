/** A refused source change does not become active just because the previous
 * project still builds. Give the assistant a bounded chance to repair it. */
import { frameAppData } from '../../../appStudio/builderPrompt/appDataFrame.mts';
import { componentDecl, isObject } from '../../../appStudio/code/codeComponents.mts';
import { projectPath } from '../../../appStudio/code/projectFiles.mts';
import { pendingRepair, REPAIR_HINT, repairScope, repairSummary } from '../../../appStudio/code/projectRepair.mts';
import { visualDraft, type VisualDraft } from '../../../appStudio/code/visualDraft.mts';
import type { TurnDraft } from './turnClosing.js';

type Obj = Record<string, unknown>;

const targetKey = ({ component, path }: Obj) => component ? 'create:' + component : 'source:' + path;

function settleWrittenFiles(draft: VisualDraft, def: Obj, paths: string[]) {
    for (const path of paths) draft.errors.delete('source:' + path);
    for (const error of draft.errors.keys()) {
        if (!error.startsWith('existing:')) continue;
        const entry = componentDecl(def, error.slice('existing:'.length))?.entry;
        if (typeof entry === 'string' && paths.includes(entry)) draft.errors.delete(error);
    }
}

/** Resolve file errors from the compiler's accepted tree diff, including
 * files replayed by a repair. An unchanged write advances no version. */
export function settleCodeChange(draft: VisualDraft, key: string, result: Obj, def: Obj) {
    if (!key.startsWith('source:') && !key.startsWith('schema:')) draft.errors.delete(key);
    if (!isObject(result.build) || result.build.status !== 'ok') return;
    if (Array.isArray(result.writtenFiles)) settleWrittenFiles(draft, def, result.writtenFiles);
    if (typeof result.component !== 'string') return;
    if (result.schemaChanged) draft.errors.delete('schema:' + result.component);
    if (isObject(result.schema)) {
        // The same new declaration may be retried with source or files.
        draft.errors.delete('create:' + result.component);
        if (result.schemaChanged) draft.errors.delete('existing:' + result.component);
    }
}

function componentKey(wrap: TurnDraft, args: Obj, result: Obj) {
    const { name, editPart } = args;
    if (typeof name !== 'string') return null;
    if (isObject(editPart)) return JSON.stringify(['part', name, editPart.nodeId, editPart.id]);
    // The create shortcut rejects an existing component. Either editing its
    // entry or resubmitting its schema without source can correct that call.
    if (result.reason === 'already_declared') return 'existing:' + name;
    if (args.remove === true) return 'remove:' + name;
    if (result.error && !componentDecl(wrap.def, name)) return 'create:' + name;
    // A no-op declaration cannot settle a broken replacement submitted in
    // files. Only an accepted write to the affected path can supersede it.
    if (typeof result.rejectedPath === 'string') return 'source:' + result.rejectedPath;
    return 'schema:' + name;
}

/** A patch to a helper in a failed creation still belongs to the original
 * component. Only the server's matched target can change this identity. */
export function sourceKey(wrap: TurnDraft, name: string, args: Obj, result: Obj) {
    if (!isObject(args)) return null;
    if (name === 'app_code_component') return componentKey(wrap, args, result);
    if (name !== 'app_code_edit' && name !== 'app_code_write') return null;
    if (result.error) {
        const attempt = pendingRepair(wrap);
        if (attempt && attempt.id === result.repairId) return targetKey(attempt.target);
        if (attempt && attempt.id === args.repairId && attempt.files.some(f => f.path === args.path)) return targetKey(attempt.target);
    }
    if (isObject(result.repairTarget)) return targetKey(result.repairTarget);
    return 'source:' + (result.rejectedPath ?? result.suggestedPath ?? args.path ?? '');
}

function unresolved(wrap: TurnDraft) {
    const attempt = pendingRepair(wrap);
    return attempt && visualDraft(wrap)?.errors.has(targetKey(attempt.target)) ? attempt : null;
}

export function buildRepairNote(wrap: TurnDraft) {
    const draft = visualDraft(wrap);
    if (!draft || (draft.buildRepairs ?? 0) >= 2) return null;
    const attempt = unresolved(wrap);
    if (!attempt || attempt.asked) return null;
    attempt.asked = true;
    draft.buildRepairs = (draft.buildRepairs ?? 0) + 1;
    const detail = repairSummary(attempt);
    const diagnostics = attempt.build.diagnostics.slice(0, 3).map(d => ({ ...d, message: d.message.slice(0, 480) }));
    return '[STUDIO BUILD] The requested change still fails compilation. Repair it before finishing. '
        + REPAIR_HINT + ' Check build.status, then complete placement and verification. Nothing has been saved.\n'
        + frameAppData('app_code_build', JSON.stringify({ ...detail, files: detail.files.slice(0, 8), diagnostics }));
}

/** Leave only a location and error code for one follow-up. Compiler messages
 * can quote arbitrary source text. Repair ids and blobs never cross turns. */
export type BuildFailure = { scope: string; path: string; file: string; code: string; line: number; col: number };

function location(data: unknown, scope: string | null): BuildFailure | undefined {
    if (!scope || !isObject(data) || !projectPath(data.path) || !projectPath(data.file)) return;
    const { path, file, code, line, col } = data;
    if (typeof code !== 'string' || !/^(?:TS|BF)\d{3,5}$/.test(code) || !Number.isSafeInteger(line) || !Number.isSafeInteger(col)) return;
    return { scope, path, file, code, line: Number(line), col: Number(col) };
}

export function buildFailure(wrap: TurnDraft) {
    const attempt = unresolved(wrap);
    if (!attempt) return;
    return location({ ...attempt.build.diagnostics[0], path: attempt.target.path }, repairScope(wrap));
}

export function previousBuildNote(data: unknown, wrap: TurnDraft) {
    const previous = location(data, repairScope(wrap));
    if (!previous || !isObject(data) || data.scope !== previous.scope) return null;
    const { path, file, code, line, col } = previous;
    return 'The previous proposed build failed and was discarded. Only if the user requests a retry, inspect the current project '
        + 'and resubmit the corrected change together. The rejected files are no longer available.\n'
        + frameAppData('app_code_build', JSON.stringify({ path, file, code, line, col }));
}
