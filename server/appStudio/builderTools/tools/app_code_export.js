// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_export',
    since: 5,
    description: "Export the code of this app (the files of the tree the draft pins) as one archive: a .tar.gz, base64, in `archive`. For moving the code to an editor outside Bee Flow over MCP and back with app_code_import.",
    schema: {
        "type": "object",
        "properties": {}
    },
    /**
     * @param {import('../../code/codeTools.mts').CodeToolWrap} draftWrap
     * @param {Record<string, unknown>} args
     */
    apply: (draftWrap, args) => require('../../code/codeTools.mts').exportCode(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_code.act_export', en: "Exported the code" },
};
