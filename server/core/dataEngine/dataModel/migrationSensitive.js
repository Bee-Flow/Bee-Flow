// @typecheck strict
/**
 * The migration steps of sensitive fields (../sensitiveFields.mts): the blind-index column a field gets when it is
 * switched to sensitive, and the one that goes with a field that is removed. Steps of ./migrationPlan.js.
 */

'use strict';

const { qi, isAlterPhysical, dropColumnDdl } = require('./ddl');
const { survivingAlterable } = require('./migrationRebuild');
const { hasBlindIndex, addSiblingDdl, blindIndexColumn } = require('../sensitiveFields.mts');

/**
 * 5c. A field switched to sensitive gets its blind-index column. Switching it off keeps the column: the conversion
 * back to clear reads it until every row is done, and clears it as it goes.
 * @param {import('./migrationPlan').PlanContext} p
 */
function toggleSensitive(p) {
    for (const [, nt, ot] of survivingAlterable(p)) {
        const oldById = new Map(ot.fields.map((f) => [f.id, f]));
        for (const nf of nt.fields) {
            const of = oldById.get(nf.id);
            if (!of || !isAlterPhysical(nf) || hasBlindIndex(of) || !hasBlindIndex(nf)) continue;
            p.plan.push(...addSiblingDdl(nt.key, nf, p.dialect));
        }
    }
}

/**
 * The blind index of a removed sensitive field goes with it (SQLite refuses to drop a column an index is on).
 * @param {string} tableKey
 * @param {import('./migrationShape').ModelField} field
 * @param {string} dialect
 * @returns {string[]}
 */
function blindIndexDrops(tableKey, field, dialect) {
    if (!hasBlindIndex(field)) return [];
    return [`DROP INDEX IF EXISTS ${qi(`ix${blindIndexColumn(field)}`)}`, dropColumnDdl(tableKey, blindIndexColumn(field), dialect)];
}

module.exports = { toggleSensitive, blindIndexDrops };
