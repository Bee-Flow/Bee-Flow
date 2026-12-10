// @typecheck strict
/**
 * The lines `--verbose` adds under a stored computed field an App Studio move or restore
 * refuses: the author's expression and the Postgres SQL the server generates for it. The
 * expression is the author's own text; no row value is read or printed here.
 */

'use strict';

/**
 * @typedef {{ id?: unknown, key?: unknown, fields?: unknown }} ModelTable
 * @typedef {{ id?: unknown, key?: unknown, computed?: { expr?: unknown } | null }} ModelField
 */

/**
 * @param {unknown} model the app's data model
 * @param {{ table: string, tableId?: string | null, field: string | null, fieldId?: string | null }} at
 * @param {{ expr?: string | null, computedType?: string | null }} [given] the expression of a plain field that is to be restored, which the model does not hold
 * @returns {string[]}
 */
function computedFieldDetail(model, at, given = {}) {
    const all = /** @type {{ tables?: unknown } | null} */ (model && typeof model === 'object' ? model : null)?.tables;
    const tables = /** @type {ModelTable[]} */ (Array.isArray(all) ? all : []);
    const table = tables.find((tbl) => tbl && (tbl.id === at.tableId || tbl.key === at.table));
    const fields = /** @type {ModelField[]} */ (table && Array.isArray(table.fields) ? table.fields : []);
    const field = fields.find((f) => f && (f.id === at.fieldId || f.key === at.field));
    if (!table || !field) return ['      (the field is not in the data model: no expression to show)'];
    const expr = given.expr ?? (field.computed && typeof field.computed.expr === 'string' ? field.computed.expr : null);
    if (typeof expr !== 'string') return ['      (the field has no expression)'];
    const lines = [`      expression: ${expr}`];
    try {
        const { probeSql } = require('../../core/dataEngine/dataModel/storedComputedTrigger.mts');
        const asComputed = { ...field, type: 'computed', computed: { stored: true, type: given.computedType || 'text', ...(field.computed || {}), expr } };
        lines.push(`      postgres:   ${probeSql(/** @type {import('../../core/dataEngine/dataModel/computedDeps.mts').DepTable} */ (table), /** @type {import('../../core/dataEngine/dataModel/computedDeps.mts').DepField} */ (asComputed))}`);
    } catch (e) {
        lines.push(`      postgres:   (no SQL: ${e instanceof Error ? e.message : String(e)})`);
    }
    return lines;
}

module.exports = { computedFieldDetail };
