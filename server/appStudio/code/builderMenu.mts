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

import { STRUCTURE_GUIDE } from './projectStructure.mts';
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
    'app_set_nav_groups', 'app_set_shell', 'app_reorder_screens', 'app_upsert_dataset', 'app_update_screen', 'app_get_data_model', 'app_dry_run',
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
    'For built-in menu styling use app_set_shell. For a specific menu colour set appearance.background to its exact #RRGGBB, e.g. {style:"workspace",appearance:{background:"#253950",mobile:"bottom",showSearch:true}}. tone:"dark" is navy. Theme primary changes accents, not the sidebar. Preserve the page theme unless requested. Use app_set_nav_groups, app_reorder_screens or app_update_screen {menuLabel,icon,description,showInNav}. Keep access and unrelated settings.',
].join(' ');

const CUSTOM_MENU = 'For a requested custom React or TypeScript menu change in Edit mode, build it in TSX in this turn. For one screen switch real sections with local state. For multiple screens reuse a responsive nav with named targets and useStudio navigation. The preview records navigate calls without loading other screens. Check the call, then verify the destination separately. Preserve roles and routes. Only after every destination has working navigation use app_set_shell {style:"none"} to avoid two menus. Test clicks and mobile layout.';

const ON_NOTE = [
    'Code components are ON for this app: you CAN write custom code here, and you never tell the user that this builder cannot.',
    'A code component is a part of a screen written in React (TSX): declared once with its settings, then placed like any other component, as often as needed.',
    'There is one Studio. Never ask the user to select a framework, project type, mode or build setup. In an existing app, inspect the target screen first. Keep its controls, data connections, actions, navigation and permissions unless the user requests changes. Extend in place. Never convert an entire app just to add one interaction.',
    'Choose the architecture yourself. Design and build whole bespoke screens, forms, tables, reusable controls and interactions when the workflow or visual direction benefits. Write TSX when the user asks for a code component, custom controls, a custom app or when no catalogue component fits. For an explicit standard-only request use the catalogue. EDITABLE means selecting parts in Studio. Never add settings, title forms or edit mode inside the app just to make labels editable. Use literal JSX text for editable headings and stable props for repeated labels.',
    'FIRST choose local, shared across screens, or stored. For interactive controls, start with app_code_component using only name, source and files. One control reused on multiple screens needs one component. Keep transient choices and resets in local React state. No table, sample records, props, events, variables or actions for local interaction alone.',
    'Example local interaction: import {useState} from "react"; export default function Choice(){const [pick,setPick]=useState("");return <section><button type="button" onClick={()=>setPick("A")}>Choose A</button><output>{pick||"None"}</output><button type="button" onClick={()=>setPick("")}>Reset</button></section>}. Adapt to the request. Use real bindings for stored records.',
    'For a choice shared across screens, declare vars:{pick:{type:"string",write:true}} on the component. Map vars:{pick:"selection"} to the same app variable on each placement. Read AND update it via const [pick,setPick]=useStudio("Choice").useVariable("pick") from @beeflow/app. Reusing the component or emitting events alone does not share React state. Never claim cross-screen persistence from a single-component test.',
    'Only for stored records, app_code_component {name:"OrderDesk", props:{rows:{type:"binding",shape:{table:"<real table id>"}}}, events:{save:{label:"Save order"}}, source:"export default function OrderDesk({rows,emit}:OrderDeskProps){...}"} declares, writes and builds in one call. Fields may be null. Use rows ?? []. The source is actual TSX. Use typed props without any casts. Write scoped CSS for a responsive page with its own hierarchy, navigation, typography and visual identity. Use the whole available canvas. On narrow screens keep the selected detail visible.',
    'In a sealed frame use type="button" with onClick. A native form submit is blocked. Create actions before wiring. await emit("save",{id,amount}) calls the mapped action with formula roots value.id and value.amount. Use real Bee Flow record steps and refresh the table. Check ok, show pending and failure. For large data use the useQuery hook from @beeflow/app with declared queries, paging and filters. Use a user-triggered ai_generate or ai_extract step for AI, with a review state before writes. Do not fetch, implement auth or store private data in the frame.',
    'Give events the visible control label for the Logic tab. Wire each declared event by name using app_bind_action {nodeId,event,actionId}. Connect local actions FIRST. Bind an outbound or AI action separately at the end so approval can wait without blocking other actions. To display an AI answer use events:{suggest:{returns:true}} and a SEQUENCE with resultShape:{type:"string"}, ai_generate (resultVar:"answer"), then a return step with formula vars.answer.text. Show reply.result from await emit("suggest",{message}) on success.',
    'Write the conversation, labels, feedback and explanations in the user’s language. Derive groups and categories from actual data, including future values. Never hard-code sample categories. Calculate totals across all matching rows with measures or aggregate queries whenever a data page can be incomplete. Clearly label sample or page-only results.',
    CUSTOM_MENU,
    STRUCTURE_GUIDE,
    'Send source with files in app_code_component. For changes, use app_code_list {folder,search}, read first and send all edits to a file in ONE app_code_edit with its current version. Never reuse a previous version. On failure use the returned repairId to read and edit the rejected file or resubmit the whole change. Preserve data-bf-part and data-bf-use, semantic JSX and stable row keys. Change only what was asked. For an inline part, use app_add_components { parentId: "<section id>", components: [{ type: "code_component", props: { component: "<Name>" } }] }. Choose a signed-in screen for internal controls. Preserve public access. For visitor-facing work use supported public controls.',
    'Preserve app_code_read.keepExactAccessibleNames and existing results. Run app_run_tests after edits. For every new code component, keep a component test: first app_code_render with up to 8 steps, e.g. journey:[{click:"unique button label"},{waitFor:{text:"expected visible result"}}]. Props stay fixed. An emitted event cannot change a test prop. Check {path:"calls",op:"contains",value:"emit:save"} for an event, or use mocks.vars to initialize writable variables for an interactive test. Mock event results with mocks:{events:{eventName:"sample answer"}}. Use objects, not JSON strings.',
    'Use app_upsert_test { kind: "component", target: { component }, name, spec: { values, mocks, journey, expect } }. Text expectations check ONLY the final state. A waitFor already asserts intermediate text. After a reset check that the selection is gone, or test each state separately. For mobile test viewport:"mobile" and {path:"layout",op:"fits"}. Fix overflow without hiding content. Check verification.status. Repair failures and rerun app_run_tests with only:[test.id].',
    'For a single self-contained app, app_set_shell {style:"none"} keeps the viewer menu and frees the canvas. Use app_code_screen { name, component } for a full page. Only for data-backed pages add values:{rows:{kind:"records",tableId}} and events:{save:"<real action id>"}. Pass screenId of the blank Home for the first page. If the same page is requested twice, reuse the same component on both pages. Do not combine app_add_screen with app_add_components to create a full page. Use screenId and the same component to expand a page containing only that component. Omit screenId for new pages. Place every new component and fix every failed build before finishing. No public page.',
    'Keep transient interactions local. Wire requested data and events to real app actions and handle pending, empty and error states. Never fetch data, credentials or identity yourself.',
    'Before the first one, read app_inspect_catalog {components:["topic:code_components"]}.',
    'Reply in the language they write in. In 1–3 sentences say what changed, what you verified and what they can try. No code, file names, IDs, internal steps or build terms. Never claim an unverified outcome.',
].join(' ');

/** Code, placement, navigation and verification are separate responsibilities
 * in a team. Never ask a code writer to call the solo builder's screen tools. */
export function teamCodeNote(state: CodeTurnState, role: string): string | null {
    if (role !== 'coordinator' && role !== 'code') return null;
    if (!state.on) return `${CODE_NOTE_PREFIX}\nCode components are OFF for this app (${state.off}). Do not assign code work. Explain the limitation if custom code was requested.`;
    if (role === 'coordinator') return [
        CODE_NOTE_PREFIX,
        'For a requested React or TypeScript interface, assign a code part in app_plan_team. Specify exact component names, props and events in the contract. Mark each part that places them usesCode:true. Assign tests to the tests part.',
        'For a custom menu plan accessible mobile and desktop navigation for every destination. Only the coordinator controls app_set_shell. Keep navigation available until the replacement works.',
    ].join('\n');
    return [
        CODE_NOTE_PREFIX,
        'Create the assigned React component with app_code_component {name,source,files}. Supply the complete TSX default export. Reuse an existing declaration by reading its version and applying app_code_edit. Read app_code_types for the exact props and @beeflow/app API.',
        STRUCTURE_GUIDE,
        'Use local React state for local choices. For real data use declared bindings, queries and events. Keep accessible labels and mobile navigation usable. No direct network requests, credentials, private rows or embedded test data.',
        'Check build.status. Fix the first diagnostic using the returned repairId and version when present. Preserve existing behavior and tests. Screen placement, actions, navigation settings and tests belong to other parts. Report the exact component name, props, events and build result.',
    ].join('\n');
}

/** The note for this turn: what the builder may do with code components, and how to say it. */
export function renderCodeComponentsNote(state: CodeTurnState, builderTurn = false, compact = false): string {
    if (builderTurn) return [
        CODE_NOTE_PREFIX,
        OPERATION_NOTE,
        'Only the owner can change code components or save their tests. Preserve existing components and use the permitted tools for this turn.',
        'For a change to an action, read app_get_action and patch the relevant step with app_update_step. Explain the effect without editing if the person just asks what it does.',
    ].join('\n');
    if (state.on && compact) return [
        CODE_NOTE_PREFIX, CUSTOM_MENU,
        'Code components are ON. Choose native controls or sandboxed React and TypeScript as needed. Never ask the person to choose a framework or configure a build.',
        'Before your first code component read app_inspect_catalog {components:["topic:code_components"]}. Inspect the screen, read the current files and types. Use app_code_component or edit the current version. After a failed build, read and edit with its repairId. Preserve behavior and accessible names.',
        'Use local state for local choices, app variables across screens and real bindings for records. Connect events to approved actions. No network, secrets or invented data. Run the tests and verify the result.',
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
