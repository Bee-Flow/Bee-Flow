/**
 * App Studio data model — which tables a migration plan drops, and when.
 *
 * A table that leaves the model is dropped at the end of the plan, so nothing refers to it
 * mid-plan. One case cannot wait: another table takes its key in the same plan. A table that is
 * deleted and made again under the same name has a new id, and a rename can land on a key that
 * was just freed. The CREATE (IF NOT EXISTS) or the RENAME would find the name taken, and the
 * drop at the end would then remove the only table of that name: the model names a table the
 * database no longer has. Such a table is dropped FIRST, and with it every leaving table that
 * points at it, because a table goes before the table it references.
 *
 * Both lists are child-first: with foreign keys on, dropping a table whose rows another table
 * still references fails. Tables that point at each other in a circle keep the model's order.
 */

type Field = { type?: string; relation?: { table?: unknown; many?: unknown } | null };
export type DropTable = { id: string; key: string; fields?: Field[] };

export type DropContext = {
    oldTables: Map<string, DropTable>;
    newTables: Map<string, DropTable>;
    /** Ids of the new model's tables that have a table of their own in the database. */
    physical: Set<string>;
    inScope: (id: string) => boolean;
    /** Whether a table of the old model has a table of its own in the database. */
    isPhysical: (table: DropTable) => boolean;
};

export type TableDrops = { first: DropTable[]; last: DropTable[] };

/** Ids of the other leaving tables this one points at through a relation column. */
function parentsOf(table: DropTable, leaving: Map<string, DropTable>, idByKey: Map<string, string>): string[] {
    const out: string[] = [];
    for (const f of table.fields || []) {
        const ref = f?.type === 'relation' && f.relation && f.relation.many !== true ? f.relation.table : null;
        if (typeof ref !== 'string') continue;
        const id = leaving.has(ref) ? ref : idByKey.get(ref);
        if (id && id !== table.id) out.push(id);
    }
    return out;
}

/** The tables with every table before the tables it points at. */
function childFirst(tables: DropTable[], parents: Map<string, string[]>): DropTable[] {
    const left = new Map(tables.map((t) => [t.id, t]));
    const out: DropTable[] = [];
    while (left.size) {
        const pointedAt = new Set<string>();
        for (const t of left.values()) for (const id of parents.get(t.id) || []) if (left.has(id)) pointedAt.add(id);
        const free = [...left.values()].filter((t) => !pointedAt.has(t.id));
        // A circle: nothing is free, so the rest keeps the order it has.
        const next = free.length ? free : [...left.values()];
        for (const t of next) { out.push(t); left.delete(t.id); }
    }
    return out;
}

/** The leaving tables of a plan: `first` before anything else runs, `last` at the end. */
export function tableDrops(p: DropContext): TableDrops {
    const leaving = new Map<string, DropTable>();
    for (const [id, ot] of p.oldTables) {
        if (p.inScope(id) && p.isPhysical(ot) && !p.newTables.has(id)) leaving.set(id, ot);
    }
    const idByKey = new Map([...leaving.values()].map((t) => [t.key, t.id]));
    const parents = new Map([...leaving.values()].map((t) => [t.id, parentsOf(t, leaving, idByKey)]));

    const taken = new Set<string>();
    for (const [id, nt] of p.newTables) if (p.physical.has(id)) taken.add(nt.key);
    const early = new Set([...leaving.values()].filter((t) => taken.has(t.key)).map((t) => t.id));
    // A table that points at an early one has to go before it, so it is early too.
    for (let grew = early.size > 0; grew;) {
        grew = false;
        for (const t of leaving.values()) {
            if (early.has(t.id) || !(parents.get(t.id) || []).some((id) => early.has(id))) continue;
            early.add(t.id);
            grew = true;
        }
    }
    const all = [...leaving.values()];
    return {
        first: childFirst(all.filter((t) => early.has(t.id)), parents),
        last: childFirst(all.filter((t) => !early.has(t.id)), parents),
    };
}
