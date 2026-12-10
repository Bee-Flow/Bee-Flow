/**
 * App Studio data model, migration planning on Postgres: what a plan does to the
 * stored computed fields of a surviving table, where each is a plain column the
 * table's row trigger assigns (./storedComputedTrigger.mts). The SQLite twin,
 * for generated columns, is ./migrationComputed.mts; the statements are pushed
 * by ./migrationTriggerSteps.mts.
 *
 * A plain column is not pinned by the fields that read it, so nothing is dropped
 * to make room for a change:
 *
 *   columns   a stored computed field gets a column when it is new, when it was
 *             no stored computed field before, and when its key or result type
 *             changed (the old column is dropped: its values are derived). A
 *             changed expression keeps the column.
 *   drops     the columns of removed stored computed fields, the old column of a
 *             field that gets a new one, and the column of a field that is no
 *             longer stored computed, unless it is now a plain field with the
 *             same key and column type: that one keeps its column and its values.
 *   adds      every stored computed field whose value can differ after the plan:
 *             the ones with a new column or a changed rule, the ones whose names
 *             now stand for other fields, and every field that reads one of
 *             those or a converted column, directly or through others. Each gets
 *             a check of its expression; what is read comes first.
 *   regenerate  the function is made again whenever its text differs or a column
 *             the table had is gone, renamed or of another type: Postgres does
 *             not follow a rename into the function body, and a session keeps
 *             the plan it compiled for the old column types. A plan that only
 *             adds columns no stored computed field reads leaves it alone.
 *   backfill  one UPDATE recomputes every row when `adds` is not empty.
 *
 * Under retainRetired (a Solution stage) a field that leaves is retired by step
 * 1b, never dropped, and a field that comes back has its column returned by
 * step 4; it is recomputed like a new one.
 */

import { createRequire } from 'node:module';
import { dependentsOf, hasOwnColumn, isStoredComputedField, referencedFields, topoOrder } from './computedDeps.mts';
import type { DepField, DepTable } from './computedDeps.mts';
import type { ComputedAdd, ComputedDrop, RebuildInput, RebuildReason, TableRebuild } from './migrationComputed.mts';
import { hasStoredComputed, needsNewFunction } from './storedComputedTrigger.mts';

const nodeRequire = createRequire(import.meta.url);
const { isAlterPhysical, pgType } = nodeRequire('./ddl.js') as {
    isAlterPhysical: (f: unknown) => boolean;
    pgType: (f: unknown) => string;
};

export interface TriggerPlan {
    /** Make the function and the trigger again, or remove them when no stored computed field is left. */
    regenerate: boolean;
    /** Recompute every row once the function is in place. */
    backfill: boolean;
    hasStored: boolean;
    /** Ids of the fields in `adds` that get a column from this plan. */
    columns: Set<string>;
    /** Fields that were stored computed and are plain now, under another key or column type: their column is made anew. */
    plainAdds: DepField[];
    /** The stored computed fields whose column this plan expects to be there already. */
    kept: DepField[];
}

const exprOf = (f: DepField): string => (f.computed && typeof f.computed.expr === 'string' ? f.computed.expr : '');
const fieldsOf = (t: DepTable): DepField[] => (Array.isArray(t.fields) ? t.fields : []);
const readIds = (f: DepField, table: DepTable): string => referencedFields(exprOf(f), table).map((r) => r.id).sort().join(',');
const sameColumn = (of: DepField, nf: DepField): boolean => of.key === nf.key && pgType(of) === pgType(nf);

/** What the plan decides per field, filled by classify. */
interface Decisions {
    /** Old fields whose column step 4b drops. */
    drop: Set<string>;
    columns: Set<string>;
    plainAdds: DepField[];
    /** New-model stored computed fields that are recomputed on their own account, with why. */
    seeds: Map<string, RebuildReason>;
}

/** A field that is in both models. */
function classifySurviving(of: DepField, nf: DepField, ot: DepTable, nt: DepTable, d: Decisions): void {
    const was = isStoredComputedField(of);
    const now = isStoredComputedField(nf);
    if (!was && !now) return;
    if (!now) {
        // No longer assigned by the trigger. A plain field over the same column keeps it.
        if (isAlterPhysical(nf) && sameColumn(of, nf)) return;
        d.drop.add(of.id);
        if (isAlterPhysical(nf)) d.plainAdds.push(nf);
        return;
    }
    if (!was) {
        d.seeds.set(nf.id, 'materialised');
        if (hasOwnColumn(of)) d.drop.add(of.id);
        d.columns.add(nf.id);
        return;
    }
    if (!sameColumn(of, nf)) {
        d.seeds.set(nf.id, 'expression');
        d.drop.add(of.id);
        d.columns.add(nf.id);
        return;
    }
    if (exprOf(of) !== exprOf(nf)) d.seeds.set(nf.id, 'expression');
    // The same text, but the names now stand for other fields.
    else if (readIds(of, ot) !== readIds(nf, nt)) d.seeds.set(nf.id, 'dependency');
}

function classify({ nt, ot, retain, returning = new Set() }: RebuildInput, oldById: Map<string, DepField>, newById: Map<string, DepField>): Decisions {
    const d: Decisions = { drop: new Set(), columns: new Set(), plainAdds: [], seeds: new Map() };
    for (const nf of fieldsOf(nt)) {
        const of = oldById.get(nf.id);
        if (of) classifySurviving(of, nf, ot, nt, d);
        else if (isStoredComputedField(nf)) {
            d.seeds.set(nf.id, 'new');
            // A field that comes back from retirement has its column returned by step 4.
            if (!returning.has(nf.id)) d.columns.add(nf.id);
        }
    }
    if (!retain) {
        for (const of of fieldsOf(ot)) if (!newById.has(of.id) && isStoredComputedField(of)) d.drop.add(of.id);
    }
    return d;
}

/** The keys of the stored computed fields that read a field in the model the app has. */
function readersIn(ot: DepTable): (fieldId: string) => string[] {
    const stored = fieldsOf(ot).filter(isStoredComputedField);
    const reads = new Map(stored.map((f) => [f.id, referencedFields(exprOf(f), ot).map((r) => r.id)]));
    return (id) => stored.filter((f) => f.id !== id && (reads.get(f.id) || []).includes(id)).map((f) => f.key);
}

/** What a plan does to the stored computed fields of one surviving table on Postgres. */
export function tableRebuildTrigger(input: RebuildInput): TableRebuild {
    const { nt, ot, converting, retain } = input;
    const oldById = new Map(fieldsOf(ot).map((f) => [f.id, f]));
    const newById = new Map(fieldsOf(nt).map((f) => [f.id, f]));
    const d = classify(input, oldById, newById);

    const affected = new Set<string>(d.seeds.keys());
    for (const id of dependentsOf(nt, [...d.seeds.keys(), ...converting, ...d.plainAdds.map((f) => f.id)])) affected.add(id);

    const readersOf = readersIn(ot);
    const storedReads = (f: DepField): string[] => referencedFields(exprOf(f), nt)
        .filter((r) => r.id !== f.id && isStoredComputedField(r)).map((r) => r.key);

    const drops: ComputedDrop[] = topoOrder(ot, d.drop).reverse().map((id) => ({
        field: oldById.get(id) as DepField,
        reason: newById.has(id) ? (d.seeds.get(id) || 'expression') : 'removed',
        readers: readersOf(id),
    }));
    const adds: ComputedAdd[] = topoOrder(nt, affected).map((id) => {
        const field = newById.get(id) as DepField;
        const old = oldById.get(id) || null;
        return { field, old, reason: d.seeds.get(id) || 'dependency', reads: storedReads(field) };
    });

    const touched = new Set<string>([...d.drop, ...d.columns, ...converting, ...d.plainAdds.map((f) => f.id)]);
    if (!retain) {
        for (const f of fieldsOf(ot)) if (!newById.has(f.id) && (isAlterPhysical(f) || isStoredComputedField(f))) touched.add(f.id);
    }
    const hasStored = hasStoredComputed(nt);
    const trigger: TriggerPlan = {
        // With a backfill always: the trigger is off while the plan changes what the rows hold.
        regenerate: (hasStored || hasStoredComputed(ot)) && (adds.length > 0 || needsNewFunction(ot, nt, pgType)),
        backfill: hasStored && adds.length > 0,
        hasStored,
        columns: d.columns,
        plainAdds: d.plainAdds,
        kept: fieldsOf(nt).filter((f) => isStoredComputedField(f) && !d.columns.has(f.id)),
    };
    // Every new stored computed field waits for step 4b: its check runs after the conversions.
    const deferred = new Set([...d.columns].filter((id) => !oldById.has(id)));
    return { drops, adds, deferred, dropped: d.drop, touched, readersOf, trigger };
}
