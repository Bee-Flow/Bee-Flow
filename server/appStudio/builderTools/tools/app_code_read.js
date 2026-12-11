// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_read',
    since: 4,
    description: "Read one file of the code tree, numbered by line (at most 400 lines per call; from and to pick a range). The answer carries the file version: pass it to app_code_edit or app_code_write to change exactly what you read.",
    schema: {
        "type": "object",
        "properties": {
            "path": {
                "type": "string",
                "description": "The path, such as components/OrderTimeline/index.tsx."
            },
            "from": {
                "type": "integer",
                "description": "First line (1-based)."
            },
            "to": {
                "type": "integer",
                "description": "Last line."
            }
        },
        "required": [
            "path"
        ]
    },
    /**
     * @param {import('../../code/codeTools.mts').CodeToolWrap} draftWrap
     * @param {Record<string, unknown>} args
     */
    apply: (draftWrap, args) => require('../../code/codeTools.mts').readCode(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_code.act_read', en: "Read a code file" },
};
