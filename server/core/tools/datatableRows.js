// @typecheck
/**
 * The rows of `datatable_query` as a person reads them: the label of a source
 * chip, the text a citation carries, and the row limit. Which rows and which
 * cells reach the model is the lookup core's (core/dataEngine/tableLookup.mts).
 */
const { DEFAULT_ROW_LIMIT, MAX_ROW_LIMIT } = require('./datatableToolDefs');
const { MAX_CELL_CHARS, ORDERABLE_SYSTEM_COLUMNS } = require('../dataEngine/tableLookup.mts');

/** Characters of the rendered row a citation carries. */
const MAX_ROW_CHARS = 2000;

/**
 * The row's own name for a chip: the first column that has a value.
 * @param {Record<string, unknown>} row
 * @param {string[]} columns
 */
function rowLabel(row, columns) {
    for (const key of columns) {
        const v = row[key];
        if (v === null || v === undefined || v === '') continue;
        return String(v).slice(0, 120);
    }
    return `Row ${row.id}`;
}

/**
 * The compiler's own clamp, capped at what a context window can carry.
 * @param {unknown} raw
 */
function clampRowLimit(raw) {
    const n = parseInt(String(raw), 10);
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_ROW_LIMIT;
    return Math.min(n, MAX_ROW_LIMIT);
}

/**
 * The row as "column: value" lines — the text a citation shows.
 *
 * Shared with the knowledge source (`core/kb/sources/datatable.js`) on purpose:
 * a row that reads one way in a synced document and another way in a live
 * citation is two shapes for one thing, which is the bug `core/kb/citation.js`
 * exists to stop happening again.
 * @param {Record<string, unknown>} row
 * @param {string[]} columns
 * @param {{ renderRow: (row: Record<string, unknown>, columns: string[]) => string }} deps
 */
function renderRowText(row, columns, deps) {
    const text = deps.renderRow(row, columns) || '';
    return text.length > MAX_ROW_CHARS ? `${text.slice(0, MAX_ROW_CHARS)}…` : text;
}

/**
 * The parts of an answer besides its rows that carry stored values: the common values of a
 * `distinct`, what describe, find_values and aggregate found, and the notes (an empty answer
 * names the stored values that come closest there).
 */
const VALUE_PARTS = Object.freeze(['values', 'describe', 'find_values', 'aggregate', 'notes']);

/**
 * Everything in an answer that came out of the table, as one text for the privacy scan:
 * the rows, then every part of VALUE_PARTS the answer has. A part a later change adds
 * values to belongs in VALUE_PARTS, or it reaches the model unscanned.
 * @param {Record<string, unknown>} output
 * @param {Record<string, unknown>[]} rows
 * @param {string[]} shown
 * @param {{ renderRow: (row: Record<string, unknown>, columns: string[]) => string }} deps
 */
function answerText(output, rows, shown, deps) {
    const parts = rows.map(row => renderRowText(row, shown, deps));
    for (const key of VALUE_PARTS) {
        const part = output[key];
        if (part === undefined || part === null) continue;
        if (key === 'notes' && Array.isArray(part)) parts.push(...part.map(String));
        else if (key === 'values' && Array.isArray(part)) parts.push(part.map((/** @type {{ value?: unknown, count?: unknown }} */ v) => `${String(v.value)}: ${String(v.count)}`).join('\n'));
        else parts.push(`${key}: ${JSON.stringify(part)}`);
    }
    return parts.filter(Boolean).join('\n\n');
}

module.exports = { MAX_CELL_CHARS, ORDERABLE_SYSTEM_COLUMNS, VALUE_PARTS, rowLabel, clampRowLimit, renderRowText, answerText };
