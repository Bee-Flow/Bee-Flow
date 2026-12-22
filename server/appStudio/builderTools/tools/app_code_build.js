// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_build',
    since: 4,
    description: "Rebuild the active project. Every source change already builds automatically. A green rebuild does not apply or repair a rejected proposal. Use its repairId with app_code_read and app_code_edit.",
    schema: {
        "type": "object",
        "properties": {}
    },
    /**
     * @param {import('../../code/codeTools.mts').CodeToolWrap} draftWrap
     * @param {Record<string, unknown>} args
     */
    apply: (draftWrap, args) => require('../../code/codeTools.mts').buildCode(draftWrap, args),
    mutating: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_code.act_build', en: "Built the code" },
};
