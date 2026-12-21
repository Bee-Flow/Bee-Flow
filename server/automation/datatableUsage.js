/** @typedef {import('./validate/helpers').GraphDoc} GraphDoc */
// @typecheck
/**
 * Which steps of an automation touch which datatable.
 *
 * Pure: a definition in, a list of {datatableId, stepId, mode, columns} out.
 * The store persists it on every definition save, and three surfaces spend it:
 *
 *   - the node editor's "also used by N other automations";
 *   - the Datatables tab's "used by" panel;
 *   - the guard before a column is removed or renamed, which is the one that
 *     turns a silent breakage into a question.
 *
 * It is written on SAVE rather than derived on read for a reason that is easy
 * to miss: getAutomationsForUser is `WHERE user_id = $1`, so nobody can scan a
 * colleague's automations to build this index. The author's own save is the only
 * moment the information is legitimately in hand.
 *
 * Walks loop bodies and parallel branches exactly as stepContract, validate and
 * portability do — a datatable write buried in a loop is still a write.
 */

'use strict';

const { walkSteps } = require('./stepContract');
const { flowOrder } = require('./flowOrder');
const { DATATABLE_WRITE_OPS } = require('./validate/constants');

/**
 * @param {GraphDoc} v
 */
function isObject(v) { return v && typeof v === 'object' && !Array.isArray(v); }

/**
 * Every column key a step names, so the destructive-change guard can answer
 * "which automations read the column you are about to delete". Conditions and
 * written values both count: losing either breaks the step.
 * @param {GraphDoc} step
 */
function columnsOf(step) {
    const keys = new Set();
    if (Array.isArray(step.where)) {
        for (const w of step.where) if (isObject(w) && typeof w.field === 'string') keys.add(w.field);
    }
    if (Array.isArray(step.sort)) {
        for (const s of step.sort) if (isObject(s) && typeof s.field === 'string') keys.add(s.field);
    }
    if (isObject(step.values)) for (const k of Object.keys(step.values)) keys.add(k);
    if (typeof step.matchColumn === 'string' && step.matchColumn) keys.add(step.matchColumn);
    return [...keys];
}

/**
 * @param {import('../core/automationModel/automationGraph').AutomationDefinition} definition an automation definition
 * @returns {Array<{datatableId, stepId, mode, columns}>}
 */
function collectDatatableUsage(definition) {
    if (!isObject(definition)) return [];
    const out = [];
    const seen = new Set();

    /**
     * @param {GraphDoc} s
     */
    const visit = (s) => {
        if (!isObject(s) || s.type !== 'datatable') return;
        if (!s.datatableId || typeof s.datatableId !== 'string') return;
        if (!s.id || seen.has(s.id)) return;
        seen.add(s.id);
        out.push({
            datatableId: s.datatableId,
            stepId: s.id,
            mode: DATATABLE_WRITE_OPS.has(s.op) ? 'write' : 'read',
            columns: columnsOf(s),
        });
    };

    walkSteps(definition.steps, visit);
    // Inline flowlets are part of the same automation and their steps run in it.
    if (isObject(definition.layers)) {
        for (const layer of Object.values(definition.layers)) {
            if (isObject(layer)) walkSteps(layer.steps, visit);
        }
    }
    return out;
}

/**
 * The distinct table ids an automation touches — for a cheap "does it use any?".
 * @param {GraphDoc} definition
 */
function datatableIdsUsed(definition) {
    return [...new Set(collectDatatableUsage(definition).map(u => u.datatableId))];
}

/**
 * Where every step sits and what it is: stepId → { ordinal, type, op }.
 *
 * `ordinal` is the 1-based run-order number of the step's TOP-LEVEL node —
 * the trigger and notes are skipped, exactly as the canvas numbers them — so a
 * datatable step buried in a loop body reports the loop's number, which is the
 * one a person can find on the canvas. `type` and `op` are the step's own.
 * Steps of inline flowlets (`definition.layers`) have no top-level position
 * and get `ordinal: null`.
 *
 * @returns {Map<string, {ordinal:number|null, type:string|null, op:string|null}>}
 */
function stepPositions(definition) {
    const out = new Map();
    if (!isObject(definition)) return out;
    const topLevel = new Map();
    for (const s of Array.isArray(definition.steps) ? definition.steps : []) {
        if (isObject(s) && s.id) topLevel.set(s.id, s);
    }
    const ordinalOf = new Map();
    let n = 0;
    for (const id of flowOrder(definition)) {
        const s = topLevel.get(id);
        if (!s || s.type === 'note') continue; // a trigger, or a note
        n += 1;
        ordinalOf.set(id, n);
    }
    const record = (s, ordinal) => {
        if (!isObject(s) || !s.id || out.has(s.id)) return;
        out.set(s.id, {
            ordinal,
            type: typeof s.type === 'string' ? s.type : null,
            op: typeof s.op === 'string' ? s.op : null,
        });
    };
    for (const s of topLevel.values()) {
        const ordinal = ordinalOf.get(s.id) ?? null;
        walkSteps([s], (inner) => record(inner, ordinal));
    }
    if (isObject(definition.layers)) {
        for (const layer of Object.values(definition.layers)) {
            if (isObject(layer)) walkSteps(layer.steps, (inner) => record(inner, null));
        }
    }
    return out;
}

module.exports = { collectDatatableUsage, datatableIdsUsed, columnsOf, flowOrder, stepPositions };

/**
 * @typedef {import('../core/automationModel/automationGraph').AutomationDefinition} AutomationDefinition
 * @typedef {import('../core/automationModel/automationGraph').AutomationStep} AutomationStep
 * @typedef {{ datatableId: string, stepId: string, mode: 'read' | 'write', columns: string[] }} DatatableUsage
 */
