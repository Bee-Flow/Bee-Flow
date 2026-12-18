// @typecheck strict
'use strict';

/**
 * The validator's rules for the tools an AI step (ai_generate, ai_extract) asks for: web search
 * (aiWebSearchChecks.js) and the tables of lookup_table (componentSpecs/aiLookupTablesField.js).
 * A step lists at most MAX_AI_LOOKUP_TABLES tables, each a table of the app's data model: a table
 * that does not exist would fail the step when it runs, so the builder hears it now. That the
 * value is a list of strings is the field type's own check (stringList).
 *
 * Only the table reference sets are read (no refs.js): this file sits below the validator, not in its loop.
 */

const { MAX_AI_LOOKUP_TABLES } = require('../componentSpecs/aiLookupTablesField');
const { pickClosestId } = require('../../utils/closestId.mts');
const { checkAiWebSearch } = require('./aiWebSearchChecks');

/**
 * @typedef {{ code: string, severity: string, path: string, message: string, hint: string }} Finding
 * @typedef {{ pushE: (f: Record<string, string>) => void, pushW: (f: Record<string, string>) => void, dataRefsAsWarnings?: boolean,
 *   dataTables?: Map<string, unknown> | null, dataLayerTables?: Set<string>, dataModelTables?: Set<string>, aiWebSearchEnabled?: boolean }} Ctx
 */

/**
 * @param {string} id
 * @param {string} path
 * @param {Ctx} ctx
 */
function checkTable(id, path, ctx) {
    // Keep the editor and publish check aligned with aiTableLookup.listedTables.
    // A model table can power a dashboard but its rows cannot enter an AI lookup.
    if (ctx.dataLayerTables?.has(id) || ctx.dataModelTables?.has(id)) {
        const warning = ctx.dataRefsAsWarnings;
        const finding = {
            code: 'action.step_field_invalid', severity: warning ? 'warning' : 'error', path,
            message: 'A table lookup for an AI action cannot read a raw or model table.',
            hint: 'Remove the reference or choose an app table in the AI action.',
        };
        if (warning) ctx.pushW(finding);
        else ctx.pushE(finding);
        return;
    }
    if (!ctx.dataTables || ctx.dataTables.has(id)) return;
    const known = Array.from(ctx.dataTables.keys());
    const suggestion = pickClosestId(id, known);
    /** @type {Finding} */
    const finding = {
        code: 'action.unknown_table', severity: 'error', path,
        message: `lookupTables names table ${JSON.stringify(id)}, which does not exist in the app's data model.`,
        hint: suggestion ? `Did you mean "${suggestion}"?` : (known.length ? `Known table ids: ${known.join(', ')}.` : 'The app has no data tables yet: create the table first.'),
    };
    // A human draft save hears a data reference as a warning, like every other one (validate/shared.js).
    if (ctx.dataRefsAsWarnings) ctx.pushW({ ...finding, severity: 'warning' });
    else ctx.pushE(finding);
}

/**
 * @param {{ lookupTables?: unknown }} step
 * @param {string} path
 * @param {Ctx} ctx
 */
function checkAiLookupTables(step, path, ctx) {
    const list = step.lookupTables;
    if (!Array.isArray(list)) return;
    if (list.length > MAX_AI_LOOKUP_TABLES) {
        ctx.pushE({
            code: 'action.step_field_invalid', severity: 'error', path: `${path}.lookupTables`,
            message: `\`lookupTables\` lists ${list.length} tables — the maximum is ${MAX_AI_LOOKUP_TABLES}.`,
            hint: 'Keep the tables the step has to search; give the others to contextSources or a separate step.',
        });
        return;
    }
    list.forEach((id, i) => { if (typeof id === 'string' && id) checkTable(id, `${path}.lookupTables[${i}]`, ctx); });
}

/**
 * Everything an AI step asks for in tools: web search and lookup_table.
 * @param {{ webSearch?: unknown, lookupTables?: unknown, sourceReport?: boolean, sourceBatches?: boolean, pdfPageSize?: number, pdfRange?: unknown, writeTo?: unknown }} step
 * @param {string} path
 * @param {Ctx} ctx
 */
function checkAiStepTools(step, path, ctx) {
    if (step.pdfPageSize !== undefined && !step.sourceBatches) {
        ctx.pushE({ code: 'action.step_field_invalid', severity: 'error', path: path + '.pdfPageSize',
            message: 'PDF planning needs sourceBatches.', hint: 'Enable sourceBatches on the planning step.' });
    }
    if (step.pdfRange !== undefined && (!step.sourceReport || step.sourceBatches || step.writeTo)) {
        ctx.pushE({ code: 'action.step_field_invalid', severity: 'error', path: path + '.pdfRange',
            message: 'Page reads need a source report and a separate write step.', hint: 'Enable sourceReport, remove sourceBatches and writeTo, then check coverage before saving.' });
    }
    checkAiWebSearch(step, path, ctx);
    checkAiLookupTables(step, path, ctx);
}

module.exports = { checkAiLookupTables, checkAiStepTools };
