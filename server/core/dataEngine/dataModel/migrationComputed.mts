/**
 * App Studio data model, migration planning: WHICH stored computed fields of a
 * surviving table a plan drops and adds, and in what order (the statements are
 * pushed by ./migrationRebuild.js, step 4b). This is the SQLite reading, where a
 * stored computed field is a generated column; on Postgres it is a plain column
 * a trigger assigns and ./migrationComputedTrigger.mts decides.
 *
 * A stored computed field is a generated column. Neither database changes,
 * converts or drops a column while a generated column still reads it, and a
 * generated column keeps the rule it was created with. So for every table:
 *
 *   seeds     every stored computed field whose expression, key, result type or
 *             stored-ness changes, or that reads other fields than before under
 *             the same text (a renamed field whose old key another field took);
 *             every removed field; every column converted in this plan.
 *   drops     the seeds that are generated columns today, plus every stored
 *             computed field that reads a seed directly or through other stored
 *             computed fields: the readers first, then what they read.
 *   adds      the dropped fields that stay, plus every stored field whose rule
 *             is new or that reads a field that is added again: what is read
 *             first, then its readers.
 *
 * A new stored computed field is added in step 4 with the other new columns,
 * unless it reads a column that 4b converts, a field 4b adds, or another new
 * stored computed field: then it waits for 4b and takes its place in the order.
 *
 * Under retainRetired (a Solution stage) no field is dropped for leaving the
 * release, so a removed field is no seed there and a leaving field is never
 * dropped as a reader.
 */

import { createRequire } from 'node:module';
import { computedGraph, dependentsOf, isStoredComputedField, referencedFields, topoOrder } from './computedDeps.mts';
import type { DepField, DepTable } from './computedDeps.mts';

const nodeRequire = createRequire(import.meta.url);
const { isAlterPhysical } = nodeRequire('./ddl.js') as { isAlterPhysical: (f: unknown) => boolean };

export type RebuildReason = 'expression' | 'materialised' | 'dependency' | 'new' | 'removed';

export interface ComputedDrop {
    /** The field as the database has it. */
    field: DepField;
    reason: RebuildReason;
    /** The keys of the stored computed fields that read it today. */
    readers: string[];
}

export interface ComputedAdd {
    /** The field as the new model has it. */
    field: DepField;
    /** The field as it was, or null for a new one. */
    old: DepField | null;
    reason: RebuildReason;
    /** The keys of the stored computed fields its expression reads. */
    reads: string[];
}

export interface TableRebuild {
    /** In the order they are dropped. */
    drops: ComputedDrop[];
    /** In the order they are added. */
    adds: ComputedAdd[];
    /** New stored computed fields that wait for step 4b (they are in `adds`). */
    deferred: Set<string>;
    /** Stored computed fields this plan drops in 4b (step 6 skips them). */
    dropped: Set<string>;
    /** Every field whose column this plan drops, converts or rebuilds: its indexes go first and come back after. */
    touched: Set<string>;
    /** The keys of the stored computed fields that read a field in the model the app has. */
    readersOf: (fieldId: string) => string[];
    /** Postgres only (./migrationComputedTrigger.mts): what happens to the table's function and trigger. */
    trigger?: import('./migrationComputedTrigger.mts').TriggerPlan;
}

const exprOf = (f: DepField): string => (f.computed && typeof f.computed.expr === 'string' ? f.computed.expr : '');
const resultType = (f: DepField): string => (f.computed && typeof f.computed.type === 'string' && f.computed.type ? f.computed.type : 'text');
const fieldsOf = (t: DepTable): DepField[] => (Array.isArray(t.fields) ? t.fields : []);
const readIds = (f: DepField, table: DepTable): string => referencedFields(exprOf(f), table).map((r) => r.id).sort().join(',');

/** Why a surviving field's generated column is rebuilt on its own account, or null. */
function ownReason(of: DepField, nf: DepField, ot: DepTable, nt: DepTable): RebuildReason | null {
    const wasStored = isStoredComputedField(of);
    const nowStored = isStoredComputedField(nf);
    if (!wasStored && !nowStored) return null;
    if (!wasStored) return 'materialised';
    if (!nowStored) return 'expression';
    if (exprOf(of) !== exprOf(nf) || resultType(of) !== resultType(nf) || of.key !== nf.key) return 'expression';
    // The same text, but the names now stand for other fields.
    return readIds(of, ot) === readIds(nf, nt) ? null : 'dependency';
}

export interface RebuildInput {
    nt: DepTable;
    ot: DepTable;
    /** Ids of the fields whose column this plan converts in place. */
    converting: Set<string>;
    /** retainRetired: a field that leaves is retired, never dropped. */
    retain: boolean;
    /** Ids of new fields that come back from retirement (their column is put back by step 4). */
    returning?: Set<string>;
}

/** The two models of one table, by field id. */
interface Sides {
    nt: DepTable;
    ot: DepTable;
    oldById: Map<string, DepField>;
    newById: Map<string, DepField>;
    retain: boolean;
}

/** The surviving fields rebuilt on their own account, with why. */
function ownReasons(s: Sides): Map<string, RebuildReason> {
    const reasons = new Map<string, RebuildReason>();
    for (const nf of fieldsOf(s.nt)) {
        const of = s.oldById.get(nf.id);
        const reason = of ? ownReason(of, nf, s.ot, s.nt) : null;
        if (reason) reasons.set(nf.id, reason);
    }
    return reasons;
}

/**
 * The fields to drop and to add, from the seeds. Drops and adds pull each other
 * in: a field that is added again must be dropped first, and what reads a
 * dropped field is dropped with it.
 */
function dropsAndAdds(s: Sides, seeds: Set<string>, reasons: Map<string, RebuildReason>): { drop: Set<string>; add: Set<string> } {
    const drop = new Set<string>();
    const add = new Set<string>();
    const stays = (id: string): boolean => s.newById.has(id);
    const mayDrop = (id: string): boolean => stays(id) || !s.retain;
    const wasStored = (id: string): boolean => isStoredComputedField(s.oldById.get(id));
    const nowStored = (id: string): boolean => isStoredComputedField(s.newById.get(id));
    for (const id of seeds) {
        if (wasStored(id) && mayDrop(id)) drop.add(id);
        if (stays(id) && s.oldById.has(id) && nowStored(id) && reasons.has(id)) add.add(id);
    }
    const addAll = (into: Set<string>, ids: Iterable<string>, when: (id: string) => boolean): void => {
        for (const id of ids) if (when(id)) into.add(id);
    };
    let grew = true;
    while (grew) {
        const before = drop.size + add.size;
        addAll(drop, dependentsOf(s.ot, [...seeds, ...drop]), mayDrop);
        addAll(add, [...drop], (id) => stays(id) && nowStored(id));
        addAll(add, dependentsOf(s.nt, [...seeds, ...drop, ...add]), (id) => s.oldById.has(id));
        addAll(drop, [...add], wasStored);
        grew = drop.size + add.size > before;
    }
    return { drop, add };
}

/** The new stored computed fields that cannot be added before 4b ran. */
function deferredFields(s: Sides, waitsFor: (id: string) => boolean, returning: Set<string>): Set<string> {
    const fresh = fieldsOf(s.nt).filter((f) => !s.oldById.has(f.id) && isStoredComputedField(f) && !returning.has(f.id));
    const freshIds = new Set(fresh.map((f) => f.id));
    const graph = computedGraph(s.nt);
    const deferred = new Set<string>();
    for (const f of fresh) {
        const reads = (graph.get(f.id) || []).filter((id) => id !== f.id);
        if (reads.some((id) => waitsFor(id) || freshIds.has(id))) deferred.add(f.id);
    }
    return deferred;
}

/** The keys of the stored computed fields that read a field in the model the app has. */
function readersIn(ot: DepTable): (fieldId: string) => string[] {
    const graph = computedGraph(ot);
    return (id) => fieldsOf(ot).filter((f) => f.id !== id && (graph.get(f.id) || []).includes(id)).map((f) => f.key);
}

/** The stored computed drops and adds of one surviving table. */
export function tableRebuild({ nt, ot, converting, retain, returning = new Set() }: RebuildInput): TableRebuild {
    const s: Sides = {
        nt, ot, retain,
        oldById: new Map(fieldsOf(ot).map((f) => [f.id, f])),
        newById: new Map(fieldsOf(nt).map((f) => [f.id, f])),
    };
    const reasons = ownReasons(s);
    const removed = retain ? [] : fieldsOf(ot).filter((f) => !s.newById.has(f.id));
    const seeds = new Set<string>([...reasons.keys(), ...removed.map((f) => f.id), ...converting]);
    const { drop, add } = dropsAndAdds(s, seeds, reasons);
    const deferred = deferredFields(s, (id) => converting.has(id) || add.has(id), returning);

    const readersOf = readersIn(ot);
    const storedReads = (f: DepField): string[] => referencedFields(exprOf(f), nt)
        .filter((r) => r.id !== f.id && isStoredComputedField(r)).map((r) => r.key);
    const reasonOf = (id: string): RebuildReason => reasons.get(id) || 'dependency';

    const drops: ComputedDrop[] = topoOrder(ot, drop).reverse().map((id) => ({
        field: s.oldById.get(id) as DepField,
        reason: s.newById.has(id) ? reasonOf(id) : 'removed',
        readers: readersOf(id),
    }));
    const adds: ComputedAdd[] = topoOrder(nt, [...add, ...deferred]).map((id) => {
        const field = s.newById.get(id) as DepField;
        const old = s.oldById.get(id) || null;
        return { field, old, reason: old ? reasonOf(id) : 'new', reads: storedReads(field) };
    });

    const touched = new Set<string>([...drop, ...add, ...converting]);
    for (const f of removed) if (isAlterPhysical(f) || isStoredComputedField(f)) touched.add(f.id);
    return { drops, adds, deferred, dropped: drop, touched, readersOf };
}
