// What a builder's waiting change does to the part as it is stored (collab/WaitingChanges.tsx): one
// line per value that is new, gone or different, by a readable path ("Steps › Send offer › to").
// The owner reads the values themselves before they confirm, each in quotes as plain text, so a
// value the builder chose never reads as part of the sentence around it.

type Obj = Record<string, unknown>;

export type ChangeLine = {
    kind: 'added' | 'removed' | 'changed'; path: string; before?: string; after?: string;
    /** The path by its parts, and the values as they are stored (unquoted): for a sentence about the line (./changeWords.ts). */
    segs: string[]; was?: string; now?: string;
};

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Keys that only identify or place a part: no line of their own. */
const QUIET_KEYS: ReadonlySet<string> = new Set(['id']);

/** What an entry of a list is called in a path: its name, label or key, else its place (from 1). */
function entryName(v: unknown, i: number): string {
    if (isObj(v)) {
        for (const k of ['name', 'label', 'key', 'id']) if (typeof v[k] === 'string' && v[k]) return String(v[k]);
    }
    return String(i + 1);
}

/** Every plain value under `v`, by its path. */
function leaves(v: unknown, path: string[] = [], out: Map<string, string> = new Map()): Map<string, string> {
    if (Array.isArray(v)) {
        if (v.every((x) => !isObj(x) && !Array.isArray(x))) out.set(path.join(' › '), v.map((x) => String(x)).join(', '));
        else v.forEach((x, i) => leaves(x, [...path, entryName(x, i)], out));
    } else if (isObj(v)) {
        for (const [k, x] of Object.entries(v)) if (!QUIET_KEYS.has(k)) leaves(x, [...path, k], out);
    } else if (v !== undefined && v !== null) {
        out.set(path.join(' › ') || '·', String(v));
    }
    return out;
}

/** A value in quotes as plain text: quotes inside it become plain ones, line breaks spaces, long text is cut. */
export function quoted(value: string): string {
    const clean = value.replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
    return `“${clean.length > 120 ? `${clean.slice(0, 119)}…` : clean}”`;
}

/** The lines of what changes from `before` (the stored part, null when none) to `after` (the held content). */
export function changeLines(before: unknown, after: unknown): ChangeLine[] {
    const was = leaves(before);
    const now = leaves(after);
    const out: ChangeLine[] = [];
    for (const [path, value] of now) {
        const old = was.get(path);
        const segs = path.split(' › ');
        if (old === undefined) out.push({ kind: 'added', path, after: quoted(value), segs, now: value });
        else if (old !== value) out.push({ kind: 'changed', path, before: quoted(old), after: quoted(value), segs, was: old, now: value });
    }
    for (const [path, value] of was) if (!now.has(path)) out.push({ kind: 'removed', path, before: quoted(value), segs: path.split(' › '), was: value });
    return out;
}
