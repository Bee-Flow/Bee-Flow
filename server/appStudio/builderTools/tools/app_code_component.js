// @typecheck strict
'use strict';

module.exports = {
    name: 'app_code_component',
    since: 4,
    description: "Declare or change the schema of a code component (codeComponents.<Name>): label, entry (default components/<Name>/index.tsx), props (type string|int|number|boolean|enum|icon|url|markdown|stringList|binding|variable; a binding prop has bindingKinds [\"records\"] and a shape { table } or { fields }), events, vars, targets, public, phone (\"notice\" or \"hide\"). Keys you pass replace the stored ones. renameProp { from, to } renames a prop in the schema and in the values of every placed instance. remove: true deletes the schema (not the files). The schema gives the component its <Name>Props type; the code is built after the change. Place it in a signed-in section with app_add_components { parentId: \"<section id>\", components: [{ type: \"code_component\", props: { component: \"<Name>\", values: { … } } }] }. Keep existing public access unchanged.",
    schema: {
        "type": "object",
        "properties": {
            "editPart": {
                "type": "object",
                "description": "Use by itself with name for a visual change. Get nodeId and part id from app_code_list. Edit just this instance by default. Patch supports text, hidden, field, when, event, target, color, background, fontSize, weight, padding, radius, gap, align, direction, width and compact. For a typed event or target, map inputs by name to {field:'item.id'}, {field:'props.foo'} or {fixed:7}. Use value for scalar input. For add, id is the parent.",
                "properties": {
                    "nodeId": { "type": "string" }, "id": { "type": "string" },
                    "scope": { "type": "string", "enum": ["instance", "shared"] },
                    "op": { "type": "string", "enum": ["patch", "up", "down", "reset", "remove", "add"] },
                    "patch": { "type": "object" }, "tag": { "type": "string", "enum": ["span", "p", "h2", "button", "input", "div"] },
                    "text": { "type": "string" }
                },
                "required": ["nodeId", "id", "op"]
            },
            "files": require('../projectModuleSchema.mts').projectFilesSchema,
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
            "source": {
                "type": "string",
                "description": "On CREATE: the full React TSX entry. Export default function Name(props: NameProps). The name determines the generated props type. One call declares, writes and builds. A failed build saves nothing. Use its repairId for targeted edits or resubmit the corrected source and files together. Keep editable content in native JSX. Existing files are never replaced."
            },
            "props": {
                "type": "object",
                "description": "Named settings. Example: { rows: { type: 'binding', bindingKinds: ['records'], shape: { table: 'tbl_…' } } }. This gives props.rows the table row type, as an array or null."
            },
            "events": {
                "type": "object",
                "description": "Declare inputShape and resultShape as { fields: { id: 'string' } } or { type: 'number' } to type-check payloads and results. Name each event and label it with the visible action in the user's language, e.g. { save: { label: 'Save order' }, suggest: { label: 'Suggest quantities', returns: true } }. Wire their action ids when placing the component. The action sees the payload as value."
            },
            "queries": {
                "type": "object",
                "description": "Named queries, e.g. { search: { params: { q: 'string', cursor: 'cursor' }, shape: { table: 'tbl_…' } } }. Wire the actual filtered bindings on each instance."
            },
            "vars": {
                "type": "object"
            },
            "routeParams": {
                "type": "object",
                "description": "Optional route inputs by name and type (string or number). Read them with useStudio(name).useRoute()."
            },
            "targets": {
                "description": "Named destinations. Each can declare params such as { id: 'string' }.",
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
