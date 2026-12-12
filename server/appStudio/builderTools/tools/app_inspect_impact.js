// @typecheck strict
'use strict';
// What the check before publication would say about the draft now (appStudio/goLive/inspect.mts).
module.exports = {
    name: 'app_inspect_impact',
    since: 3,
    description: 'Show what changes since the last publication and what the check before publication would say about it, without running or writing anything: the verdict sentence, "what changes" (definition, data model, type changes with every screen and formula that reads the field), the access lines per role (weaker ones need a person\'s acknowledgement), names that disappear (they need a reason), the tests the change touches, and the policy (off | warn | block). Call it before you change access, remove a table, field, screen or action, or change a field type, and tell the user what will need their acknowledgement.',
    schema: { type: 'object', properties: {} },
    apply: (/** @type {unknown} */ draftWrap, /** @type {unknown} */ args) => require('../../goLive/inspect.mts').inspectImpact(draftWrap, args),
    mutating: false,
    core: false,
    mcp: false,
    verb: { key: 'studio_tests.act_inspect_impact', en: 'Checked what changes' },
};
