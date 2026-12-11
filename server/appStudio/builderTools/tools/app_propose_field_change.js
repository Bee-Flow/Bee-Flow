// @typecheck strict
'use strict';
// A change of a field the live version reads (type, required, unique, a new stored rule) through
// its change route instead of in place. Logic in ../fieldChangeTool.mts.
module.exports = {
    name: 'app_propose_field_change',
    since: 3,
    description: 'Change a field of a table that the LIVE (published) version of the app reads: a new type, required, unique, or a new stored rule. '
        + 'Such a change in place is refused when the app is checked before a save (code live_field_rule, with this route offered), because the live version would break. '
        + 'The route: (1) a new field with the new type is added next to the old one, with a rule that keeps it current from the old one on every write; (2) a job fills it for the rows the table holds; '
        + '(3) once filled, the draft reads and writes the new field; (4) the owner publishes; (5) after the watch of that version is green the rule and the old field go (its values stay in a restore point). '
        + 'By default this tool only PROPOSES: it writes nothing and answers the steps with their counts { counts: { rows, values, wontFit, places }, liveReads, busy, steps: [{ key, text }], awaitingApproval: true }. '
        + 'Show the person the steps and counts; when they agree, call again with the same arguments and start: true, which waits for their confirmation and then starts steps 1 and 2 (answer { started, changeId, jobId }). '
        + 'Over MCP start: true is refused: a person starts the change in the table panel of the app editor. '
        + 'Steps 3 to 5 are the owner\'s, in the table panel. The route does not start while a job or sync runs on the table. Only the app owner can use this.',
    schema: {
        type: 'object',
        properties: {
            tableId: { type: 'string', description: 'The tbl_… id of the table (app_get_data_model lists them).' },
            fieldId: { type: 'string', description: 'The fld_… id of the field that changes.' },
            change: {
                type: 'object',
                description: 'What changes. At least one of type, required, unique, computed.',
                properties: {
                    type: { type: 'string', description: 'The new field type (text, number, date, datetime, bool, select, multiselect, richtext).' },
                    required: { type: 'boolean', description: 'The new field is required (given at the finish).' },
                    unique: { type: 'boolean', description: 'The new field is unique (given at the finish).' },
                    computed: { type: 'object', description: 'A new stored rule: { expr, stored }.', properties: { expr: { type: 'string' }, stored: { type: 'boolean' } }, required: ['expr'] },
                    key: { type: 'string', description: 'The key of the new field (default <old key>_new).' },
                    name: { type: 'string', description: 'The name of the new field.' },
                },
            },
            start: { type: 'boolean', description: 'true: start the route (after the person agreed to the proposal). Default false: propose only.' },
        },
        required: ['tableId', 'fieldId', 'change'],
    },
    apply: (/** @type {Record<string, unknown>} */ draftWrap, /** @type {Record<string, unknown>} */ args) => require('../fieldChangeTool.mts').applyProposeFieldChange(draftWrap, args),
    mutating: true,
    dataModel: true,
    // It saves the data model through the route (with its own version check) and never the definition.
    rowsOnly: true,
    rebaseExempt: 'rows',
    core: false,
    mcp: true,
    verb: { key: 'studio_tests.act_propose_field_change', en: 'Proposed a field change' },
};
