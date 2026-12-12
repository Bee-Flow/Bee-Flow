// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_build',
    since: 4,
    description: "Build the code of this app now and pin the build in the app (every change through the other app_code_* tools already does). The answer has build.status and the first diagnostics.",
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
