/**
 * What the AI builder knows about code components in one turn: whether they are on for the app's
 * organisation (codePolicy.mts codeComponentsSwitch), which app_code_* tools its menu carries, and
 * the machine note that says so (promptAssembly.js folds it into the turn's user message).
 *
 *   const state = await codeComponentsForTurn(draftWrap);   // { on } or { on: false, off }
 *   const tools = codeToolMenu(menu, TOOL_SCHEMAS, state, toolset);
 *   notes.push(renderCodeComponentsNote(state));
 *
 * Why it exists: the small band's menu (builderModelProfiles.js APP_CORE_TOOL_NAMES) had no code
 * tool and its prompt said "never code", so a person who asked for a code component got "this
 * builder only assembles structured components (no custom code)" and a plain card, in English.
 * Now:
 *   - on:  every band can write one. The full menu already lists the code tools; the core menu
 *          gains the tools to declare, write, check, build, place and test a component (placing
 *          it is app_add_components, already there). The note says code components exist, when to
 *          use one, the order of the tools, and to answer in the person's language.
 *   - off: no band is offered a code tool (each would only refuse), and the note tells the
 *          builder to say so in one honest sentence instead of pretending it cannot write code.
 *
 * Prompt-cache discipline: the menu for a given input list, state and toolset is one frozen array,
 * the same object every turn; the system prompt does not change with the switch (the note rides
 * the user message).
 */

import { codeComponentsSwitch, draftOrgId, type BuilderDraftLike } from '../codePolicy.mts';

/** Every builder tool that writes or reads app code (builderTools/tools/app_code_*.js). */
export const CODE_TOOL_NAMES: readonly string[] = Object.freeze([
    'app_code_list', 'app_code_read', 'app_code_write', 'app_code_edit', 'app_code_delete',
    'app_code_component', 'app_code_build', 'app_code_types', 'app_code_promote_block',
    'app_code_screen', 'app_code_render', 'app_code_export', 'app_code_import',
]);

/** Code-specific tools. The owner and switch gates also apply to every tool call. */
export const CORE_CODE_TOOL_NAMES: readonly string[] = Object.freeze([
    'app_code_component', 'app_code_types', 'app_code_write', 'app_code_read', 'app_code_edit', 'app_code_build',
    'app_code_list', 'app_code_screen', 'app_code_render',
]);

// These edit native actions and the app shell, including when custom React is disabled.
// Keep the base schema projection stable. The rights filter runs after this menu is assembled.
const CORE_APP_HELPERS = new Set([
    'app_get_action', 'app_update_step', 'app_get_node', 'app_find_nodes', 'app_set_variables',
    'app_set_nav_groups', 'app_set_shell', 'app_upsert_dataset', 'app_update_screen', 'app_get_data_model', 'app_dry_run',
]);
const COMPONENT_TOOLS = new Set([...CORE_CODE_TOOL_NAMES, 'app_upsert_test', 'app_run_tests']);

export const CODE_NOTE_PREFIX = '[CODE COMPONENTS — machine-generated]';

export type CodeTurnState = { on: true } | { on: false; off: string };

type Tool = { function?: { name?: string } };

/** Whether code components are on for the organisation of this builder draft, and else why not. */
export async function codeComponentsForTurn(wrap: BuilderDraftLike): Promise<CodeTurnState> {
    const state = await codeComponentsSwitch.state(await draftOrgId(wrap));
    return state.on ? { on: true } : { on: false, off: codeComponentsSwitch.offSentence(state) };
}

const nameOf = (t: unknown): string => String((t as Tool | null)?.function?.name ?? '');

const menus = new WeakMap<readonly unknown[], Map<string, readonly unknown[]>>();

/**
 * The turn's tool menu with the code tools as the state allows: `menu` is what the profile picked
 * (selectToolMenu), `all` the full schema list the core code tools are taken from. Off: no code
 * tool. On, core: the core code tools appended once. On, full: `menu` unchanged.
 */
export function codeToolMenu<T>(menu: readonly T[], all: readonly T[], state: CodeTurnState, toolset: 'core' | 'full'): readonly T[] {
    const key = `${state.on ? 'on' : 'off'}:${toolset}`;
    let byKey = menus.get(menu);
    const hit = byKey?.get(key);
    if (hit) return hit as readonly T[];
    const out = state.on ? [...menu] : menu.filter((t) => !CODE_TOOL_NAMES.includes(nameOf(t)));
    if (toolset === 'core') {
        const have = new Set(out.map(nameOf));
        for (const tool of all) {
            const name = nameOf(tool);
            if (have.has(name) || !(CORE_APP_HELPERS.has(name) || (state.on && COMPONENT_TOOLS.has(name)))) continue;
            out.push(tool);
            have.add(name);
        }
    }
    const frozen = Object.freeze(out);
    if (!byKey) {
        byKey = new Map();
        menus.set(menu, byKey);
    }
    byKey.set(key, frozen);
    return frozen;
}

const OPERATION_NOTE = 'For data use app_get_data_model, app_set_variables for shared state, app_update_screen for an existing page, app_dry_run to verify live bindings. Optional work_queue, resource_planner and estimate_sheet controls are available through app_inspect_catalog.';

const ACTION_NOTE = [
    OPERATION_NOTE,
    'For app behavior, read the existing action with app_get_action before editing. Patch a step by path with app_update_step. Check all callers before changing a shared action. An explanation request is read-only.',
    'Use a formula for simple math. For allocation, parsing or multi-row decisions write a code step in an app_set_action sequence yourself. Include purpose (one short sentence in the app language), inputs (named bindings), code (function main(inputs, ctx) returning JSON) and resultVar. A records input is bounded (50 by default, 200 max). Never present partial sums as totals.',
    'For AI features in the app, read app_inspect_catalog {components:["topic:ai_actions"]} for a worked event and how to choose between document extraction, knowledge search, structured proposals and conversation.',
    'Keep writes, AI and approvals in separate Bee Flow steps. Explain effects and failure paths in everyday words. Never ask the user to draw a flow or write code.',
    'For a multi-module app, set up real screens and group them by task with app_set_nav_groups. Use app_set_shell { style: "workspace", items: [{ label, screenId, icon }] } for a grouped sidebar with search and quick creation links.',
].join(' ');

const ON_NOTE = [
    'Code components are ON for this app: you CAN write custom code here, and you never tell the user that this builder cannot.',
    'A code component is a part of a screen written in React (TSX): declared once with its settings, then placed like any other component, as often as needed.',
    'Choose the architecture yourself. Design and build whole bespoke screens, forms, tables, reusable controls and interactions when the workflow or visual direction benefits. Write TSX when the user asks for a code component, a custom app or when no catalogue component fits. A person need not name a programming language. For an explicit visual-only request keep it native.',
    'For a new component, app_code_component {name:"OrderDesk", props:{rows:{type:"binding",shape:{table:"<real table id>"}}}, events:{save:{label:"Save order"}}, source:"export default function OrderDesk({rows,emit}:OrderDeskProps){...}"} declares, writes and builds in one call. Fields may be null. Use rows ?? []. The source is actual TSX. Use typed props without any casts. Write scoped CSS for a responsive page with its own hierarchy, navigation, typography and visual identity. Use the whole available canvas. On narrow screens keep the selected detail visible.',
    'In a sealed frame use type="button" with onClick. A native form submit is blocked. Create actions before wiring. await emit("save",{id,amount}) calls the mapped action with formula roots value.id and value.amount. Use real Bee Flow record steps and refresh the table. Check ok, show pending and failure. For large data use the useQuery hook from @beeflow/app with declared queries, paging and filters. Use a user-triggered ai_generate or ai_extract step for AI, with a review state before writes. Do not fetch, implement auth or store private data in the frame.',
    'Give events the visible control label for the Logic tab. Wire each declared event by name using app_bind_action {nodeId,event,actionId}. Connect local actions FIRST. Bind an outbound or AI action separately at the end so approval can wait without blocking other actions. To display an AI answer use events:{suggest:{returns:true}} and a SEQUENCE with resultShape:{type:"string"}, ai_generate (resultVar:"answer"), then a return step with formula vars.answer.text. Show reply.result from await emit("suggest",{message}) on success.',
    'Write the conversation, labels, feedback and explanations in the user’s language. Derive groups and categories from actual data, including future values. Never hard-code sample categories. Calculate totals across all matching rows with measures or aggregate queries whenever a data page can be incomplete. Clearly label sample or page-only results.',
    'For multiple files: app_code_component { name, props, events } (the schema) -> app_code_types { component } -> app_code_write components/<Name>/index.tsx -> fix what the build reports with app_code_edit until build.status is "ok" -> app_add_components { type: "code_component", props: { component: "<Name>" } }.',
    'For every new code component, keep a component test: use app_code_render first. Test the primary interaction with journey:[{click:"unique button label"},{waitFor:{text:"expected visible result"}}], mocks:{events:{eventName:"sample answer"}} for returned values. Check both the call and what the user sees, fix failures, then save app_upsert_test { kind: "component", target: { component }, name, spec: { values, mocks, journey, expect } }. For responsive screens test viewport:"mobile" and add {path:"layout",op:"fits"} to expect. Fix horizontal overflow in the component without hiding content. Inspect verification.status. Saved alone does not mean passed. On failure repair the component and run app_run_tests with only:[test.id].',
    'For a single self-contained app, app_set_shell {style:"none"} keeps the viewer menu and frees the canvas. For a FULL PAGE call app_code_screen { name, component } plus values:{rows:{kind:"records",tableId}} and events:{save:"<real action id>"}. Pass screenId of the blank Home for the first page. Use screenId and the same component to expand a page containing only that component. Omit screenId for new pages. Place every new component and fix every failed build before finishing. No public page.',
    'Give every screen working data, primary actions, pending, empty and error states. Declare reads, variables and navigation at the instance. Wire named events to real actions. Never fetch data, credentials or identity yourself.',
    'Before the first one, read app_inspect_catalog {components:["topic:code_components"]}.',
    'Talk to the user in the language they write in, in everyday words: no tool names, file paths or TypeScript in your reply.',
].join(' ');

/** The note for this turn: what the builder may do with code components, and how to say it. */
export function renderCodeComponentsNote(state: CodeTurnState, builderTurn = false): string {
    if (builderTurn) return [
        CODE_NOTE_PREFIX,
        OPERATION_NOTE,
        'Only the owner can change code components or save their tests. Preserve existing components and use the permitted tools for this turn.',
        'For a change to an action, read app_get_action and patch the relevant step with app_update_step. Explain the effect without editing if the person just asks what it does.',
    ].join('\n');
    if (state.on) return `${CODE_NOTE_PREFIX}\n${ON_NOTE}\n${ACTION_NOTE}`;
    return [
        CODE_NOTE_PREFIX,
        ACTION_NOTE,
        `Code components are OFF for this app (${state.off}).`,
        'When the user asks for a code component or for custom code, say so in ONE honest sentence, in the language they write in: code components are turned off here, and an administrator of the organisation or of the server can turn them on. Leave out setting names. Then offer to build it from catalogue components.',
        'Never claim that this builder cannot write code at all, and never put a plain card in its place without saying why.',
    ].join('\n');
}
