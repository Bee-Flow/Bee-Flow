/**
 * What office_edit tells the model about an edit, kept short (the model context rules):
 *
 *   { applied: [{ i, op, refs?, summary }], after?: [lines of the changed objects],
 *     warnings: [{ ref?, kind, detail }], notChanged }
 *
 * Warnings of every format become one list: the engine's sentences as kind "note", the
 * PowerPoint findings (overlap, off-slide, overflow, contrast) as they are. `lastChange` is
 * the one line the files list of later turns shows for this version, and `changed` the refs
 * the client highlights.
 */
import type { EditDone } from '../core/documents/officeEdit.mts';

const LAST_CHANGE_CHARS = 200;

/** "s2/2…s8/2 (7)" for a long list, the refs themselves for a short one. */
function refsWord(refs: readonly string[]): string {
    if (refs.length <= 2) return refs.join(',');
    return `${refs[0]}…${refs[refs.length - 1]} (${refs.length})`;
}

/** One line for the files list: the operations with the refs they touched. */
export function lastChangeLine(applied: EditDone['applied']): string {
    const line = applied.map((a) => (a.refs?.length ? `${a.op} ${refsWord(a.refs)}` : a.op)).join('; ');
    return line.length > LAST_CHANGE_CHARS ? `${line.slice(0, LAST_CHANGE_CHARS - 1)}…` : line;
}

export function editAnswer(outcome: EditDone): { model: Record<string, unknown>; changed: string[]; lastChange: string } {
    const warnings = [
        ...outcome.issues.map((w) => ({ ref: w.ref, kind: w.kind, detail: w.detail })),
        ...outcome.warnings.map((detail) => ({ kind: 'note', detail })),
    ];
    const applied = outcome.applied.map((a) => ({ i: a.i, op: a.op, ...(a.refs?.length ? { refs: a.refs } : {}), summary: a.summary }));
    return {
        model: { applied, ...(outcome.after.length ? { after: outcome.after } : {}), warnings, notChanged: outcome.notChanged },
        changed: outcome.changed,
        lastChange: lastChangeLine(outcome.applied),
    };
}
