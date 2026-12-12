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
 *          gains the six it needs to declare, write, check, build and read a component (placing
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

/** The code tools a small model gets while code components are on: declare, check, write, fix, build. */
export const CORE_CODE_TOOL_NAMES: readonly string[] = Object.freeze([
    'app_code_component', 'app_code_types', 'app_code_write', 'app_code_read', 'app_code_edit', 'app_code_build',
]);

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
    let out: T[];
    if (!state.on) out = menu.filter((t) => !CODE_TOOL_NAMES.includes(nameOf(t)));
    else if (toolset === 'core') {
        const have = new Set(menu.map(nameOf));
        out = [...menu, ...all.filter((t) => CORE_CODE_TOOL_NAMES.includes(nameOf(t)) && !have.has(nameOf(t)))];
    } else out = [...menu];
    const frozen = Object.freeze(out);
    if (!byKey) {
        byKey = new Map();
        menus.set(menu, byKey);
    }
    byKey.set(key, frozen);
    return frozen;
}

const ON_NOTE = [
    'Code components are ON for this app: you CAN write custom code here, and you never tell the user that this builder cannot.',
    'A code component is a part of a screen written in React (TSX): declared once with its settings, then placed like any other component, as often as needed.',
    'Write one when the user asks for a code component or for custom code, and when no catalogue component fits what they ask (a planner, a timeline, a custom chart, an interactive card grid). Forms, sortable tables, filter lists and per-field rules stay on catalogue components.',
    'The order: app_code_component { name, props, events } (the schema) -> app_code_types { component } -> app_code_write components/<Name>/index.tsx -> fix what the build reports with app_code_edit until build.status is "ok" -> app_add_components { type: "code_component", props: { component: "<Name>" } }.',
    'For every new code component, keep a component test: check it drawn on its own with app_code_render, then save what it must show with app_upsert_test { kind: "component", target: { component }, spec: { values, expect } }.',
    'A whole page the catalogue cannot build (a planner, a board of its own) is a code screen: app_code_screen { name, component }. It is never on a public page.',
    'Before the first one, read app_inspect_catalog {components:["topic:code_components"]}.',
    'Talk to the user in the language they write in, in everyday words: no tool names, file paths or TypeScript in your reply.',
].join(' ');

/** The note for this turn: what the builder may do with code components, and how to say it. */
export function renderCodeComponentsNote(state: CodeTurnState): string {
    if (state.on) return `${CODE_NOTE_PREFIX}\n${ON_NOTE}`;
    return [
        CODE_NOTE_PREFIX,
        `Code components are OFF for this app (${state.off}).`,
        'When the user asks for a code component or for custom code, say so in ONE honest sentence, in the language they write in: code components are turned off here, and an administrator of the organisation or of the server can turn them on. Leave out setting names. Then offer to build it from catalogue components.',
        'Never claim that this builder cannot write code at all, and never put a plain card in its place without saying why.',
    ].join('\n');
}
