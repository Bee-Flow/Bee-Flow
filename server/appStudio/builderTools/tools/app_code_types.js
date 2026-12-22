// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_types',
    since: 4,
    description: "Show the TypeScript declarations a component is checked against: <Name>Props, its event, variable and target names, the row types of the tables its schema names, and the modules @beeflow/app and @beeflow/ui; \"modules\" lists every module the code may import on this server. Leave component out for every component.",
    schema: {
        "type": "object",
        "properties": {
            "repairId": require('../projectModuleSchema.mts').repairIdSchema,
            "component": {
                "type": "string",
                "description": "The component name."
            }
        }
    },
    /**
     * @param {import('../../code/codeTools.mts').CodeToolWrap} draftWrap
     * @param {Record<string, unknown>} args
     */
    apply: (draftWrap, args) => require('../../code/codeTools.mts').componentTypes(draftWrap, args),
    mutating: false,
    core: false,
    mcp: true,
    verb: { key: 'studio_code.act_types', en: "Showed the types of a component" },
};
