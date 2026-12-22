// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_edit',
    since: 4,
    description: "Read with app_code_read first. Pass path, version and edits using original line numbers. Keep existing data-bf-part values. A repairId edits one rejected file and rebuilds the whole proposal with its original related files. Otherwise include related changes in files.",
    schema: {
        "type": "object",
        "properties": {
            "repairId": require('../projectModuleSchema.mts').repairIdSchema,
            "files": require('../projectModuleSchema.mts').projectFilesSchema,
            "path": {
                "type": "string",
                "description": "The path of the file."
            },
            "edits": {
                "type": "array",
                "description": "Use {startLine,endLine,replace} against the original version. To insert before N set startLine=N,endLine=N-1. Alternatively use only exact unique {find,replace} pairs.",
                "items": {
                    "type": "object",
                    "properties": {
                        "startLine": { "type": "integer", "minimum": 1 },
                        "endLine": { "type": "integer", "minimum": 0 },
                        "find": {
                            "type": "string"
                        },
                        "replace": {
                            "type": "string"
                        }
                    },
                    "required": [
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
