// @typecheck strict
/**
 * App Studio data model — migration planning, step 4b: the stored-computed
 * rebuilds around the in-place field type conversions, and the op/probe
 * bookkeeping planMigration reports (./migrationPlan.js). Every step takes the
 * plan context `p` migrationPlan builds (RebuildContext below).
 */

'use strict';

const {
    qi,
    isAlterPhysical,
    ddlForStoredComputedColumn,
    dropColumnDdl,
    addColumnDdl,
} = require('./ddl');
const { fieldConversion, conversionDdl, unconvertibleWhere } = require('./fieldConversion.mts');
const { tableRebuild } = require('./migrationComputed.mts');
const { tableRebuildTrigger } = require('./migrationComputedTrigger.mts');
const { probeSql } = require('./storedComputedTrigger.mts');
const { referencedFields, isStoredComputedField } = require('./computedDeps.mts');
const { resolveDialect } = require('../engineFlag');

/**
 * The surviving tables a step may ALTER: [id, newTable, oldTable] for each.
 * @param {{ newTables: Map<string, ModelTable>, oldTables: Map<string, ModelTable>, inScope: (id: string) => boolean, alterable: (id: string) => boolean }} p
 * @returns {Generator<[string, ModelTable, ModelTable]>}
 */
function* survivingAlterable(p) {
    for (const [id, nt] of p.newTables) {
        if (!p.inScope(id) || !p.alterable(id)) continue;
        const ot = p.oldTables.get(id);
        if (ot) yield [id, nt, ot];
    }
}

/**
 * Push statements as one op of the plan report; returns the op's index.
 * @param {OpContext} p
 * @param {string[]} statements
 * @param {Omit<PlanOp, 'first' | 'last'>} op
 */
function pushOp(p, statements, op) {
    const first = p.plan.length;
    p.plan.push(...statements);
    p.ops.push({ ...op, first, last: p.plan.length - 1 });
    return p.ops.length - 1;
}

/**
 * A COUNT probe the engine runs before statement `at` (the report's row counts, refuse-mode checks).
 * @param {OpContext} p
 * @param {{ tableKey: string, opIndex: number, at: number, bad?: string | null, refuse?: boolean }} probe
 */
function pushProbe(p, { tableKey, opIndex, at, bad = null, refuse = false }) {
    const badSql = bad ? `COALESCE(SUM(CASE WHEN ${bad} THEN 1 ELSE 0 END), 0)` : '0';
    p.probes.push({ sql: `SELECT COUNT(*) AS n, ${badSql} AS bad FROM ${qi(tableKey)}`, at, opIndex, refuse, tableKey });
}

/**
 * The op fields every report entry carries.
 * @param {PlanOp['kind']} kind
 * @param {string} reason
 * @param {{ nt: ModelTable, ot: ModelTable | null, nf: ModelField, of: ModelField | null }} fields
 * @returns {Omit<PlanOp, 'first' | 'last'>}
 */
function opBase(kind, reason, { nt, ot, nf, of }) {
    return {
        kind, reason, tableId: nt.id, tableKey: nt.key, oldTableKey: ot ? ot.key : nt.key,
        fieldId: nf.id, fieldKey: nf.key, oldFieldKey: of ? of.key : nf.key,
    };
}

/**
 * 4b. Stored-computed fields on a surviving table.
 *
 * The value in a GENERATED ALWAYS column is decided by the expression baked
 * into the column at CREATE time, so editing `computed.expr` in the model used
 * to change nothing at all: the model said one thing, every row kept answering
 * with the old rule, and no error was raised anywhere. A "Controle" column went
 * on reporting "ok" for lines its own definition called doubtful.
 *
 * Rebuilding is safe in a way it never is for a normal column: the data is
 * entirely derived, so DROP + ADD recomputes it from the surviving columns
 * rather than losing anything. That is also what makes read-time ⇄ stored
 * transitions expressible here — a materialise is just an ADD.
 *
 * The expression itself passed computedExprError (no ";", no comment
 * sequences, bounded) during validateDataModel on this very save, the same
 * guard CREATE TABLE relies on.
 *
 * WHICH fields, and in what order, is ./migrationComputed.mts (tableRebuild):
 * every field whose rule changed, every removed field and every converted
 * column is a seed, and every stored computed field that reads one of them,
 * directly or through other stored computed fields, is rebuilt with it.
 * Neither database changes, converts or drops a column a generated column
 * still reads, and CASCADE is never emitted: it would drop columns the model
 * still lists.
 *
 * Three passes: 4b-i drops (the readers before what they read), 4b-ii converts
 * the field types (opts.convertTypes only), 4b-iii adds (what is read before
 * its readers). The ADD recomputes every row inside the migration transaction;
 * the op carries the row count probe. Every drop is an op too, so a statement
 * the database refuses names its field (migrationPreview.migrationFailureFor).
 *
 * ON POSTGRES a stored computed field is a plain column that the table's row
 * trigger assigns (./storedComputedTrigger.mts), so nothing pins a column and a
 * changed rule keeps its column: ./migrationComputedTrigger.mts decides which
 * columns go and come, the adds carry a check of the expression instead of the
 * recompute, and ./migrationTriggerSteps.mts makes the function again and
 * recomputes the rows once, after the adds.
 *
 * @param {RebuildContext} p
 * @returns {Map<string, TableRebuild>}  per surviving table id
 */
function storedComputedRebuilds(p) {
    /** @type {Map<string, TableRebuild>} */
    const out = new Map();
    const decide = isTriggerKept(p) ? tableRebuildTrigger : tableRebuild;
    for (const [id, nt, ot] of survivingAlterable(p)) {
        out.set(id, decide({
            nt, ot,
            converting: new Set(p.convertingIds.get(id) || []),
            retain: !!p.retain,
            returning: p.returningIds ? p.returningIds(nt) : new Set(),
        }));
    }
    return out;
}

/**
 * Are stored computed fields plain columns a trigger assigns (Postgres), not generated columns (SQLite)?
 * @param {{ dialect?: string }} p
 */
function isTriggerKept(p) {
    return resolveDialect({ dialect: p.dialect }) === 'pg';
}

/**
 * How a stored computed column added by this plan is kept: SQLite can only add a
 * VIRTUAL one to an existing table (computed on read), on Postgres the table's
 * trigger assigns it.
 * @param {OpContext} p
 * @returns {'trigger' | 'virtual'}
 */
function addedStorage(p) {
    return isTriggerKept(p) ? 'trigger' : 'virtual';
}

/**
 * 4b-i. Drop the stored-computed columns 4b rebuilds or removes, under the OLD key
 * (renameColumns skips computed fields), the readers before what they read.
 * @param {RebuildContext} p
 */
function dropStoredComputed(p) {
    for (const [, nt, ot] of survivingAlterable(p)) {
        const rebuild = p.rebuilds.get(nt.id);
        for (const drop of rebuild ? rebuild.drops : []) {
            const field = /** @type {ModelField} */ (drop.field);
            pushOp(p, [dropColumnDdl(nt.key, field.key, /** @type {string} */ (p.dialect))], {
                ...opBase('drop', drop.reason, { nt, ot, nf: field, of: field }), dependents: drop.readers,
            });
        }
    }
}

/**
 * A column of a model table that becomes a link, or a link that becomes its plain column again
 * (warehouse/modelLinks.mts): a change of the model only. The link carries no foreign key and the
 * column keeps its values, which the table's refresh writes anyway, so nothing is converted.
 * @param {ModelTable} table
 * @param {ModelField} of
 * @param {ModelField} nf
 */
function isModelLinkChange(table, of, nf) {
    if (/** @type {{ layer?: unknown }} */ (table).layer !== 'model') return false;
    const link = (/** @type {ModelField} */ f) => f.type === 'relation' && !!f.relation && f.relation.fk === false && f.relation.many !== true;
    return (link(of) && nf.type !== 'relation') || (link(nf) && of.type !== 'relation');
}

/**
 * 4b-ii. Convert field types in place (opts.convertTypes); an unsafe pair is reported, never executed.
 * @param {RebuildContext} p
 */
function convertFieldTypes(p) {
    if (!p.convertTypes) return;
    for (const [, nt, ot] of survivingAlterable(p)) {
        const oldById = new Map(ot.fields.map(f => [f.id, f]));
        for (const nf of nt.fields) {
            const of = oldById.get(nf.id);
            const conv = of ? fieldConversion(of, nf) : null;
            if (!of || !conv || isModelLinkChange(nt, of, nf)) continue;
            const ctx = { nt, ot, nf, of };
            const physical = isAlterPhysical(of) && isAlterPhysical(nf) && of.type !== 'relation' && nf.type !== 'relation';
            if (!conv.safe || !physical) {
                p.ops.push({ ...opBase('unsupported', 'unsafe_pair', ctx), from: conv.from, to: conv.to, first: -1, last: -1 });
                continue;
            }
            const at = p.plan.length;
            const statements = conversionDdl({ table: nt, oldF: of, newF: nf, conv, onUnconvertible: p.onUnconvertible, dialect: p.dialect });
            const rebuild = p.rebuilds.get(nt.id);
            const opIndex = pushOp(p, statements, {
                ...opBase('convert', 'type', ctx), from: conv.from, to: conv.to, action: p.onUnconvertible,
                ...(rebuild && rebuild.readersOf(nf.id).length ? { dependents: rebuild.readersOf(nf.id) } : {}),
            });
            pushProbe(p, { tableKey: nt.key, opIndex, at, bad: unconvertibleWhere(conv, nf.key, nf, p.dialect), refuse: p.onUnconvertible !== 'clear' });
        }
    }
}

/**
 * The keys of the stored computed fields the expression of `field` reads.
 * @param {ModelTable} table
 * @param {ModelField} field
 * @returns {string[]}
 */
function storedReads(table, field) {
    const expr = field.computed && typeof field.computed.expr === 'string' ? field.computed.expr : '';
    return referencedFields(expr, table).filter((r) => r.id !== field.id && isStoredComputedField(r)).map((r) => r.key);
}

/**
 * The statements of one recompute op. SQLite: the ADD of the generated column.
 * Postgres: the ADD of the plain column when this plan gives the field one, and
 * the check of its expression against the table (the trigger function is made
 * and the rows are recomputed after every add, ./migrationTriggerSteps.mts).
 * @param {OpContext} p
 * @param {ModelTable} nt
 * @param {ModelField} field
 * @param {boolean} withColumn
 * @returns {string[]}
 */
function recomputeStatements(p, nt, field, withColumn) {
    const add = ddlForStoredComputedColumn(nt.key, field, p.dialect);
    if (!isTriggerKept(p)) return [add];
    const check = probeSql(/** @type {import('./computedDeps.mts').DepTable} */ (nt), /** @type {import('./computedDeps.mts').DepField} */ (field));
    return withColumn ? [add, check] : [check];
}

/**
 * One stored computed field as a recompute op with its row count probe.
 * @param {OpContext} p
 * @param {ModelTable} nt
 * @param {ModelTable} ot
 * @param {{ field: ModelField, old: ModelField | null, reason: string, reads?: string[] }} add
 * @param {boolean} [withColumn]  Postgres: the plan adds the field's column (false: it is there already)
 */
function pushStoredComputedAdd(p, nt, ot, add, withColumn = true) {
    const at = p.plan.length;
    const reads = add.reads || storedReads(nt, add.field);
    const opIndex = pushOp(p, recomputeStatements(p, nt, add.field, withColumn), {
        ...opBase('recompute', add.reason, { nt, ot, nf: add.field, of: add.old }),
        storage: addedStorage(p),
        ...(reads.length ? { reads } : {}),
    });
    pushProbe(p, { tableKey: nt.key, opIndex, at });
}

/**
 * 4b-iii. Add the rebuilt stored-computed columns back (and the new ones that waited for 4b),
 * what is read before its readers.
 * @param {RebuildContext} p
 */
function addStoredComputed(p) {
    for (const [, nt, ot] of survivingAlterable(p)) {
        const rebuild = p.rebuilds.get(nt.id);
        const trigger = rebuild ? rebuild.trigger : undefined;
        // Postgres: a field that was stored computed and is a plain field of another key or type now.
        for (const nf of trigger ? trigger.plainAdds : []) {
            p.plan.push(...addColumnDdl(nt.key, nt.id, nf, p.newKeyById, p.dialect));
        }
        for (const add of rebuild ? rebuild.adds : []) {
            pushStoredComputedAdd(p, nt, ot, /** @type {{ field: ModelField, old: ModelField | null, reason: string, reads: string[] }} */ (add),
                !trigger || trigger.columns.has(add.field.id));
        }
    }
}

/**
 * 4b. Stored-computed rebuilds around the type conversions (see storedComputedRebuilds).
 * @param {RebuildContext} p
 */
function rebuildStoredComputed(p) {
    dropStoredComputed(p);
    convertFieldTypes(p);
    addStoredComputed(p);
}

/**
 * Per surviving table id: the ids of the fields whose column this plan converts in place.
 * @param {RebuildContext} p
 * @returns {Map<string, string[]>}
 */
function convertingIdsOf(p) {
    /** @type {Map<string, string[]>} */
    const out = new Map();
    if (!p.convertTypes) return out;
    for (const [id, nt, ot] of survivingAlterable(p)) {
        const oldById = new Map(ot.fields.map(f => [f.id, f]));
        /** @type {string[]} */
        const ids = [];
        for (const nf of nt.fields) {
            const of = oldById.get(nf.id);
            const conv = of ? fieldConversion(of, nf) : null;
            if (of && conv && conv.safe && isAlterPhysical(of) && isAlterPhysical(nf)) ids.push(nf.id);
        }
        if (ids.length) out.set(id, ids);
    }
    return out;
}

module.exports = {
    survivingAlterable, pushOp, pushProbe, opBase, rebuildStoredComputed, convertingIdsOf, storedComputedRebuilds, pushStoredComputedAdd,
    isTriggerKept,
};

/** @typedef {import('./migrationShape').ModelTable} ModelTable */
/** @typedef {import('./migrationShape').ModelField} ModelField */
/** @typedef {import('./migrationComputed.mts').TableRebuild} TableRebuild */

/**
 * One report entry of a plan (planMigration `ops`).
 *   drop       a column dropped (a stored computed field rebuilt or removed, a removed field); `dependents`:
 *              the keys of the stored computed fields that read it in the old model
 *   recompute  a stored computed field whose value is computed again for the rows the table holds; `storage`
 *              says how this engine keeps it (SQLite: a `virtual` column added to the table; Postgres: a plain
 *              column the table's `trigger` assigns), `reads` the keys of the stored computed fields its
 *              expression reads
 *   check      Postgres: the expression of a stored computed field of a NEW table, checked against that table
 *   index      a declared index or the full-text objects of a field built; `index` names it
 * @typedef {{ kind: 'recompute' | 'convert' | 'unsupported' | 'drop' | 'index' | 'check', reason: string, tableId: string, tableKey: string,
 *   oldTableKey: string, fieldId: string, fieldKey: string, oldFieldKey: string, from?: string, to?: string,
 *   action?: 'refuse' | 'clear', dependents?: string[], reads?: string[], storage?: 'stored' | 'virtual' | 'trigger',
 *   index?: { name: string, kind: 'index' | 'fulltext', fields: string[] }, first: number, last: number }} PlanOp
 */

/**
 * What pushOp and pushProbe write to.
 * @typedef {{ dialect?: string, plan: string[], ops: PlanOp[],
 *   probes: Array<{ sql: string, at: number, opIndex: number, refuse: boolean, tableKey: string }> }} OpContext
 */

/**
 * The part of migrationPlan's context step 4b reads and writes.
 * @typedef {OpContext & { oldTables: Map<string, ModelTable>, newTables: Map<string, ModelTable>, newKeyById: Map<string, string>,
 *   inScope: (id: string) => boolean, alterable: (id: string) => boolean,
 *   convertTypes: boolean, onUnconvertible: 'refuse' | 'clear', convertingIds: Map<string, string[]>,
 *   rebuilds: Map<string, TableRebuild>, retain?: unknown, returningIds?: (nt: ModelTable) => Set<string> }} RebuildContext
 */
