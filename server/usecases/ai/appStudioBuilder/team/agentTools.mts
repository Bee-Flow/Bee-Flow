/**
 * Which builder tools an agent of a team run is offered and may call, per kind of agent.
 *
 * Allow lists on purpose: a builder tool added later is on no agent's menu until it is listed
 * here, so a new way to write never slips past the ownership of a run. What a list allows is
 * still checked per call: a definition tool by the parts its change touched (./ownership.mts),
 * a data, code or test tool by the claim the agent must hold.
 *
 *   coordinator  reads, every definition tool, and the plan tool
 *   data         reads and the data model tools
 *   code         reads and the code tools
 *   build        reads and the tools that fill a screen and write its actions
 *   tests        reads and the test tools
 *
 * Not on any agent's menu: publishing and finalizing (the run does that once, at the end),
 * triggers, sources, mailbox hooks, templates, screenshots (an agent's work is not stored until
 * its part is finished, so there is nothing to render yet) and the plan-first tools.
 *
 * Pure: no database, no I/O.
 */

import { CODE_CLAIM, MODEL_CLAIM, TESTS_CLAIM } from './ownership.mts';
import type { Claim } from './ownership.mts';
import { PLAN_TOOL, PLAN_TOOL_NAME } from './teamPlan.mts';
import type { AgentKind } from './teamPlan.mts';

export const ASK_COORDINATOR = 'app_ask_coordinator';

export const ASK_COORDINATOR_TOOL = {
    type: 'function',
    function: {
        name: ASK_COORDINATOR,
        description: 'Tell the coordinator that the app needs something outside your own part: a field or table that is missing, a change on a screen of another agent, a new screen, a setting of the app. Say what is needed and why in one or two sentences. The coordinator handles it after the agents are done; you do not wait for it: go on with your own part and build on what the contract promises.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            required: ['need'],
            properties: {
                need: { type: 'string', description: 'What is needed and why.' },
                part: { type: 'string', description: 'The screen, action, table or file it is about, when you know it.' },
                about: { type: 'string', enum: ['data', 'code', 'tests'], description: 'Set it when the need is for the data model (a table, a field, rows), for a code component, or for the tests: the agent that owns that part then handles it. Leave it out for anything else.' },
            },
        },
    },
} as const;

/** What a request to the coordinator may be about, and the claim whose owner then handles it. */
export const ABOUT_CLAIMS: Readonly<Record<string, Claim>> = Object.freeze({ data: MODEL_CLAIM, code: CODE_CLAIM, tests: TESTS_CLAIM });

/** Tools that only read: every agent has them. */
export const READ_TOOLS: ReadonlySet<string> = new Set([
    'app_get_draft', 'app_get_node', 'app_get_action', 'app_find_nodes', 'app_inspect_catalog',
    'app_get_data_model', 'app_query_data', 'app_query_measures', 'app_preview_analysis', 'app_list_connectors', 'app_list_documents',
    'app_search_documents', 'app_read_document', 'app_list_assets', 'app_list_automations', 'app_inspect_automation',
    'app_inspect_impact', 'app_dry_run', 'app_code_list', 'app_code_read', 'app_code_types', 'app_list_tests', 'app_list_business_rules',
    // The agent's own checklist: it changes nothing in the app.
    'app_set_plan',
]);

/** Tools that fill a screen and write its actions: checked by the parts their change touched. */
export const SCREEN_TOOLS: ReadonlySet<string> = new Set([
    'app_update_screen', 'app_code_screen', 'app_add_section', 'app_update_section', 'app_move_section', 'app_remove_section',
    'app_add_components', 'app_update_component', 'app_move_node', 'app_remove_node', 'app_wrap_nodes', 'app_unwrap_node',
    'app_set_action', 'app_add_analysis', 'app_remove_action', 'app_bind_action', 'app_update_step', 'app_edit_block', 'app_edit_react_block',
]);

/** Tools that change the app's own settings or its list of screens: the coordinator's. */
export const APP_TOOLS: ReadonlySet<string> = new Set([
    'app_set_meta', 'app_set_theme', 'app_set_nav_groups', 'app_set_shell', 'app_set_variables', 'app_set_public_access',
    'app_add_screen', 'app_remove_screen', 'app_reorder_screens',
]);

/** Tools that write the data model, its rows or datasets: for the holder of `model:*`. */
export const MODEL_TOOLS: ReadonlySet<string> = new Set([
    'app_upsert_table', 'app_link_datatable', 'app_remove_table', 'app_set_roles', 'app_seed_records', 'app_update_records',
    'app_upsert_dataset', 'app_remove_dataset', 'app_upsert_measure', 'app_remove_measure', 'app_upsert_measure_dataset', 'app_set_calendar', 'app_business_rules',
]);

/** Tools that write code files, declare a code component or build: for the holder of `code:*`. */
export const CODE_TOOLS: ReadonlySet<string> = new Set([
    'app_code_write', 'app_code_edit', 'app_code_delete', 'app_code_component', 'app_code_build', 'app_code_promote_block',
]);

/** Tools that write or run tests: for the holder of `tests:*`. */
export const TEST_TOOLS: ReadonlySet<string> = new Set(['app_upsert_test', 'app_save_test', 'app_run_tests', 'app_run_action']);

const union = (...sets: ReadonlySet<string>[]): ReadonlySet<string> => new Set(sets.flatMap((s) => [...s]));

const MENUS: Readonly<Record<AgentKind, ReadonlySet<string>>> = Object.freeze({
    coordinator: union(READ_TOOLS, SCREEN_TOOLS, APP_TOOLS),
    data: union(READ_TOOLS, MODEL_TOOLS),
    code: union(READ_TOOLS, CODE_TOOLS),
    build: union(READ_TOOLS, SCREEN_TOOLS),
    tests: union(READ_TOOLS, TEST_TOOLS),
});

/** Every builder tool a team run can call, for the check that each name is a real tool. */
export const TEAM_TOOL_NAMES: ReadonlySet<string> = union(READ_TOOLS, SCREEN_TOOLS, APP_TOOLS, MODEL_TOOLS, CODE_TOOLS, TEST_TOOLS);

/** The claim a tool needs before it runs; null for a read and for a definition tool (checked by its change). */
export function claimNeeded(name: string): Claim | null {
    if (MODEL_TOOLS.has(name)) return MODEL_CLAIM;
    if (CODE_TOOLS.has(name)) return CODE_CLAIM;
    if (TEST_TOOLS.has(name)) return TESTS_CLAIM;
    return null;
}

/** Whether a call of `name` changes the definition and is checked by the parts it touched. */
export function writesDefinition(name: string): boolean {
    return SCREEN_TOOLS.has(name) || APP_TOOLS.has(name) || CODE_TOOLS.has(name);
}

/** Whether an agent of this kind may call `name` at all. */
export function onMenu(kind: AgentKind, name: string): boolean {
    if (name === ASK_COORDINATOR) return kind !== 'coordinator';
    if (name === PLAN_TOOL_NAME) return kind === 'coordinator';
    return MENUS[kind].has(name);
}

type MenuTool = { function?: { name?: string } };

const menus = new WeakMap<readonly unknown[], Map<AgentKind, readonly unknown[]>>();

/**
 * The tool menu of an agent: of the menu a normal turn would get, the tools its kind may call,
 * plus the team's own tool (the plan for the coordinator, the request to the coordinator for the
 * others). One frozen array per input menu and kind, so every agent of a kind sends the same
 * tools and a provider's prefix cache is shared between them.
 */
export function agentMenu<T extends MenuTool>(menu: readonly T[], kind: AgentKind): readonly (T | typeof PLAN_TOOL | typeof ASK_COORDINATOR_TOOL)[] {
    let byKind = menus.get(menu);
    const hit = byKind?.get(kind);
    if (hit) return hit as readonly (T | typeof PLAN_TOOL | typeof ASK_COORDINATOR_TOOL)[];
    const own = kind === 'coordinator' ? PLAN_TOOL : ASK_COORDINATOR_TOOL;
    const out = Object.freeze([...menu.filter((t) => MENUS[kind].has(String(t?.function?.name ?? ''))), own]);
    if (!byKind) {
        byKind = new Map();
        menus.set(menu, byKind);
    }
    byKind.set(kind, out);
    return out;
}
