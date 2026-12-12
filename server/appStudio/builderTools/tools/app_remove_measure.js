// @typecheck strict
'use strict';
// Remove a measure nothing reads any more (builderTools/measureTools.mts).
module.exports = {
    name: 'app_remove_measure',
    since: 4,
    description: 'Remove a measure from the data model, by its id or key. Refused, with the places listed, while a calculation, a component or a step still reads it: change or remove those first.',
    schema: {
        type: 'object',
        properties: { measure: { type: 'string', description: 'The id (msr_…) or key of the measure.' } },
        required: ['measure'],
    },
    apply: (/** @type {Parameters<typeof import('../measureTools.mts').applyRemoveMeasure>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../measureTools.mts').applyRemoveMeasure(draftWrap, args),
    mutating: true,
    dataModel: true,
    // Its save passes the same removal to persistDataModel as the rebase (measureTools.mts).
    rebase: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_measures.act_remove_measure', en: 'Removed a measure' },
};
