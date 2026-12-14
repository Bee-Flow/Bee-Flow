// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_import',
    since: 5,
    description: "Replace the code of this app with the files of an archive (a .tar.gz, base64, as app_code_export gives it): files it does not hold are removed, each file is written as an import, and the code is built again and pinned. The answer carries the build; fix its diagnostics like after app_code_write.",
    schema: {
        "type": "object",
        "properties": {
            "archive": { "type": "string", "description": "The .tar.gz of the code files, base64." }
        },
        "required": ["archive"]
    },
    /**
     * @param {import('../../code/codeTools.mts').CodeToolWrap} draftWrap
     * @param {Record<string, unknown>} args
     */
    apply: (draftWrap, args) => require('../../code/codeTools.mts').importCode(draftWrap, args),
    mutating: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_code.act_import', en: "Imported the code" },
};
