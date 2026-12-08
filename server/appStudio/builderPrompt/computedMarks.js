// @typecheck strict
/**
 * The marks a computed field carries in the data block (builderPrompt.js
 * renderDataField): `(read-only)` everywhere, and for app_get_data_model only
 * (withId) how it is kept and what it computes. The per-turn block (no ids)
 * stays byte-identical, because the prompt cache keys on it.
 */

'use strict';

const { readTimeComputedError } = require('../../core/dataEngine/queryCompilerComputed.mts');

/**
 * @typedef {{ key?: string, type?: string, computed?: { stored?: boolean, type?: string, expr?: string } | null }} DataField
 */

/**
 * How a computed field is kept. A read-time one says whether the record reads
 * evaluate it (queryCompilerComputed.mts), and why not when they do not.
 * @param {{ stored?: boolean, expr?: string }} c
 * @param {DataField} f
 * @param {DataField[]} tableFields  the fields of its table
 */
function keptAs(c, f, tableFields) {
    if (c.stored === true) return 'stored';
    const refused = readTimeComputedError(f, { fields: tableFields });
    return refused ? `read-time (not evaluated, reads empty: ${refused})` : 'read-time (evaluated on read, not filterable or sortable)';
}

/**
 * @param {DataField} f
 * @param {boolean} withId
 * @param {DataField[]} [tableFields]  the fields of the table `f` belongs to
 * @returns {string[]}
 */
function computedBits(f, withId, tableFields = []) {
    if (f.type !== 'computed') return [];
    const c = f.computed;
    if (!withId || !c || typeof c !== 'object') return ['(read-only)'];
    const out = ['(read-only)', keptAs(c, f, tableFields)];
    if (typeof c.type === 'string' && c.type) out.push(`returns=${c.type}`);
    if (typeof c.expr === 'string') out.push(`expr=${JSON.stringify(c.expr)}`);
    return out;
}

/**
 * A field's rules (validation, dynamicDefault, format, display) and column rights (access), on app_get_data_model only and
 * only when declared. Kept here next to the computed marks so builderPrompt.js stays small.
 * @param {Record<string, unknown>} f
 * @returns {string[]}
 */
function fieldRuleBits(f) {
    return [
        f.validation && typeof f.validation === 'object' ? `validation=${JSON.stringify(f.validation)}` : '',
        typeof f.dynamicDefault === 'string' ? `dynamicDefault=${f.dynamicDefault}` : '',
        typeof f.format === 'string' ? `format=${f.format}` : '',
        f.display && typeof f.display === 'object' ? `display=${JSON.stringify(f.display)}` : '',
        f.access && typeof f.access === 'object' ? `access=${JSON.stringify(f.access)}` : '',
        f.indexed === true ? 'indexed' : '',
        f.fulltext === true ? 'fulltext' : '',
    ].filter(Boolean);
}

/**
 * The options of a table (its declared indexes, its derive rules), on app_get_data_model only
 * and only when declared. An index is shown by the keys of its columns, in order, joined with
 * "+" (stored, a column is named by field id); derive only by how many rules there are and
 * which fields they fill.
 * @param {{ fields?: unknown, indexes?: unknown, derive?: unknown }} t
 * @returns {string[]}
 */
function tableOptionBits(t) {
    const fields = /** @type {Array<{ id?: unknown, key?: unknown }>} */ (Array.isArray(t.fields) ? t.fields : []);
    /** @param {unknown} ref */
    const keyOf = (ref) => {
        const field = fields.find((f) => f && f.id === ref);
        return field && typeof field.key === 'string' ? field.key : String(ref);
    };
    const out = [];
    const indexes = (Array.isArray(t.indexes) ? t.indexes : [])
        .map((entry) => (entry && typeof entry === 'object' && Array.isArray(entry.fields) ? entry.fields.map(keyOf).join('+') : ''))
        .filter(Boolean);
    if (indexes.length) out.push(`indexes=[${indexes.join(', ')}]`);
    if (Array.isArray(t.derive) && t.derive.length) {
        const targets = new Set();
        for (const rule of t.derive) {
            if (!rule || typeof rule !== 'object') continue;
            for (const target of [rule.target, ...(Array.isArray(rule.targets) ? rule.targets : [])]) {
                if (typeof target === 'string' && target) targets.add(target);
            }
        }
        out.push(`derive=${t.derive.length} rule(s)${targets.size ? ` filling ${[...targets].join(', ')}` : ''}`);
    }
    return out;
}

module.exports = { computedBits, fieldRuleBits, tableOptionBits };
