// @typecheck strict
'use strict';

/**
 * The shape of a sequence's result (schema version 4). App code reads an action's result only
 * through an event declared `returns: true`, and only when the action says what that result is:
 * the validator refuses the wiring otherwise (validate/codeCapabilityChecks.mts). Optional, marked
 * `since: 4`, appended at the END of the sequence's fields and never written into a definition
 * that does not use it.
 *
 *   resultShape: { fields: { <name>: 'string' | 'number' | 'boolean' | 'date' | 'json' | 'string[]' } }
 *              | { type: 'string' | 'number' | 'boolean' | 'date' | 'json' | 'string[]' }
 */

const RESULT_SHAPE = {
    inputShape: {
        type: 'resultShape', since: 9,
        description: 'Optional contract for the value passed to this sequence. Use { fields: { key: "string" } } or { type: "number" }. Invalid values are rejected before the first step.',
    },
    resultShape: {
        type: 'resultShape', since: 4,
        description: 'The shape of the result this action hands back to app code. '
            + 'It is the last server result, or what a return step gives: { "fields": { "<name>": "string" | "number" | "boolean" | "date" | "json" | "string[]" } } for an object, or { "type": "<one of those>" } for one value. '
            + 'Needed when an event of a code component declared with returns: true runs this action: the code reads only a result of a declared shape.',
    },
};

/**
 * Append the field to the sequence action, after every other field of it exists.
 * @param {Record<string, any>} actions
 */
function extend(actions) {
    Object.assign(actions.sequence.fields, RESULT_SHAPE);
}

module.exports = { extend };
