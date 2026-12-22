// @typecheck strict
'use strict';

/**
 * Additions to the SERVER side of actions: a step's guard and run_automation input formulas (version 3),
 * and a transaction's retry key (version 9). Each is optional, marked with its version, appended at the END
 * of its kind's fields in actionSpecs.js and never written into a definition that does not use it.
 *
 * `guard` sits on every server kind the way `retry` and `onError` do (stepEnvelope.js): one field object,
 * marked `envelope: true`, spread into a new field table per kind, so no base entry is edited and a step's
 * table stays "the action's table plus the envelope".
 */

const GUARD_FIELD = Object.freeze({
    type: 'formula',
    since: 3,
    envelope: true,
    description: 'Skip on false. '
        + 'The server evaluates this formula before the step. If false, empty or invalid, the step writes and sends nothing, returns null and the sequence continues. '
        + 'A browser condition can be skipped. Use a server guard such as currentUser.roleKey == "manager" or form.amount <= 500. '
        + 'It reads the roots a server step has (form, vars, item, index, value, params, currentUser, now, today), '
        + 'and screen, forms and actions only when the app sets serverScope to "wide". '
        + 'Only currentUser comes from the server: every other root is sent by the browser, so decide who may do something with currentUser, never with vars, form or actions. '
        + 'A guard covers its own step only, so each step that needs the rule carries it. '
        + 'Every server step kind takes it, the kinds added later too. '
        + 'A step inside a transaction takes no guard of its own: put it on the transaction.',
});

/** The kinds of an input mapping added after the base (`static` and `field`): { kind: since }. */
const INPUT_MAPPING_KIND_SINCE = Object.freeze({ formula: 3 });

const INPUT_MAPPING_DOC = 'Per automation input, where its value comes from: {kind:"static",value}, {kind:"field",name,formId?} or, since version 3, '
    + '{kind:"formula",expr}. A formula is worked out on the server when the automation starts, from the roots a server step has '
    + '(form, vars, item, index, value, params, currentUser, now, today), so it can send a variable, the loop item or a computed value. '
    + 'Only on a run_automation STEP of a sequence: a run_automation action on its own takes static and field.';

/**
 * Append the additions, after every other field of a kind exists.
 * @param {Record<string, any>} steps
 */
function extend(steps) {
    for (const spec of Object.values(steps)) {
        // A kind that came after version 3 brings its guard with it: the word is as new as the kind.
        if (spec.mutatesData) spec.fields = { ...spec.fields, guard: typeof spec.since === 'number' && spec.since > GUARD_FIELD.since ? { ...GUARD_FIELD, since: spec.since } : GUARD_FIELD };
    }
    steps.transaction.fields = {
        ...steps.transaction.fields,
        groupRows: {
            type: 'boolean', since: 10,
            description: 'Save complete groups of rows and a final record together. '
                + 'Use a stable idempotencyKey and one or two loops over prepared lists of 1–200 rows. Each loop has one create_record or update_record by ID. '
                + 'End with a separate create_record or update_record by ID. Empty or conflicting groups and changes over 4 MiB fail before commit.',
        },
        prepareFiles: {
            type: 'boolean', since: 10,
            description: 'Prepare private files before committing the records. '
                + 'With an idempotencyKey, start with up to two generate_document (PDF or DOCX) or generate_file (CSV or XLSX) steps. '
                + 'Give each a resultVar. Save every descriptor in a file field using create_record or update_record by ID. '
                + 'All record changes and file references commit together after upload and scanning. Signed-in users only.',
        },
        idempotencyKey: {
            type: 'binding', since: 9,
            description: 'Retry key. Use a unique value per submission and transaction (1–200 characters). Keep it on retries. '
                + 'After commit, reuse by the same app, viewer and action stops with transaction_duplicate before any writes or triggers.',
        },
    };
    // The mapping is a map of entries, not an enum: `values` names the kinds of an entry so the mark has
    // something to point at, and the base copy of the field keeps the two base kinds. The STEP only: a
    // bare run_automation action has no server scope to work a formula out in.
    steps.run_automation.fields = {
        ...steps.run_automation.fields,
        inputMapping: {
            ...steps.run_automation.fields.inputMapping,
            values: ['static', 'field', ...Object.keys(INPUT_MAPPING_KIND_SINCE)],
            valuesSince: { ...INPUT_MAPPING_KIND_SINCE },
            description: INPUT_MAPPING_DOC,
        },
    };
}

module.exports = { extend, INPUT_MAPPING_KIND_SINCE };
