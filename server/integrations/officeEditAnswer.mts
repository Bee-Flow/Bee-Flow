/**
 * What office_edit tells the model about an edit, kept short (the model context rules):
 *
 *   { applied: [{ i, op, refs?, moreRefs?, summary }], after?: [lines of the changed objects],
 *     warnings: [{ ref?, kind, detail }], notChanged }
 *
 * The same for Word, Excel and PowerPoint: `i` counts the call's operations from 1, `refs` are the
 * refs of the one grammar ("p:<id>", "Data!B2:D9", "s2/7"), at most MODEL_REFS of them per
 * operation with `moreRefs` counting the rest (an operation over a whole document would otherwise
 * list every paragraph).
 *
 * Warnings of every format become one list: the engine's sentences as kind "note", the
 * PowerPoint findings (overlap, off-slide, overflow, contrast) as they are. `lastChange` is
 * the one line the files list of later turns shows for this version (with what was not
 * changed), and `changed` the refs the client highlights.
 *
 * A Word paragraph without its own stable id is named by its place and the file's hash
 * ("p3@1a2b3c4d"), so after an edit those ids of the version before name nothing:
 * `withNewParagraphIds` gives the new version's ids when no paragraph was added or removed,
 * else none.
 */
import type { EditDone } from '../core/documents/officeEdit.mts';

const LAST_CHANGE_CHARS = 200;
/** Refs listed per applied operation in what the model reads. */
export const MODEL_REFS = 12;

/** "s2/2…s8/2 (7)" for a long list, the refs themselves for a short one. */
function refsWord(refs: readonly string[]): string {
    if (refs.length <= 2) return refs.join(',');
    return `${refs[0]}…${refs[refs.length - 1]} (${refs.length})`;
}

/** One line for the files list: the operations with the refs they touched. */
export function lastChangeLine(applied: EditDone['applied'], notChanged = 0): string {
    const ops = applied.map((a) => (a.refs?.length ? `${a.op} ${refsWord(a.refs)}` : a.op)).join('; ');
    const line = notChanged ? `${ops}; ${notChanged} not changed` : ops;
    return line.length > LAST_CHANGE_CHARS ? `${line.slice(0, LAST_CHANGE_CHARS - 1)}…` : line;
}

function refsOf(refs: readonly string[]): { refs?: string[]; moreRefs?: number } {
    if (!refs.length) return {};
    return refs.length > MODEL_REFS ? { refs: refs.slice(0, MODEL_REFS), moreRefs: refs.length - MODEL_REFS } : { refs: [...refs] };
}

export function editAnswer(outcome: EditDone): { model: Record<string, unknown>; changed: string[]; lastChange: string } {
    const warnings = [
        ...outcome.issues.map((w) => ({ ref: w.ref, kind: w.kind, detail: w.detail })),
        ...outcome.warnings.map((detail) => ({ kind: 'note', detail })),
    ];
    const incomplete = new Set(outcome.notChanged.map((item) => item.i));
    const applied = outcome.applied.filter((a) => !incomplete.has(a.i)).map((a) => ({ i: a.i, op: a.op, ...refsOf(a.refs ?? []), summary: a.summary }));
    return {
        model: { applied, ...(incomplete.size ? { editIncomplete: true } : {}), ...(outcome.after.length ? { after: outcome.after } : {}), warnings, notChanged: outcome.notChanged },
        changed: outcome.changed,
        lastChange: lastChangeLine(applied, outcome.notChanged.length),
    };
}

/** Warning kinds that mean the new version looks broken: text covered or unreadable, off the slide, cut off. */
const PROBLEM_KINDS: ReadonlySet<string> = new Set(['overlap', 'off-slide', 'overflow', 'contrast', 'cut']);

/**
 * The line that makes a broken version the model's to settle in this turn, or null when the warnings name no
 * problem: how many, on which refs, and the two ways out.
 */
export function problemsLine(warnings: unknown, version: number): string | null {
    const list = (Array.isArray(warnings) ? warnings : []) as Array<{ kind?: unknown; ref?: unknown }>;
    const found = list.filter((w) => typeof w?.kind === 'string' && PROBLEM_KINDS.has(w.kind));
    if (!found.length) return null;
    const refs = [...new Set(found.map((w) => (typeof w.ref === 'string' ? w.ref : '')).filter(Boolean))];
    const where = refs.length ? ` (${refs.slice(0, 6).join(', ')}${refs.length > 6 ? ` and ${refs.length - 6} more` : ''})` : '';
    return `Version ${version} has ${found.length} layout problem${found.length === 1 ? '' : 's'}${where}, see warnings. Fix them in this turn, or call undo_file_change to put the previous version back; start your answer with what you fixed or that the previous version is back.`;
}

/** Word operations that add or remove paragraphs: every place-numbered id after them moves. */
const SHIFTING_OPS: ReadonlySet<string> = new Set(['insert_paragraph_after', 'delete_paragraph', 'insert_table', 'add_table_row', 'insert_picture']);

/** `text` with every "<id>@<old>" given the new hash, or (when ids moved) without the stale suffix. */
function retargetText(text: string, stale: string, fresh: string | null): string {
    return text.split(stale).join(fresh ?? '');
}

function retarget(value: unknown, stale: string, fresh: string | null): unknown {
    if (typeof value === 'string') return retargetText(value, stale, fresh);
    if (Array.isArray(value)) {
        const list = fresh === null ? value.filter((v) => !(typeof v === 'string' && v.includes(stale))) : value;
        return list.map((v) => retarget(v, stale, fresh));
    }
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, retarget(v, stale, fresh)]));
    return value;
}

/**
 * The model's answer about a Word edit with paragraph ids of the new version: "@<old hash>" becomes
 * "@<new hash>" when no operation added or removed a paragraph; otherwise those ids are left out.
 */
export function withNewParagraphIds<T>(answer: T, ops: ReadonlyArray<{ op: string }>, oldHash: string, newHash: string): T {
    const stale = `@${oldHash.slice(0, 8)}`;
    const fresh = ops.some((o) => SHIFTING_OPS.has(o.op)) ? null : `@${newHash.slice(0, 8)}`;
    return retarget(answer, stale, fresh) as T;
}
