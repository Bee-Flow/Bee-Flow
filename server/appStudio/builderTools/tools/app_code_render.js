// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_render',
    since: 5,
    description: "Draw one code component on its own, from the green build, with the values you give and a fake broker, and see it as an image. values: per prop a value of its declared type (a binding prop takes a list of rows). mocks: { queries: { <name>: rows }, events: { <name>: result }, vars: { <name>: value } }, the answers its calls get. Nothing is read from the app or sent anywhere. Test buttons, fields and visible results using journey. The answer lists the calls it made and any error while drawing. Keep what you checked as a component test: app_upsert_test { kind: \"component\" }.",
    schema: {
        "type": "object",
        "properties": {
            "nodeId": { "type": "string", "description": "Use this placement's local visual settings." },
            "component": { "type": "string", "description": "A component declared with app_code_component." },
            "values": { "type": "object" },
            "mocks": {
                "type": "object",
                "properties": { "queries": { "type": "object" }, "events": { "type": "object" }, "vars": { "type": "object" } }
            },
            ...require('../componentJourneySchema.mts').componentJourneyFields,
        },
        "required": ["component"]
    },
    /**
     * @param {import('../../code/codeTools.mts').CodeToolWrap} draftWrap
     * @param {Record<string, unknown>} args
     */
    apply: (draftWrap, args) => require('../../code/codeTools.mts').renderComponent(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_code.act_render', en: "Drew a code component" },
};
