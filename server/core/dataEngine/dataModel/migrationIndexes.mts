/**
 * App Studio data model, migration planning: the full-text objects of a field
 * (`fulltext: true`, ./fulltext.mts) and what has to happen to a table's declared
 * indexes and full-text objects when a column under them changes.
 *
 *   dropTouchedObjects  first of all, before any rename (it only uses names made
 *                       from stable ids): the declared indexes and full-text
 *                       objects on every column this plan drops, converts or
 *                       rebuilds. SQLite refuses to drop a column an index or a
 *                       trigger names; Postgres drops the index with the column
 *                       without a word, and the plan would never make it again
 *                       because its name did not change. Also the full-text
 *                       objects of a field whose option is off in the new model
 *                       and, on SQLite, of a field whose table or own key is
 *                       renamed (its triggers name both).
 *   fulltextSteps       after the declared indexes (5b), before the dropped
 *                       columns (6): the full-text objects of every field that
 *                       newly asks for them, and of every one dropped above that
 *                       still does. On SQLite the last statements fill the index
 *                       from the rows already there; on Postgres the index build
 *                       reads them.
 *   droppedTableFulltext  the full-text objects of a table that is dropped (the
 *                       SQLite FTS table is a table of its own and would stay).
 *
 * migrationLinked.js indexSteps re-creates the declared indexes dropped here.
 * A model without `indexed`, `fulltext` or declared indexes plans exactly as
 * before: no statement, no op.
 */

import { createRequire } from 'node:module';
import { fulltextCreateDdl, fulltextDropDdl, fulltextIndexName, fulltextTableName } from './fulltext.mts';
import type { Dialect } from './fulltext.mts';
import type { TableRebuild } from './migrationComputed.mts';

const nodeRequire = createRequire(import.meta.url);
const { resolveDialect } = nodeRequire('../engineFlag.js') as { resolveDialect: (o: { dialect?: string }) => string };
const { isAlterPhysical } = nodeRequire('./ddl.js') as { isAlterPhysical: (f: unknown) => boolean };
const rebuildSteps = nodeRequire('./migrationRebuild.js') as {
    survivingAlterable: (p: unknown) => Generator<[string, PlanTable, PlanTable]>;
    pushOp: (p: unknown, statements: string[], op: Record<string, unknown>) => number;
    pushProbe: (p: unknown, probe: { tableKey: string; opIndex: number; at: number }) => void;
    opBase: (kind: string, reason: string, fields: { nt: PlanTable; ot: PlanTable | null; nf: PlanField; of: PlanField | null }) => Record<string, unknown>;
};
const linked = nodeRequire('./migrationLinked.js') as {
    declaredIndexList: (table: PlanTable | null) => Array<{ name: string; sql: string; fieldIds: string[]; keys: string[] }>;
};

export interface PlanField { id: string; key: string; type?: string; fulltext?: unknown; indexed?: unknown; [k: string]: unknown }
export interface PlanTable { id: string; key: string; fields: PlanField[]; [k: string]: unknown }

export interface IndexPlanContext {
    oldTables: Map<string, PlanTable>;
    newTables: Map<string, PlanTable>;
    inScope: (id: string) => boolean;
    alterable: (id: string) => boolean;
    physical: Set<string>;
    materialised: Set<string>;
    dialect?: string;
    plan: string[];
    rebuilds: Map<string, TableRebuild>;
    /** Names of the declared indexes dropTouchedObjects dropped (indexSteps makes the surviving ones again). */
    droppedIndexes: Set<string>;
    /** `<tableId>:<fieldId>` of the full-text objects dropTouchedObjects dropped. */
    droppedFulltext: Set<string>;
}

const dialectOf = (p: { dialect?: string }): Dialect => (resolveDialect({ dialect: p.dialect }) === 'pg' ? 'pg' : 'sqlite');

/** The fields of a table that ask for word search and can have it: text and richtext fields with a column. */
export function fulltextFieldsOf(table: PlanTable | null | undefined): Map<string, PlanField> {
    const out = new Map<string, PlanField>();
    for (const f of table && Array.isArray(table.fields) ? table.fields : []) {
        if (f.fulltext === true && (f.type === 'text' || f.type === 'richtext') && isAlterPhysical(f)) out.set(f.id, f);
    }
    return out;
}

/** Step 0b: see the header. */
export function dropTouchedObjects(p: IndexPlanContext): void {
    const dialect = dialectOf(p);
    for (const [id, nt, ot] of rebuildSteps.survivingAlterable(p)) {
        const touched = p.rebuilds.get(id)?.touched || new Set<string>();
        for (const ix of linked.declaredIndexList(ot)) {
            if (!ix.fieldIds.some((fieldId) => touched.has(fieldId))) continue;
            p.plan.push(`DROP INDEX IF EXISTS "${ix.name}"`);
            p.droppedIndexes.add(ix.name);
        }
        const after = fulltextFieldsOf(nt);
        for (const [fieldId, of] of fulltextFieldsOf(ot)) {
            const nf = after.get(fieldId);
            const renamed = dialect === 'sqlite' && !!nf && (ot.key !== nt.key || of.key !== nf.key);
            if (nf && !renamed && !touched.has(fieldId)) continue;
            p.plan.push(...fulltextDropDdl({ tableId: id, fieldId, dialect }));
            p.droppedFulltext.add(`${id}:${fieldId}`);
        }
    }
}

/** Step 5c: see the header. Each build is an op with the table's row count. */
export function fulltextSteps(p: IndexPlanContext): void {
    const dialect = dialectOf(p);
    for (const [id, nt] of p.newTables) {
        if (!p.inScope(id) || !p.physical.has(id)) continue;
        const ot = p.oldTables.has(id) && !p.materialised.has(id) ? p.oldTables.get(id) as PlanTable : null;
        const before = fulltextFieldsOf(ot);
        for (const [fieldId, nf] of fulltextFieldsOf(nt)) {
            if (before.has(fieldId) && !p.droppedFulltext.has(`${id}:${fieldId}`)) continue;
            const statements = fulltextCreateDdl({ tableId: id, tableKey: nt.key, fieldId, fieldKey: nf.key, dialect });
            const at = p.plan.length;
            const opIndex = rebuildSteps.pushOp(p, statements, {
                ...rebuildSteps.opBase('index', 'fulltext', { nt, ot, nf, of: before.get(fieldId) || null }),
                index: { name: fulltextObjectName(id, fieldId, dialect), kind: 'fulltext', fields: [nf.key] },
            });
            rebuildSteps.pushProbe(p, { tableKey: nt.key, opIndex, at });
        }
    }
}

/** The object a full-text build makes: the index on Postgres, the FTS table on SQLite. */
function fulltextObjectName(tableId: string, fieldId: string, dialect: Dialect): string {
    return dialect === 'pg' ? fulltextIndexName(tableId, fieldId) : fulltextTableName(tableId, fieldId);
}

/** The statements that remove the full-text objects of a table that is dropped. */
export function droppedTableFulltext(p: { dialect?: string }, ot: PlanTable): string[] {
    const dialect = dialectOf(p);
    return [...fulltextFieldsOf(ot).keys()].flatMap((fieldId) => fulltextDropDdl({ tableId: ot.id, fieldId, dialect }));
}
