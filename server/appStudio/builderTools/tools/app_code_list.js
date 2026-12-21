// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_list',
    since: 4,
    description: "Locate project files and reusable components by folder or case-insensitive path search. Read up to 60 files with versions per page. Use nextOffset to continue. Pass nodeId to inspect individual parts of an editable placement, including shared and local settings. Supply partId to inspect just that part, or offset to page through 60 parts.",
    schema: {
        "type": "object",
        "properties": { "folder": { "type": "string" }, "search": { "type": "string" }, "nodeId": { "type": "string" }, "partId": { "type": "string" }, "offset": { "type": "integer" } }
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
