// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_screen',
    since: 5,
    description: "Make a whole screen of one code component, for a page the catalog cannot build (a planner, a custom board). Without screenId it adds a screen { name, component } that the component fills, inside the app's navigation and roles; with the screenId of a code screen it changes it. values, events, queries, vars and targets are the wiring of the component there, as on a code_component node (only the parts you pass change; null removes one). visibleToRoles limits who may open it. A code screen is never on a public page. Answers { screenId, nodeId }.",
    schema: {
        "type": "object",
        "properties": {
            "screenId": { "type": "string", "description": "A code screen to change; leave out to make one." },
            "name": { "type": "string", "description": "The screen name in the navigation." },
            "component": { "type": "string", "description": "A component declared with app_code_component." },
            "icon": { "type": "string" },
            "description": { "type": "string" },
            "showInNav": { "type": "boolean" },
            "visibleToRoles": { "type": "array", "items": { "type": "string" } },
            "values": { "type": "object" },
            "events": { "type": "object" },
            "queries": { "type": "object" },
            "vars": { "type": "object" },
            "targets": { "type": "object" }
        }
    },
    /**
     * @param {import('../../code/codeTools.mts').CodeToolWrap} draftWrap
     * @param {Record<string, unknown>} args
     */
    apply: (draftWrap, args) => require('../../code/codeTools.mts').codeScreen(draftWrap, args),
    mutating: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_code.act_screen', en: "Made a code screen" },
};
