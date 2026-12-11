// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_delete',
    since: 4,
    description: "Delete a file of the code tree. The code is built after it; a component whose entry is gone fails the build until you remove its schema with app_code_component { name, remove: true }.",
    schema: {
        "type": "object",
        "properties": {
            "path": {
                "type": "string",
                "description": "The path of the file."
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
    apply: (draftWrap, args) => require('../../code/codeTools.mts').deleteCode(draftWrap, args),
    mutating: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_code.act_delete', en: "Deleted a code file" },
};
