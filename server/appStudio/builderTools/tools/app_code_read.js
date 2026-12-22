// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_read',
    since: 4,
    description: "Read one file with numbered lines (at most 400 per call, use from and to for a range). Pass the returned version to app_code_edit or app_code_write. With repairId, the version is valid only for app_code_edit with the same repairId and path.",
    schema: {
        "type": "object",
        "properties": {
            "repairId": require('../projectModuleSchema.mts').repairIdSchema,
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
