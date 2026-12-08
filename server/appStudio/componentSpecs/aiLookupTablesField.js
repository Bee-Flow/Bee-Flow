// @typecheck strict
/**
 * App Studio catalog: the `lookupTables` field of the native AI steps (ai_generate, ai_extract),
 * schema v3, optional. The step's model gets one lookup_table tool over these tables of the app
 * (actionExecutor/aiTableLookup.mts) and looks rows up while it answers, read as the step's viewer
 * under the row rules of their role.
 *
 * Plain .js like the rest of componentSpecs: agent-hub's tests and typecheck load this directory.
 */

'use strict';

/** The most tables one step may list (aiTableLookup.mts MAX_LOOKUP_TABLES). */
const MAX_AI_LOOKUP_TABLES = 4;

const AI_LOOKUP_TABLES_FIELD = {
    type: 'stringList', since: 3,
    description: 'Tables the AI step may search while it answers (lookup_table). '
        + `Up to ${MAX_AI_LOOKUP_TABLES} table ids of this app, read as the viewer; word search and many lookups in one call, `
        + 'for a large table such as a price list or a product catalogue. Use contextSources for a few rows you can point at.',
};

/**
 * The field table with `lookupTables` added at its end, in place, like withAiWebSearch: ACTION_SPECS
 * and STEP_SPECS share the AI field tables, so both get the field.
 * @template {Record<string, unknown>} T
 * @param {T} fields
 * @returns {T & { lookupTables: typeof AI_LOOKUP_TABLES_FIELD }}
 */
function withAiLookupTables(fields) {
    return Object.assign(fields, { lookupTables: AI_LOOKUP_TABLES_FIELD });
}

module.exports = { AI_LOOKUP_TABLES_FIELD, MAX_AI_LOOKUP_TABLES, withAiLookupTables };
