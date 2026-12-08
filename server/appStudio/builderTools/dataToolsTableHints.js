// @typecheck strict
/**
 * The hints and type-change checks app_upsert_table returns beside a merged table
 * (dataToolsTables.js): what a type change does to the rows, what a new read-time
 * computed field can do, and what a save drops or leaves for a backfill. Pure: each
 * reads the call and the tables, and returns a sentence (or null).
 */
const { fieldConversion, unknownIndexRefs } = require('../dataModel');
const { readTimeComputedError, READ_TIME_FUNCTIONS } = require('../../core/dataEngine/queryCompilerComputed.mts');

/**
 * A field of the merged table, as far as the hints read it.
 * @typedef {import('../../core/dataEngine/dataModel/fieldConversion.mts').ConvField & { computed?: { stored?: boolean, expr?: unknown } | null }} HintField
 */

/**
 * A field whose type changes: an error for a pair that does not convert in
 * place, a hint for one that does (the save converts every row).
 * @param {HintField | null | undefined} old
 * @param {HintField} field
 * @param {number} rowCount
 * @returns {{ error?: string, _fixHint?: string, hint?: string }}
 */
function conversionCheck(old, field, rowCount) {
    const conv = old ? fieldConversion(old, field) : null;
    if (!conv) return {};
    if (!conv.safe) {
        return {
            error: `Field "${field.key}" is ${conv.from} — only text↔select, number↔text, integer↔text and integer↔number convert in place (not to ${conv.to}).`,
            _fixHint: 'Add a NEW field (different key) with the new type and fill it from the old one, or drop the old field first (its data is lost) and re-add it. dryRun:true shows what a change does to the rows.',
        };
    }
    return {
        hint: `Field "${field.key}" converts ${conv.from} → ${conv.to} on save${rowCount ? ` (${rowCount} row(s))` : ''}. Values that cannot convert refuse the save unless onUnconvertible:"clear"; dryRun:true counts them first.`,
    };
}

/**
 * A NEW read-time computed field: what it can do, or why it reads empty. Said
 * once, when it is added.
 * @param {HintField} field
 * @param {HintField[]} fields
 * @returns {string | null}
 */
function readTimeHint(field, fields) {
    if (field.type !== 'computed' || !field.computed || field.computed.stored === true) return null;
    const refused = readTimeComputedError(field, { fields });
    if (refused) {
        return `Field "${field.key}" is a read-time computed field and reads empty: ${refused}. Name only this table's own columns (not another read-time computed field) and functions both database engines have (${[...READ_TIME_FUNCTIONS].join(', ')}), or pass computed.stored:true.`;
    }
    return `Field "${field.key}" is a read-time computed field: it is worked out on every read and can be shown, but not filtered, sorted or aggregated. Pass computed.stored:true for a column you can filter and sort on.`;
}

/**
 * The kept indexes that name a field this call removes: the save takes the field out of
 * them (core/dataEngine/dataModel/indexRefs.mts), and the result says so.
 * @param {Record<string, unknown>} table
 * @param {HintField[]} oldFields
 * @returns {string | null}
 */
function staleIndexHint(table, oldFields) {
    const stale = unknownIndexRefs(table, table.indexes);
    if (!stale.length) return null;
    const names = stale.map((ref) => { const old = oldFields.find((f) => f.id === ref); return old ? old.key : ref; });
    return `Removed field(s) ${names.join(', ')} were part of an index: the index goes on without them (an index left with no column is removed).`;
}

/**
 * The fields an evolve leaves out: the array is the complete list, so their data goes.
 * @param {HintField[]} oldFields
 * @param {HintField[]} fields
 * @returns {string | null}
 */
function droppedFieldsHint(oldFields, fields) {
    const dropped = oldFields.filter((f) => !fields.some((nf) => nf.id === f.id));
    if (!dropped.length) return null;
    return `Dropped field(s) ${dropped.map((f) => f.key).join(', ')} — they were missing from fields[] (the array is the COMPLETE field list); their column data is deleted.`;
}

/**
 * New derive rules on a table that holds rows: those rows keep their values until a backfill runs.
 * @param {{ derive?: unknown, deriveDetails?: unknown }} args
 * @param {number} rowCount
 * @returns {string | null}
 */
function deriveHint(args, rowCount) {
    const given = (/** @type {unknown} */ v) => Array.isArray(v) && v.length > 0;
    if (!(given(args.derive) || given(args.deriveDetails)) || !rowCount) return null;
    return `The derive rules run on every row written from now on (a form, an action, an import, a connector sync). The ${rowCount} row(s) already in the table keep their values: look with app_run_derive { tableId } (a dry run), then fill them with dryRun:false.`;
}

module.exports = { conversionCheck, readTimeHint, staleIndexHint, droppedFieldsHint, deriveHint };
