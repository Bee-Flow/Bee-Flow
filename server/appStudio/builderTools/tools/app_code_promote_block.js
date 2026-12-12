// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_promote_block',
    since: 4,
    description: "Turn a react_block into a code component: its source becomes components/<name>/index.tsx, its inputs become props (records bindings keep their table as the shape) and its events become declared events, and the node becomes a code_component with the same values and wired actions. Offer it when you meet a react_block; the build that follows tells what to type differently (the props type is <name>Props).",
    schema: {
        "type": "object",
        "properties": {
            "nodeId": {
                "type": "string",
                "description": "The id of the react_block node."
            },
            "name": {
                "type": "string",
                "description": "The PascalCase name of the new component."
            }
        },
        "required": [
            "nodeId",
            "name"
        ]
    },
    /**
     * @param {import('../../code/codeTools.mts').CodeToolWrap} draftWrap
     * @param {Record<string, unknown>} args
     */
    apply: (draftWrap, args) => require('../../code/codeTools.mts').promoteBlock(draftWrap, args),
    mutating: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_code.act_promote_block', en: "Turned a React block into a code component" },
};
