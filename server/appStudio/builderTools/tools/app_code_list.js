// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_list',
    since: 4,
    description: "List the code of this app: its files (path, size, version), the declared code components with their entry file, and the pinned build with its first diagnostics. Call it before reading or changing code.",
    schema: {
        "type": "object",
        "properties": {}
    },
    /**
     * @param {import('../../code/codeTools.mts').CodeToolWrap} draftWrap
     * @param {Record<string, unknown>} args
     */
    apply: (draftWrap, args) => require('../../code/codeTools.mts').listCode(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_code.act_list', en: "Listed the code files" },
};
