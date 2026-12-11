/**
 * A builder's change of a part that already waits for the owner: the new save is folded into the
 * waiting one, so ONE waiting change per part holds everything the builder did to it, and the owner
 * confirms all of it at once (stores/studioApp/pendingChanges.mts, usecases/studioApps/saveParts.mts
 * and saveModelParts.mts).
 *
 * Both the waiting content and the new save start from the same stored part (the base; an empty one
 * for a part that is not stored yet): the waiting
 * change is not applied, so the builder's next save is made on the part as it is stored. The fold is
 * a three-way merge of the two against that base: a key or a list entry only one side changed takes
 * that side; what both changed takes the new save (the builder's latest word). Lists of objects with
 * an `id` (or a `key`), such as a table's fields or a screen's sections, merge entry by entry: an
 * entry one side removed is gone, an entry one side added is there, an entry both kept merges on its
 * own keys. A list of plain values keeps what either side added and drops what either removed. A
 * plain value both changed takes the new save.
 *
 * When the two cannot be one change without losing something (a removal on either side, a list both
 * changed that cannot keep both sides) there is no fold: the caller keeps both changes, next to each
 * other, in the owner's list.
 *
 * Pure: no database, no I/O.
 */

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const stable = (v: unknown): string => JSON.stringify(v ?? null, (_k, x: unknown) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
const same = (a: unknown, b: unknown): boolean => stable(a) === stable(b);

/** The identity of a list entry: its id, else its key; null for an entry without either. */
function identity(v: unknown): string | null {
    if (!isObj(v)) return null;
    if (typeof v.id === 'string' && v.id) return `id:${v.id}`;
    if (typeof v.key === 'string' && v.key) return `key:${v.key}`;
    return null;
}

/** A list whose every entry has an identity, each once: merged entry by entry. */
function keyedList(v: unknown): Map<string, unknown> | null {
    if (!Array.isArray(v)) return null;
    const out = new Map<string, unknown>();
    for (const x of v) {
        const id = identity(x);
        if (id === null || out.has(id)) return null;
        out.set(id, x);
    }
    return out;
}

/** Marks a value whose two changes cannot both be kept: the fold is given up, both changes stay as they are. */
const CLASH = Symbol('clash');
type Merged = unknown;

function mergeLists(base: unknown[], ours: unknown[], theirs: unknown[]): Merged {
    const [b, o, t] = [keyedList(base), keyedList(ours), keyedList(theirs)];
    if (!b || !o || !t) return mergePlainLists(base, ours, theirs);
    const out: unknown[] = [];
    // The new save's order, then what only the waiting change added (where it had them: at the end).
    for (const [id, entry] of t) {
        if (!o.has(id) && b.has(id)) continue; // the waiting change removed it
        const v = o.has(id) ? mergeValue(b.get(id), o.get(id), entry) : entry;
        if (v === CLASH) return CLASH;
        out.push(v);
    }
    for (const [id, entry] of o) {
        if (t.has(id) || b.has(id)) continue; // kept above, or removed by the new save
        out.push(entry);
    }
    return out;
}

/**
 * A list of plain values (text, numbers) both sides changed: what either removed goes, what either
 * added stays (the new save's order, then what only the waiting change added). A list with a value
 * twice, or of objects without an id, cannot be merged that way: CLASH.
 */
function mergePlainLists(base: unknown[], ours: unknown[], theirs: unknown[]): Merged {
    const plain = (l: unknown[]) => l.every((x) => x === null || typeof x !== 'object') && new Set(l).size === l.length;
    if (!plain(base) || !plain(ours) || !plain(theirs)) return CLASH;
    const removed = new Set(base.filter((x) => !ours.includes(x) || !theirs.includes(x)));
    return [...theirs.filter((x) => !removed.has(x)), ...ours.filter((x) => !base.includes(x) && !theirs.includes(x))];
}

function mergeObjects(base: Obj, ours: Obj, theirs: Obj): Merged {
    const out: Obj = {};
    for (const k of new Set([...Object.keys(ours), ...Object.keys(theirs), ...Object.keys(base)])) {
        const v = mergeValue(base[k], ours[k], theirs[k]);
        if (v === CLASH) return CLASH;
        if (v !== undefined) out[k] = v;
    }
    return out;
}

/**
 * One value merged: the side that changed it; both sides merged where they are objects or lists;
 * a plain value both changed takes the new save (the builder's latest word on it). A list both
 * changed that cannot keep both sides is a CLASH.
 */
function mergeValue(base: unknown, ours: unknown, theirs: unknown): Merged {
    if (same(theirs, base)) return ours;
    if (same(ours, base) || same(ours, theirs)) return theirs;
    if (isObj(base) && isObj(ours) && isObj(theirs)) return mergeObjects(base, ours, theirs);
    if (Array.isArray(ours) && Array.isArray(theirs)) return mergeLists(Array.isArray(base) ? base : [], ours, theirs);
    return theirs;
}

/**
 * The part as the builder now wants it: the change that waits (`waiting`) with the new save
 * (`incoming`) on top, both against the stored part (`base`, null for a part that is not stored).
 * `undefined` when the two cannot be one change without losing something of either: a removal on
 * either side (a removal that waits is never undone by an edit, an edit never swallowed by a
 * removal), or a list both changed that cannot keep both sides. The caller then keeps the two
 * changes next to each other.
 */
export function foldHeldChange(base: unknown, waiting: unknown, incoming: unknown): unknown {
    if (incoming === null || incoming === undefined || waiting === null || waiting === undefined) return undefined;
    // A part that is not stored yet (a new action or table): both sides added it, key by key.
    const from = base === null || base === undefined ? (isObj(waiting) && isObj(incoming) ? {} : null) : base;
    const out = mergeValue(from, waiting, incoming);
    return out === CLASH ? undefined : out;
}
