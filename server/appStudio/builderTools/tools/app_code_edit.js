// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_edit',
    since: 4,
    description: "Change a file of the code tree by exact find/replace pairs (each find must occur once), instead of sending it whole. Read the file with app_code_read first and pass its version. The code is built after the change; the answer has build.status and the first diagnostics.",
    schema: {
        "type": "object",
        "properties": {
            "path": {
                "type": "string",
                "description": "The path of the file."
            },
            "edits": {
                "type": "array",
                "description": "Exact find/replace pairs, applied in order.",
                "items": {
                    "type": "object",
                    "properties": {
                        "find": {
                            "type": "string"
                        },
                        "replace": {
                            "type": "string"
                        }
                    },
                    "required": [
                        "find",
                        "replace"
                    ]
                }
            },
            "version": {
                "type": "integer",
                "description": "The version you read; a newer file refuses the change."
            }
        },
        "required": [
            "path",
            "edits"
        ]
    },
    /**
     * @param {import('../../code/codeTools.mts').CodeToolWrap} draftWrap
     * @param {Record<string, unknown>} args
     */
    apply: (draftWrap, args) => require('../../code/codeTools.mts').editCode(draftWrap, args),
    mutating: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_code.act_edit', en: "Changed a code file" },
};
