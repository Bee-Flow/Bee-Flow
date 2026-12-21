// @typecheck strict
'use strict';
// Part 3 of the TOOL_SCHEMAS array (split out of schemas.js; order is preserved there).

const { BASE_FIELD_TYPES: FIELD_TYPES } = require('../../core/dataEngine/dataModel/vocabularySince'); // descriptions name the base words
const { INSPECT_CATALOG_MAX_COMPONENTS, INSPECT_CATALOG_MAX_STEPS, MAX_GET_ACTIONS } = require('./schemaFragments');
const { inspectExtensionProps } = require('./schemaTiers.mts');

/** @type {Array<{ type: string, function: { name: string, description: string, parameters: object } }>} */
const TOOL_SCHEMAS_PART_3 = [
    {
        type: 'function',
        function: {
            name: 'app_get_node',
            description: 'Read the FULL content of components by id (read-only): props with bindings and filters, style, computed, visibleWhen, enabledWhen, events and the ids of their children, untruncated. app_get_draft cuts long texts with "…" and leaves props out; use this before you edit an existing text, filter or binding with app_update_component, so you change it from what is really there. Unknown ids are listed in `unknownIds`, not thrown.',
            parameters: {
                type: 'object',
                properties: {
                    ids: { type: 'array', maxItems: 40, items: { type: 'string' }, description: 'Component ids to read (cmp_…), at most 40 per call.' },
                },
                required: ['ids'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'app_get_action',
            description: `Read the FULL stored definition of actions by id (read-only, never changes the app): the draft that app_set_action writes, with every nested step, prompt, schema, binding, contextSource and switch case, untruncated. app_get_draft only lists actions compactly; read the real definition before you replace one. 1-${MAX_GET_ACTIONS} ids per call. Unknown ids are listed in \`unknownIds\`, not thrown. Values that look like secrets (secret-named keys, URL credentials) come back as "[redacted]": never write that placeholder back.`,
            parameters: {
                type: 'object',
                properties: {
                    ids: { type: 'array', minItems: 1, maxItems: MAX_GET_ACTIONS, items: { type: 'string' }, description: `Action ids to read (act_…), 1-${MAX_GET_ACTIONS} per call.` },
                },
                required: ['ids'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'app_find_nodes',
            description: 'Search the draft for the nodes that match a query instead of reading the whole tree: by component type, by the table an action or binding touches, by an action id, or by a variable name. Returns each hit with its id, type, screen and path. Use it to answer "where is this used" and "what breaks if I remove this" — deleting a table or renaming a variable without checking is how a draft ends up with dangling references.',
            parameters: {
                type: 'object',
                properties: {
                    componentType: { type: 'string', description: 'Component type to find, e.g. "chart" or "data_grid".' },
                    tableId: { type: 'string', description: 'Find components bound to this table and actions that read or write it (tbl_…).' },
                    actionId: { type: 'string', description: 'Find what uses this action (act_…): components whose events run it, data_grid rowActions / toolbarActions / bulkActions / column actionId / addRowActionId and repeater itemActions, components that read its result (actionResult binding), and other actions that reference it. With no screenId, no hit besides the action itself means it is unreachable; a screenId limits the search to one screen and proves nothing.' },
                    variable: { type: 'string', description: 'Find components and actions that read or write this variable name.' },
                    screenId: { type: 'string', description: 'Limit the search to one screen (scr_…).' },
                },
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'app_list_automations',
            description: 'List the automations (automations) the app owner can wire into run_automation actions: id, title, description, active state, trigger kind, and — for agent_call automations — the input parameter names to map via inputMapping. Returns at most 30 by default.',
            parameters: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Only automations whose title or description contains this text (case-insensitive).' },
                    limit: { type: 'integer', description: 'Max automations to return (default 30, max 100).' },
                },
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'app_inspect_automation',
            description: 'Inspect ONE automation in detail: its trigger and, for agent_call automations, the full input parameter schema — so the inputMapping you write matches the automation\'s real parameter names.',
            parameters: {
                type: 'object',
                properties: { automationId: { type: 'string' } },
                required: ['automationId'],
            },
        },
    },
    // ── Plan-first UX, phased generation & templates ───────────────
    {
        type: 'function',
        function: {
            name: 'app_propose_plan',
            description: 'Present an editable BUILD PLAN to the user and PAUSE for their approval — use this instead of building directly when the ask implies a NEW app with two or more screens OR any data model, or a redesign of existing screens (then list the regrouping as each screen\'s `moves`). The plan lists the tables, roles, screens, datasets, actions and the phases you will build in. The turn ends after you propose: the user reviews/edits the plan in the chat and approves it, and only THEN do you build. Do not call any other tool in the same turn as app_propose_plan. Small asks (a single screen, an edit, a fix) skip planning and build directly.',
            parameters: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: 'Short app title.' },
                    summary: { type: 'string', description: 'One-paragraph summary of what the app does (max 400 chars).' },
                    tables: {
                        type: 'array',
                        description: 'The data tables you will create.',
                        items: {
                            type: 'object',
                            properties: {
                                key: { type: 'string', description: 'Snake_case table key (e.g. "tasks").' },
                                name: { type: 'string', description: 'Human table name.' },
                                fields: {
                                    type: 'array',
                                    description: 'Planned fields.',
                                    items: {
                                        type: 'object',
                                        properties: {
                                            key: { type: 'string' },
                                            type: { type: 'string', description: `A field type (${FIELD_TYPES.join(', ')}).` },
                                            options: { type: 'array', items: { type: 'string' }, description: 'select/multiselect option values.' },
                                            relationTo: { type: 'string', description: 'For a relation field: the key of the table it points at.' },
                                        },
                                        required: ['key', 'type'],
                                    },
                                },
                                seedCount: { type: 'number', description: 'How many sample rows you plan to seed (0-50).' },
                            },
                            required: ['key', 'name', 'fields'],
                        },
                    },
                    roles: {
                        type: 'array',
                        description: 'The roles the app defines.',
                        items: {
                            type: 'object',
                            properties: { key: { type: 'string' }, label: { type: 'string' } },
                            required: ['key', 'label'],
                        },
                    },
                    screens: {
                        type: 'array',
                        description: 'The screens (pages) you will build.',
                        items: {
                            type: 'object',
                            properties: {
                                name: { type: 'string' },
                                icon: { type: 'string', description: 'Lucide icon name.' },
                                purpose: { type: 'string', description: 'What the screen is for (max 200 chars).' },
                                contents: { type: 'array', items: { type: 'string' }, description: 'Bullet list of the key components/areas on the screen.' },
                                forRoles: { type: 'array', items: { type: 'string' }, description: 'Role keys this screen is scoped to (omit for everyone).' },
                                moves: {
                                    type: 'array',
                                    description: 'Redesign of an EXISTING screen only: how its parts regroup, one entry per move, in the user\'s words (what is where now → where it goes).',
                                    items: {
                                        type: 'object',
                                        properties: {
                                            from: { type: 'string', description: 'What and where it is now, e.g. "Search field and three filters, loose at the top".' },
                                            to: { type: 'string', description: 'Where it goes, e.g. "One Filters card above the list, full width".' },
                                        },
                                        required: ['from', 'to'],
                                    },
                                },
                            },
                            required: ['name', 'purpose', 'contents'],
                        },
                    },
                    datasets: {
                        type: 'array',
                        description: 'Saved aggregations for charts/stats.',
                        items: {
                            type: 'object',
                            properties: {
                                name: { type: 'string' },
                                tableKey: { type: 'string', description: 'The source table key.' },
                                purpose: { type: 'string' },
                            },
                            required: ['name', 'tableKey'],
                        },
                    },
                    actions: {
                        type: 'array',
                        description: 'The behaviours (create/update records, run automations, navigate, …).',
                        items: {
                            type: 'object',
                            properties: {
                                name: { type: 'string' },
                                kind: { type: 'string' },
                                description: { type: 'string' },
                            },
                            required: ['name', 'kind'],
                        },
                    },
                    phases: {
                        type: 'array',
                        description: 'The ordered phases you will build in (data → screens → wiring → polish). A checkpoint is saved at each phase boundary so the user can revert.',
                        items: {
                            type: 'object',
                            properties: {
                                label: { type: 'string' },
                                covers: { type: 'array', items: { type: 'string' }, description: 'What this phase delivers.' },
                            },
                            required: ['label'],
                        },
                    },
                    openQuestions: { type: 'array', items: { type: 'string' }, description: 'Anything you need the user to confirm before building.' },
                    imageNotes: { type: 'string', description: 'When the user attached a picture: what it shows (the example they want, or the problem they point at) and what in it the plan answers, in one or two sentences (max 400 chars). The picture is not sent again after approval; this is what the build reads instead.' },
                    baseTemplateId: { type: 'string', description: 'When a starter template matches the ask, its id — it will be applied first on approval (call app_list_templates to discover ids).' },
                    design: {
                        type: 'object',
                        description: 'The LOOK you will build, shown to the user in the plan so they approve it with the rest. Decide it from the ask (who uses the app, where, for what), not from habit. Every key is a value app_set_theme takes.',
                        properties: {
                            direction: { type: 'string', description: 'One sentence a person would recognise the app by (max 200 chars), e.g. "A calm, dense register for people who live in it all day".' },
                            preset: { type: 'string', description: 'The app_set_theme preset you start from, or "custom" when none fits.' },
                            primary: { type: 'string', description: 'Primary colour, #rrggbb.' },
                            font: { type: 'string', description: 'The typeface (an app_set_theme font).' },
                            navStyle: { type: 'string', description: 'tabs, sidebar, rail or mega.' },
                            surface: { type: 'string', description: 'hairline, flat, soft or elevated.' },
                            signatureMoves: { type: 'array', items: { type: 'string' }, description: 'Up to three concrete design moves that make THIS app its own (max 140 chars each), e.g. "One double-width gradient tile for the headline number".' },
                        },
                        required: ['direction'],
                    },
                },
                required: ['title', 'summary', 'screens'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'app_mark_phase',
            description: 'Announce that you are starting a build phase (from the approved plan). Zero-cost: it emits progress to the user AND saves a checkpoint the user can revert to. Call it once at the start of each phase.',
            parameters: {
                type: 'object',
                properties: {
                    index: { type: 'number', description: '0-based phase index (matches the approved plan\'s phases order).' },
                    label: { type: 'string', description: 'The phase label (e.g. "Data model", "Screens", "Wiring").' },
                },
                required: ['index', 'label'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'app_list_templates',
            description: 'List the starter templates you can install as a data-backed starting point (id, name, description, screen and table counts). Match one to the ask, then app_apply_template it on a fresh draft and customise from there.',
            parameters: { type: 'object', properties: {} },
        },
    },
    {
        type: 'function',
        function: {
            name: 'app_apply_template',
            description: 'Install a starter template as the foundation of the app — deep-copies its screens, creates its tables, seeds sample rows and datasets in one step. VALID ONLY on a fresh, untouched draft (one empty screen, nothing built yet); on a draft you have already started building it is refused. After applying, customise with the normal tools.',
            parameters: {
                type: 'object',
                properties: {
                    templateId: { type: 'string', description: 'The template id from app_list_templates.' },
                },
                required: ['templateId'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'app_save_as_template',
            description: 'Save THIS app as a reusable template that anyone in the organisation can start a new app from (the inverse of app_apply_template). Captures the screens, actions and data model. Automation ids are cleared and file values, system columns and relations to rows that were not captured are stripped, so the template installs clean elsewhere. Refused while the app still has validation errors. Pass the same templateId again later to save a NEW VERSION over an existing template.',
            parameters: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: 'Template name as it appears in the gallery (max 80 chars).' },
                    description: { type: 'string', description: 'One or two sentences on what an app made from this does.' },
                    category: { type: 'string', description: 'Gallery grouping, e.g. "Sales" or "Compliance". Defaults to "Van je team".' },
                    icon: { type: 'string', description: 'Lucide icon name, e.g. "ClipboardList". Defaults to the app\'s own icon.' },
                    tags: { type: 'array', items: { type: 'string' }, description: 'Up to 8 short search tags.' },
                    seedTables: {
                        type: 'array',
                        items: { type: 'string' },
                        description: 'Table IDS (tbl_…) whose rows to ship WITH the template, up to 100 rows each. Use this ONLY for vocabulary the app needs to work — option lists, material lists, column maps. Never name a table holding customer records, e-mail bodies or personal data: those rows would be copied into every app installed from this template. Default: no rows at all.',
                    },
                    withTests: { type: 'boolean', description: 'Ship the app\'s saved tests with the template too. Their test values and expected outcomes can hold values read from the app\'s rows, so pass true ONLY when the person asks for the tests to travel. Default: false, no tests.' },
                    templateId: { type: 'string', description: 'Optional: the utpl_… id of a template YOU created, to replace with a new version instead of creating a second one.' },
                },
                required: ['title'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'app_inspect_catalog',
            description: 'Full props/style of named component types and full field lists of named step kinds — the one-line catalog is a summary. Ask for everything you will use in ONE call, before adding them. Read-only.',
            parameters: {
                type: 'object',
                properties: {
                    components: { type: 'array', items: { type: 'string' }, description: `Component types to expand (max ${INSPECT_CATALOG_MAX_COMPONENTS}), e.g. ["data_grid", "kanban"].` },
                    steps: { type: 'array', items: { type: 'string' }, description: `Step kinds to expand (max ${INSPECT_CATALOG_MAX_STEPS}), e.g. ["request_approval", "send_email"].` },
                    ...inspectExtensionProps(), // extension items by name or family: only while the catalogue has any
                },
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'app_finalize',
            description: 'Finish the build: canonicalize + validate the draft and persist it. Only succeeds when the definition has NO validation errors — otherwise the structured errors come back for you to fix first. Finish with a summary for the person, only when done.',
            parameters: { type: 'object', properties: {
                summary: { type: 'string', maxLength: 420, description: 'One or two short sentences in the user’s language. What changed in the draft, where to try it, and any limitation. No code, technical steps or claims of publication.' },
            } },
        },
    },
];

module.exports = { TOOL_SCHEMAS_PART_3 };
