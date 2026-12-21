// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_write',
    since: 4,
    description: "Write a whole file of the code tree (TS, TSX, CSS, JSON or supported assets), creating it or replacing it. A code component lives in components/<Name>/ with its entry index.tsx (default export: the component, typed with <Name>Props) and any helper files it imports relatively. Imports: react, @beeflow/app, @beeflow/ui, relative files, and only the libraries app_code_types lists under \"modules\"; anything else fails the build. Every write builds the code: the answer has build.status and the first diagnostics (file, line, TypeScript code). Fix them and write again until the status is \"ok\".",
    schema: {
        "type": "object",
        "properties": {
            "files": require('../projectModuleSchema.mts').projectFilesSchema,
            "path": {
                "type": "string",
                "description": "The path of the file."
            },
            "text": {
                "type": "string",
                "description": "The whole text of the file."
            },
            "version": {
                "type": "integer",
                "description": "The version you read (from app_code_read); 0 creates only. Required to replace a file in a visual project."
            }
        },
        "required": [
            "path",
            "text"
        ]
    },
    /**
     * @param {import('../../code/codeTools.mts').CodeToolWrap} draftWrap
     * @param {Record<string, unknown>} args
     */
    apply: (draftWrap, args) => require('../../code/codeTools.mts').writeCode(draftWrap, args),
    mutating: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_code.act_write', en: "Wrote a code file" },
};
