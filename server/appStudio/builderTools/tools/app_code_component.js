// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_component',
    since: 4,
    description: "Declare or change the schema of a code component (codeComponents.<Name>): label, entry (default components/<Name>/index.tsx), props (type string|int|number|boolean|enum|icon|url|markdown|stringList|binding|variable; a binding prop has bindingKinds [\"records\"] and a shape { table } or { fields }), events, vars, targets, public, phone (\"notice\" or \"hide\"). Keys you pass replace the stored ones. renameProp { from, to } renames a prop in the schema and in the values of every placed instance. remove: true deletes the schema (not the files). The schema gives the component its <Name>Props type; the code is built after the change. Place it with app_add_components { type: \"code_component\", props: { component: \"<Name>\", values: { … } } }.",
    schema: {
        "type": "object",
        "properties": {
            "name": {
                "type": "string",
                "description": "PascalCase name."
            },
            "label": {
                "type": "string"
            },
            "description": {
                "type": "string"
            },
            "entry": {
                "type": "string"
            },
            "props": {
                "type": "object"
            },
            "events": {
                "type": "object"
            },
            "vars": {
                "type": "object"
            },
            "targets": {
                "type": "object"
            },
            "public": {
                "type": "boolean"
            },
            "phone": {
                "type": "string"
            },
            "renameProp": {
                "type": "object",
                "properties": {
                    "from": {
                        "type": "string"
                    },
                    "to": {
                        "type": "string"
                    }
                },
                "required": [
                    "from",
                    "to"
                ]
            },
            "remove": {
                "type": "boolean"
            }
        },
        "required": [
            "name"
        ]
    },
    /**
     * @param {import('../../code/codeTools.mts').CodeToolWrap} draftWrap
     * @param {Record<string, unknown>} args
     */
    apply: (draftWrap, args) => require('../../code/codeTools.mts').declareComponent(draftWrap, args),
    mutating: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_code.act_component', en: "Declared a code component" },
};
