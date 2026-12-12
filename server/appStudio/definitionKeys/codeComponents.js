// @typecheck strict
'use strict';

/**
 * codeComponents: the schema of each code component of the app (props, events, queries,
 * variables, targets, public, phone). The code is in the app's code tree; an instance on a screen
 * is a `code_component` node that names one of these. Cleaning: code/codeComponents.mts; the
 * instance checks: validate/codeComponentChecks.mts.
 */

/**
 * @param {unknown} value
 * @param {(code: string, path: string, message: string) => void} push
 */
const canon = (value, push) => require('../code/codeComponents.mts').canonCodeComponents(value, push);

module.exports = {
    key: 'codeComponents',
    since: 4,
    canon,
    public: false,
    shape: '{ <Name>: { label, entry, props, events, queries?, vars, targets, public, phone } }',
    description: 'The schema of each code component the app declares. It is set with app_code_component. '
        + 'Each entry names its entry file and its props, events, variables and targets; a code_component node places one on a screen.',
};
