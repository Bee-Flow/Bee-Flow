// @typecheck strict

const { resolveDialect } = require('../engineFlag');
const { ddlForTable, isCreatePhysical } = require('./ddl');
const { addForeignKeyDdl } = require('./retainedColumns');
const { createTableTrigger } = require('./migrationTriggerSteps.mts');
const { hasBlindIndex, siblingIndexDdl } = require('../sensitiveFields.mts');

/** @typedef {import('./migrationShape').ModelTable} ModelTable */

/** @param {ModelTable} table @param {Map<string, string>} pending */
function forwardKeysOf(table, pending) {
    const keys = [];
    for (const field of table.fields) {
        const relation = field.relation;
        if (field.type !== 'relation' || !isCreatePhysical(field) || !relation?.table || relation.fk === false) continue;
        const target = pending.get(relation.table);
        if (target) keys.push(addForeignKeyDdl(table, field, target));
    }
    return keys;
}

/**
 * Create new and newly materialised tables. PostgreSQL resolves each referenced
 * table immediately, so add forward foreign keys once all the tables exist.
 * This also handles two new tables that reference each other.
 * @param {{ oldTables: Map<string, ModelTable>, newTables: Map<string, ModelTable>, newKeyById: Map<string, string>,
 *   inScope: (id: string) => boolean, physical: Set<string>, materialised: Set<string>, dialect?: string,
 *   newTableForeignKeys: Set<string> } & import('./migrationTriggerSteps.mts').TriggerPlanContext} p
 */
function createTables(p) {
    const creating = [...p.newTables.values()].filter(({ id }) => p.inScope(id) && p.physical.has(id)
        && (!p.oldTables.has(id) || p.materialised.has(id)));
    const dialect = resolveDialect({ dialect: p.dialect });
    const pending = new Map(dialect === 'pg' ? creating.map(({ id, key }) => [id, key]) : []);
    const tableKeyById = new Map(p.newKeyById);
    for (const id of pending.keys()) tableKeyById.delete(id);

    for (const table of creating) {
        pending.delete(table.id);
        tableKeyById.set(table.id, table.key);
        p.plan.push(ddlForTable(table, { tableKeyById, dialect, storedComputedTrigger: false }));
        for (const f of table.fields.filter(hasBlindIndex)) p.plan.push(siblingIndexDdl(table.key, f)); // a sensitive field's blind index
        createTableTrigger(p, table); // Postgres: the trigger of its stored computed fields, with a check per field
        const keys = forwardKeysOf(table, pending);
        if (keys.length) p.newTableForeignKeys.add(keys.join('; '));
    }
    p.plan.push(...p.newTableForeignKeys);
}

module.exports = { createTables };
