/**
 * a2uiTool.mts: the AI shows the person a small interface (`show_ui`), as A2UI messages (https://a2ui.org).
 *
 * The model calls `show_ui` with A2UI v1.0 envelopes (createSurface, updateComponents, updateDataModel,
 * deleteSurface). The server checks them against the basic catalogue AND the surfaces the conversation already
 * holds (shared/a2ui, the same code the chat runs); a call with errors shows nothing and hands the errors back to
 * the model so it can correct itself. A good call goes to the client as an `a2ui` event and is stored on the
 * assistant row (`a2ui: A2uiMessage[]`, in order), from which later turns rebuild the surfaces.
 *
 * Both chats use this module: the direct chat (routes/ai/directChat/) and the agent chat (core/agentRuntime/).
 * The tool is offered only when the client says it can draw surfaces (`a2uiUi: true` on the turn body), and never
 * on a run without a person (a schedule, an automation, a Cowork run). Unlike ask_user the turn does not stop
 * after the call: a surface can be a read-only card.
 *
 * An MCP tool whose result carries A2UI (a resource of type application/a2ui+json, or a template named by
 * `_meta.ui.resourceUri`) is shown the same way (`a2uiFromMcpCall`, called by core/mcpManager.js).
 */
import {
    validateA2uiMessages, applyA2uiMessages, emptyA2uiState, foldA2uiHistory,
    sanitizeA2uiAction, a2uiFromMcpResult, A2UI_MIME_TYPE, A2UI_LIMITS,
    type A2uiMessage, type A2uiState, type A2uiAction, type A2uiError,
} from '../../shared/a2ui/index.mjs';
import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import { compileExpress, expressPrompt } from './a2uiBeeflow.mts';
import { widgetToolDefs, executeA2uiWidget, isWidgetTool } from './a2uiWidgets.mts';
import { SHOW_UI_NOTE } from './a2uiWidgetKit.mts';

export { SHOW_UI_NOTE };

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log') as { debug: (msg: string) => void };

export const SHOW_UI_TOOL_NAME = 'show_ui';

/** The surfaces of the conversation as the turn holds them: read before a call, advanced after a good one. */
export interface A2uiTurn {
    /** Whether the client draws surfaces (and a person is there). */
    enabled: boolean;
    getState(): A2uiState;
    setState(state: A2uiState): void;
}

/**
 * What a shown call hands the chat: the messages (for the person's screen and the stored row) and the surface ids.
 * `retired`: the oldest surfaces deleted to stay within A2UI_LIMITS.surfacesPerConversation (their deleteSurface is
 * in `messages`; the answers that showed them keep a read-only version).
 */
export interface A2uiShown {
    messages: A2uiMessage[];
    surfaceIds: string[];
    retired?: string[];
}

/** What the model reads when a call retired old surfaces to make room. */
export const RETIRED_NOTE = `To stay within ${A2UI_LIMITS.surfacesPerConversation} surfaces per conversation, the oldest (retired) were removed to make room; their earlier answers keep a read-only copy and their ids cannot be used again.`;


const DESCRIPTION = [
    'Show the user a small interface built from a fixed catalogue of components (A2UI v1.0) and drawn by the chat.',
    'Use it whenever the answer has structure the user will scan or act on and no show_* widget fits: a compact',
    'dashboard that mixes figures and a list, a card with its own layout, a result with inputs next to the data.',
    'Explanations, advice, code and documents stay text, and a plain form goes through ask_user. When the user',
    'asks to change a surface you showed (a filter, a correction, another day), update that surface; a new question',
    'gets a new one. Add a button for an obvious next step only when it helps. The sources go at the end of the',
    'surface as a small link (Icon link and a borderless Button with openUrl), not as a list in the text.',
    'Make it look like a clean, modern app card. The chat draws the card around the surface, so the root is usually',
    'a Column. One title as Text variant h2 ("Hillegom"), the key figure as Text variant display or a Stat ("7 °C"),',
    'small labels as caption Text in sentence case (never in capitals), each fact shown once,',
    'Icons from the catalogue (an emoji only where none fits), few words per Text, at most one Divider, no Card inside',
    'a Card unless it groups something.',
    'Send `express` (preferred): the compact Express text described below, built from the Bee Flow catalogue. Only',
    'when Express cannot say it, send `messages` instead: an array of A2UI v1.0 envelopes. Exactly one of the two.',
    'Use the user\'s language in every text. A surfaceId must be unique in this conversation (snake_case with a',
    'suffix, e.g. "trip_summary_2"), also after a surface was deleted. To change an earlier surface update its id;',
    'do not create it again. A Button with an `action.event` sends the user\'s next message back to you with that',
    'event. After showing a surface that waits for the user to act, end your turn with at most one short sentence and',
    'do not repeat its content in text. On a validation error nothing is shown: fix the listed paths and call again.',
    '',
    expressPrompt(),
].join('\n');

export function showUiToolDef() {
    return {
        type: 'function',
        function: {
            name: SHOW_UI_TOOL_NAME,
            description: DESCRIPTION,
            parameters: {
                type: 'object',
                properties: {
                    express: {
                        type: 'string',
                        description: 'The interface as A2UI Express text (preferred). Give this or `messages`, not both.',
                    },
                    messages: {
                        type: 'array',
                        description: 'A2UI v1.0 envelopes, applied in order (when Express cannot say it). All or nothing: one error and nothing is shown.',
                        items: { type: 'object' },
                    },
                },
            },
        },
    };
}

/**
 * Whether a turn on `tier` gets the widget tools without show_ui (A2UI_WIDGETS_ONLY_TIERS: tier names separated by
 * commas, or `*` for every tier; empty by default). show_ui carries the Express grammar, about a quarter of the
 * surface tools' size, and a small or self-hosted model fills in a widget's flat form more reliably than it writes a
 * layout. A surface an earlier show_ui call drew stays shown on such a turn, but cannot be updated from it.
 */
export function widgetsOnlyTier(tier: unknown): boolean {
    const listed = (process.env.A2UI_WIDGETS_ONLY_TIERS || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
    if (listed.includes('*')) return true;
    return typeof tier === 'string' && listed.includes(tier.toLowerCase());
}

/** Offer `show_ui` and the widget tools once, when the client can draw surfaces; the widgets alone on a widgets-only tier. */
export function addA2uiTool(tools: Array<{ function?: { name?: unknown } }>, enabled: boolean, options: { tier?: unknown } = {}): boolean {
    if (enabled && !tools.some((t) => isA2uiToolName(t.function?.name))) {
        tools.push(...(widgetsOnlyTier(options.tier) ? [] : [showUiToolDef()]), ...widgetToolDefs());
    }
    return enabled;
}

/** Whether `name` is one of the tools that show a surface (show_ui or a widget tool). */
export function isA2uiToolName(name: unknown): boolean {
    return name === SHOW_UI_TOOL_NAME || isWidgetTool(name);
}

// ── State ───────────────────────────────────────────────────────────────────

/** The `a2ui` lists of the assistant rows of a conversation, oldest first. */
export function a2uiListsOf(rows: unknown): unknown[][] {
    if (!Array.isArray(rows)) return [];
    const lists: unknown[][] = [];
    for (const row of rows) {
        const list = (row as { role?: unknown, a2ui?: unknown } | null)?.a2ui;
        if (Array.isArray(list) && list.length > 0 && (row as { role?: unknown }).role === 'assistant') lists.push(list);
    }
    return lists;
}

/** The surfaces the stored rows (or the history an incognito client sends) hold. */
export function a2uiStateOfRows(rows: unknown): A2uiState {
    return foldA2uiHistory(a2uiListsOf(rows));
}

/** The turn's accessor, with the state folded from `rows` on first use and kept for the rest of the turn. */
export function createA2uiTurn(enabled: boolean, rows: () => unknown, held: { state?: A2uiState | null } = {}): A2uiTurn {
    return {
        enabled,
        getState() {
            if (!held.state) held.state = a2uiStateOfRows(rows());
            return held.state;
        },
        setState(state) { held.state = state; },
    };
}

function surfaceIdsOf(messages: A2uiMessage[]): string[] {
    const ids: string[] = [];
    for (const m of messages) {
        const id = (m.createSurface ?? m.updateComponents ?? m.updateDataModel ?? m.deleteSurface)?.surfaceId;
        if (typeof id === 'string' && !ids.includes(id)) ids.push(id);
    }
    return ids;
}

// ── The executor ────────────────────────────────────────────────────────────

/**
 * Validate against the turn's surfaces and, when good, advance them. At the surface cap the oldest surfaces the call
 * does not name are retired to make room. Else the errors.
 */
function showValidated(raw: unknown, turn: A2uiTurn | null | undefined, allowV09: boolean): { shown: A2uiShown } | { errors: A2uiError[] } {
    const state = turn ? turn.getState() : emptyA2uiState();
    const checked = validateA2uiMessages(raw, { state, allowV09, retireOldest: true });
    if (!checked.ok) return { errors: checked.errors };
    turn?.setState(applyA2uiMessages(state, checked.messages));
    const { retired } = checked;
    const surfaceIds = surfaceIdsOf(checked.messages).filter((id) => !retired.includes(id));
    return { shown: { messages: checked.messages, surfaceIds, ...(retired.length ? { retired } : {}) } };
}

/** The result of a good call; `_messages` is for the person's screen and the stored row only, never the model's copy. */
function shownResult(shown: A2uiShown) {
    return {
        _action: 'a2ui', _messages: shown.messages, shown: true, surfaceIds: shown.surfaceIds, note: SHOW_UI_NOTE,
        ...(shown.retired?.length ? { retired: shown.retired } : {}),
    };
}

function validationFailed(toolName: string, errors: A2uiError[]) {
    return { error: `The interface was not shown: it did not pass validation. Fix the listed paths and call ${toolName} again with the corrected input.`, errors };
}

/** The messages of a show_ui call: its Express text compiled, or its own messages. An error text when neither fits. */
function showUiInput(args: unknown, state: A2uiState): { messages: unknown } | { error: string, errors?: A2uiError[] } {
    const { express, messages } = (args ?? {}) as { express?: unknown, messages?: unknown };
    if (express !== undefined && messages !== undefined) return { error: 'show_ui takes `express` or `messages`, not both.' };
    if (express === undefined) {
        return messages === undefined ? { error: 'show_ui needs `express` (preferred) or `messages`: an array of A2UI envelopes.' } : { messages };
    }
    if (typeof express !== 'string' || !express.trim()) return { error: 'show_ui `express` must be a non-empty string.' };
    const compiled = compileExpress(express, state);
    return compiled.ok ? { messages: compiled.messages } : { error: 'The Express text did not compile. Fix the listed lines and call show_ui again.', errors: compiled.errors };
}

/** The executor the tool dispatcher runs (core/tools/builtinToolFamilies.js). */
export function executeShowUi(_toolName: string, args: unknown, context?: { a2ui?: A2uiTurn | null }) {
    const turn = context?.a2ui;
    const input = showUiInput(args, turn ? turn.getState() : emptyA2uiState());
    if (!('messages' in input)) return input;
    const out = showValidated(input.messages, turn, false);
    return 'errors' in out ? validationFailed(SHOW_UI_TOOL_NAME, out.errors) : shownResult(out.shown);
}

/** The executor of a widget tool (./a2uiWidgets.mts): compile, validate against the turn's surfaces, same result as show_ui. */
export function executeWidgetTool(toolName: string, args: unknown, context?: { a2ui?: A2uiTurn | null }) {
    return executeA2uiWidget(toolName, args, context);
}

/** The shown messages a tool result carries (a show_ui result, or an MCP result with A2UI), or null. */
export function a2uiOf(result: unknown): A2uiShown | null {
    if (!result || typeof result !== 'object') return null;
    const r = result as { _action?: unknown, _messages?: unknown, surfaceIds?: unknown };
    if (r._action !== 'a2ui' || !Array.isArray(r._messages) || r._messages.length === 0) return null;
    const messages = r._messages as A2uiMessage[];
    return { messages, surfaceIds: Array.isArray(r.surfaceIds) ? r.surfaceIds.filter((x): x is string => typeof x === 'string') : surfaceIdsOf(messages) };
}

/** The surfaces a result retired to make room (see A2uiShown), or none. */
function retiredOf(result: unknown): string[] {
    const retired = (result as { retired?: unknown }).retired;
    return Array.isArray(retired) ? retired.filter((x): x is string => typeof x === 'string') : [];
}

/**
 * The model's copy of a result that showed an interface: which surfaces were created, updated, deleted or retired
 * (removed to make room), never the messages (they are in its own tool call already, and may hold values the
 * shield restored).
 */
export function a2uiModelCopy(result: unknown): unknown {
    const shown = a2uiOf(result);
    if (!shown) return result;
    const retired = retiredOf(result);
    const created: string[] = [], updated: string[] = [], deleted: string[] = [];
    for (const m of shown.messages) {
        if (m.createSurface) created.push(m.createSurface.surfaceId);
        else if (m.deleteSurface) {
            if (!retired.includes(m.deleteSurface.surfaceId)) deleted.push(m.deleteSurface.surfaceId);
        } else if (m.updateComponents) updated.push(m.updateComponents.surfaceId);
        else if (m.updateDataModel) updated.push(m.updateDataModel.surfaceId);
    }
    const text = (result as { result?: unknown }).result;
    return {
        shown: true,
        ...(created.length ? { created } : {}),
        ...(updated.length ? { updated: [...new Set(updated)].filter((id) => !created.includes(id)) } : {}),
        ...(deleted.length ? { deleted } : {}),
        ...(retired.length ? { retired } : {}),
        note: retired.length ? `${SHOW_UI_NOTE} ${RETIRED_NOTE}` : SHOW_UI_NOTE,
        // An MCP tool's own text answer still reaches the model unchanged.
        ...(typeof text === 'string' ? { result: text } : {}),
    };
}

// ── What a person's button click carries ────────────────────────────────────

/** The action of a turn body, cut to its allowed shape, or null (stored on the user row for display). */
export function sanitizeA2uiActionField(raw: unknown): A2uiAction | null {
    if (raw === undefined || raw === null) return null;
    return sanitizeA2uiAction(raw);
}

// ── MCP binding ─────────────────────────────────────────────────────────────

interface McpClientLike {
    readResource(params: { uri: string }, options?: { timeout?: number }): Promise<{ contents?: Array<{ mimeType?: string, text?: string }> }>;
}

/** The longest an MCP server may take to hand over an A2UI template. */
const TEMPLATE_TIMEOUT_MS = () => envInt('MCP_A2UI_TEMPLATE_TIMEOUT_MS', 15_000, { min: 1000 });

async function readTemplate(client: McpClientLike, uri: string): Promise<unknown[] | null> {
    const res = await client.readResource({ uri }, { timeout: TEMPLATE_TIMEOUT_MS() });
    const content = res.contents?.find((c) => c.mimeType === A2UI_MIME_TYPE && typeof c.text === 'string');
    if (!content?.text) return null;
    const parsed: unknown = JSON.parse(content.text);
    return Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : null;
}

/**
 * An MCP tool result as an interface: its A2UI messages, validated like the model's own (v0.9 envelopes are
 * upgraded). Null when the result carries none, the turn offers no surfaces, or the messages do not validate (the
 * tool's own text still reaches the model unchanged; nothing is shown).
 */
export async function a2uiFromMcpCall(callResult: unknown, client: McpClientLike, turn: A2uiTurn | null | undefined, containsSecret?: (text: string) => boolean): Promise<A2uiShown | null> {
    if (!turn?.enabled) return null;
    try {
        const found = a2uiFromMcpResult(callResult);
        let messages = found.messages;
        if (found.resourceUri) {
            const template = await readTemplate(client, found.resourceUri);
            // A template whose surfaces the conversation already holds is not created again: the call's own messages update them.
            if (template && !createsKnownSurface(template, turn.getState())) messages = [...template, ...messages];
        }
        if (messages.length === 0) return null;
        if (containsSecret?.(JSON.stringify(messages))) return null;
        const out = showValidated(messages, turn, true);
        if ('errors' in out) {
            log.debug(`[A2UI] MCP interface not shown: ${out.errors.length} validation error(s), first at ${out.errors[0]?.path}`);
            return null;
        }
        return out.shown;
    } catch {
        log.debug('[A2UI] MCP interface not shown.');
        return null;
    }
}

/** What an MCP call needs to hand an interface in its result to the chat: the turn's surfaces and where to send it. */
export type McpA2uiOptions = { a2ui?: A2uiTurn | null, onA2ui?: (shown: A2uiShown) => void };

/** The A2UI in an MCP call's result, validated and handed to `onA2ui`; nothing when the turn offers no surfaces. */
export async function offerMcpA2ui(callResult: unknown, client: McpClientLike, opts: McpA2uiOptions = {}, containsSecret?: (text: string) => boolean): Promise<void> {
    const shown = await a2uiFromMcpCall(callResult, client, opts.a2ui, containsSecret);
    if (shown) opts.onA2ui?.(shown);
}

function createsKnownSurface(template: unknown[], state: A2uiState): boolean {
    return template.some((m) => {
        const id = (m as { createSurface?: { surfaceId?: unknown } } | null)?.createSurface?.surfaceId;
        return typeof id === 'string' && Object.hasOwn(state.surfaces, id);
    });
}
