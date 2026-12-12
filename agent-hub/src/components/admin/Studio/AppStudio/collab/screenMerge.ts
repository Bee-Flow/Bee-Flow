// Two people changed the same screen. A screen is a tree of nodes with ids (its sections and their
// components); the three-way merge here works node by node. A node's own fields take the side that
// changed them; where it sits (its parent and the list it is in) takes the side that moved it; the
// order in a list keeps both sides' insertions. What both sides changed differently is a real
// collision and the merge gives up, so the person chooses: one field of one node changed two ways,
// one node moved to two places, a list reordered two ways, a node removed on one side and changed
// (or given a new child) on the other. A merge that would hold an id twice, or a node that no longer
// hangs from the screen, gives up too. What each side changed is also said by name, for the
// conflict dialog.

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasId = (v: unknown): v is Obj & { id: string } => isObj(v) && typeof v.id === 'string' && v.id !== '';

/** The screen itself, as a node of its own tree. */
const ROOT = '';

/** One node without its children: its own fields, and per child list the ids in order. */
interface FlatNode { own: Obj; lists: Record<string, string[]>; node: Obj }

/** A list of nodes with ids (children, sections): what makes a node a branch of the tree. An empty list is one too. */
const isNodeList = (v: unknown): v is Array<Obj & { id: string }> => Array.isArray(v) && v.every(hasId);

/** Every node of the screen by id, the screen itself under ROOT; null when two nodes share an id. */
function flattenScreen(screen: unknown): Map<string, FlatNode> | null {
    const out = new Map<string, FlatNode>();
    let clash = false;
    const walk = (id: string, node: Obj): void => {
        if (out.has(id)) { clash = true; return; }
        const own: Obj = {};
        const lists: Record<string, string[]> = {};
        for (const [k, v] of Object.entries(node)) {
            if (isNodeList(v)) {
                lists[k] = v.map((c) => c.id);
                for (const c of v) walk(c.id, c);
            } else own[k] = v;
        }
        out.set(id, { own, lists, node });
    };
    if (!isObj(screen)) return null;
    walk(ROOT, screen);
    return clash ? null : out;
}

/** The same content in any key order. */
const text = (v: unknown): string => JSON.stringify(v ?? null, (_k, x: unknown) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
const sameFlat = (a: FlatNode | undefined, b: FlatNode | undefined): boolean => text(a ? [a.own, a.lists] : null) === text(b ? [b.own, b.lists] : null);

/** The ids of the nodes `side` added, removed or changed against `base`. */
function changedIds(base: Map<string, FlatNode>, side: Map<string, FlatNode>): Set<string> {
    const out = new Set<string>();
    for (const id of new Set([...base.keys(), ...side.keys()])) if (!sameFlat(base.get(id), side.get(id))) out.add(id);
    return out;
}

/** Where a node sits: its parent's id and the list it is in, as one text ('' for the screen itself). */
function slotsOf(flat: Map<string, FlatNode>): Map<string, string> {
    const out = new Map<string, string>([[ROOT, '']]);
    for (const [parent, n] of flat) for (const [k, ids] of Object.entries(n.lists)) for (const c of ids) out.set(c, `${parent}\u0000${k}`);
    return out;
}

/** The merge gave up: both sides changed one thing two ways. */
class Collision extends Error {}

/** The three-way pick of one value: the side that changed it, or both when they agree. */
function pick<T>(theirs: T | undefined, base: T | undefined, mine: T | undefined, same: (a: T | undefined, b: T | undefined) => boolean): T | undefined {
    if (same(theirs, base)) return mine;
    if (same(mine, base) || same(theirs, mine)) return theirs;
    throw new Collision();
}

const sameText = (a: unknown, b: unknown): boolean => text(a) === text(b);

/** One side of the merge: its nodes and where each sits. */
interface Side { flat: Map<string, FlatNode>; slots: Map<string, string> }
type Merged = { own: Obj; slot: string };

const sideOf = (flat: Map<string, FlatNode>): Side => ({ flat, slots: slotsOf(flat) });
const nodeIn = (side: Side, id: string): Merged => ({ own: side.flat.get(id)?.own ?? {}, slot: side.slots.get(id) ?? '' });
const sameNode = (x: Merged, y: Merged): boolean => x.slot === y.slot && sameText(x.own, y.own);

/** A node removed on one side: gone, unless the other side changed it (a field, or where it sits). */
function removedNode(id: string, kept: Side | null, b: Side): null {
    if (kept && !sameNode(nodeIn(kept, id), nodeIn(b, id))) throw new Collision();
    return null;
}

/** A node added on one side, or the same node added on both. */
function addedNode(id: string, t: Side, m: Side): Merged {
    const [inT, inM] = [t.flat.has(id), m.flat.has(id)];
    if (inT && inM && !sameNode(nodeIn(t, id), nodeIn(m, id))) throw new Collision();
    return nodeIn(inT ? t : m, id);
}

/** One node after the merge: its own fields and its slot, or null when it is gone. */
function mergeNode(id: string, t: Side, b: Side, m: Side): Merged | null {
    const [inT, inB, inM] = [t.flat.has(id), b.flat.has(id), m.flat.has(id)];
    if (!inB) return addedNode(id, t, m);
    if (!inT || !inM) return removedNode(id, inT ? t : inM ? m : null, b);
    const [nt, nb, nm] = [nodeIn(t, id), nodeIn(b, id), nodeIn(m, id)];
    const own = pick(nt.own, nb.own, nm.own, sameText) ?? {};
    const slot = pick(nt.slot, nb.slot, nm.slot, (x, y) => x === y) ?? '';
    return { own, slot };
}

/** `ids` in the order of `order`, keeping only those in `keep`. */
const inOrder = (order: string[] | undefined, keep: Set<string>): string[] => (order ?? []).filter((id) => keep.has(id));

/** `primary` with the ids only `secondary` has, each after the one it follows there. */
function withInsertions(primary: string[], secondary: string[]): string[] {
    const out = [...primary];
    secondary.forEach((id, i) => {
        if (out.includes(id)) return;
        let at = 0;
        for (let j = i - 1; j >= 0; j--) {
            const k = out.indexOf(secondary[j]);
            if (k >= 0) { at = k + 1; break; }
        }
        out.splice(at, 0, id);
    });
    return out;
}

/** The order of one list after the merge: both sides' insertions; a reorder on one side only. */
function mergeOrder(members: Set<string>, t: string[] | undefined, b: string[] | undefined, m: string[] | undefined): string[] {
    const [tl, bl, ml] = [inOrder(t, members), inOrder(b, members), inOrder(m, members)];
    const shared = (x: string[], y: string[]) => x.filter((id) => y.includes(id));
    // Which side kept the order of what was there before: the other side's order leads.
    if (sameText(shared(tl, bl), shared(bl, tl))) return withInsertions(ml, tl);
    if (sameText(shared(ml, bl), shared(bl, ml)) || sameText(shared(tl, ml), shared(ml, tl))) return withInsertions(tl, ml);
    throw new Collision();
}

/**
 * The screen with both sides' changes, or undefined when both changed the same thing two ways and
 * the person has to choose.
 */
export function mergeScreen(theirs: unknown, base: unknown, mine: unknown): unknown | undefined {
    const [t, b, m] = [flattenScreen(theirs), flattenScreen(base), flattenScreen(mine)];
    if (!t || !b || !m) return undefined;
    try {
        return mergeTrees(t, b, m);
    } catch (err) {
        if (err instanceof Collision) return undefined;
        throw err;
    }
}

/** Who sits in which list (by slot); a node whose parent is gone would be lost. */
function membersOf(nodes: Map<string, Merged>): Map<string, Set<string>> {
    const members = new Map<string, Set<string>>();
    for (const [id, n] of nodes) {
        if (id === ROOT) continue;
        if (!nodes.has(n.slot.split('\u0000')[0])) throw new Collision();
        const set = members.get(n.slot) ?? new Set<string>();
        set.add(id);
        members.set(n.slot, set);
    }
    return members;
}

function mergeTrees(tf: Map<string, FlatNode>, bf: Map<string, FlatNode>, mf: Map<string, FlatNode>): unknown | undefined {
    const [t, b, m] = [sideOf(tf), sideOf(bf), sideOf(mf)];
    const nodes = new Map<string, Merged>();
    for (const id of new Set([...tf.keys(), ...bf.keys(), ...mf.keys()])) {
        const n = mergeNode(id, t, b, m);
        if (n) nodes.set(id, n);
    }
    if (!nodes.has(ROOT)) return undefined;
    const members = membersOf(nodes);
    const seen = new Set<string>();
    const listIn = (f: Map<string, FlatNode>, id: string, k: string): string[] | undefined => f.get(id)?.lists[k];
    const listsOf = (id: string, k: string) => [listIn(tf, id, k), listIn(bf, id, k), listIn(mf, id, k)] as const;
    const build = (id: string): Obj => {
        if (seen.has(id)) throw new Collision();
        seen.add(id);
        const out: Obj = { ...(nodes.get(id)?.own ?? {}) };
        const keys = new Set([tf, bf, mf].flatMap((f) => Object.keys(f.get(id)?.lists ?? {})));
        for (const k of keys) {
            const in_ = members.get(`${id}\u0000${k}`) ?? new Set<string>();
            // An emptied list a side turned into a field of its own (no ids any more): the field stays.
            if (!in_.size && Object.hasOwn(out, k)) continue;
            const [lt, lb, lm] = listsOf(id, k);
            out[k] = mergeOrder(in_, lt, lb, lm).map(build);
        }
        return out;
    };
    const merged = build(ROOT);
    // Every node hangs from the screen once: nothing lost to a loop, no id twice.
    if (seen.size !== nodes.size || !flattenScreen(merged)) return undefined;
    return merged;
}

/** What one side did to a screen, by the names a person reads. */
export interface ScreenChanges { added: string[]; removed: string[]; changed: string[] }

/** The name a person reads for a node: its label or title, else its kind of component. */
export function nodeName(node: Obj | undefined, id: string): string {
    const props = isObj(node?.props) ? node.props : {};
    for (const v of [props.label, props.title, props.text, node?.name, node?.label, node?.title]) {
        if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 60);
    }
    return typeof node?.type === 'string' && node.type ? kindWords(node.type) : (id === 'screen' ? id : '');
}

/** A component type as words: `DataTable` reads "Data table". */
function kindWords(type: string): string {
    const words = type.replace(/[_-]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim().toLowerCase();
    return words ? words[0].toUpperCase() + words.slice(1) : type;
}

/** The components `side` added, removed and changed against `base`; null when it is not a screen. */
export function screenChanges(base: unknown, side: unknown): ScreenChanges | null {
    const [b, s] = [flattenScreen(base), flattenScreen(side)];
    if (!b || !s) return null;
    const out: ScreenChanges = { added: [], removed: [], changed: [] };
    for (const id of changedIds(b, s)) {
        if (id === ROOT) {
            // The screen's own fields count; a new or removed child shows under its own name.
            if (text(b.get(id)?.own) !== text(s.get(id)?.own)) out.changed.push(nodeName(s.get(id)?.node, 'screen'));
            continue;
        }
        const before = b.get(id);
        const after = s.get(id);
        if (!before) out.added.push(nodeName(after?.node, id));
        else if (!after) out.removed.push(nodeName(before.node, id));
        // A node whose only change is which children it holds is said through those children.
        else if (text(before.own) !== text(after.own) || !sameIds(before, after, b, s)) out.changed.push(nodeName(after.node, id));
    }
    return out;
}

/** The node holds the same children, apart from ones added or removed (said on their own): a move is a change. */
function sameIds(before: FlatNode, after: FlatNode, b: Map<string, FlatNode>, s: Map<string, FlatNode>): boolean {
    for (const k of new Set([...Object.keys(before.lists), ...Object.keys(after.lists)])) {
        const kept = (ids: string[] | undefined) => (ids ?? []).filter((c) => b.has(c) && s.has(c));
        if (text(kept(before.lists[k])) !== text(kept(after.lists[k]))) return false;
    }
    return true;
}
