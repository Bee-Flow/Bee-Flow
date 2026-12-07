/**
 * a2uiVisual.mts: the AI draws a visual of its own (`show_visual`): HTML and CSS, never JavaScript, shown in a
 * sandboxed frame in the chat.
 *
 * Offered only when all of these hold (visualToolOffered):
 *   - the organisation switched "rich visuals in chat" on (./richVisualsSetting.mts, default off);
 *   - the client draws A2UI surfaces (`a2uiUi`) and a person is there (never on an unattended run);
 *   - the turn's model is not on the fast tier (small models write poor HTML; show_ui fits them better).
 *
 * The HTML is cleaned (./visualHtml.mts: no script, no handlers, no other host, the person's own stored images
 * inlined as data: URIs), wrapped as an A2UI surface whose root is an `HtmlFrame`, and validated like any other
 * surface with `allowHtml` (shared/a2ui). The result has the show_ui shape (`_action: 'a2ui'`), so both chats store and
 * send it as they do show_ui's, and the model's copy names the surface, never the markup.
 *
 * In the browser the frame runs with sandbox="allow-scripts" only, a Content-Security-Policy that admits nothing but
 * data: images and the host's own bridge script, and `data-bf-action` elements that reach the chat through that
 * bridge as the person's next message (agent-hub/src/components/chat/visual/).
 *
 * The MCP Apps host (./mcpAppHost.mts) shares the surface helper below.
 */

import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import * as a2ui from '../../shared/a2ui/index.mjs';
import type { A2uiMessage, A2uiState } from '../../shared/a2ui/index.mjs';
import type { A2uiShown, A2uiTurn } from './a2uiTool.mts';
import { sanitizeVisualHtml, type ResolveVisualImage } from './visualHtml.mts';

const nodeRequire = createRequire(import.meta.url);

export const SHOW_VISUAL_TOOL_NAME = 'show_visual';

/** The A2UI turn with the one extra this layer reads: whether rich visuals are offered on it. */
export interface VisualTurn extends A2uiTurn {
    /** Set by both chats: the organisation allows rich visuals and the turn offers them. */
    richVisuals?: boolean;
}

/** The core's limits and catalogue id, read by name so this module also loads before the core knows them. */
const coreExports = a2ui as unknown as Record<string, unknown>;
const LIMITS = coreExports.A2UI_LIMITS as Record<string, number | undefined>;
/** UTF-8 bytes an HtmlFrame's html may take (A2UI_LIMITS.htmlBytes). */
export const HTML_FRAME_BYTES = (): number => LIMITS.htmlBytes ?? 200_000;
/** UTF-8 bytes of an McpApp's html, toolInput and toolResult together (A2UI_LIMITS.mcpAppBytes). */
export const MCP_APP_BYTES = (): number => LIMITS.mcpAppBytes ?? 1_000_000;
const CATALOG_ID = (): string => (typeof coreExports.BEEFLOW_CATALOG_ID === 'string' ? coreExports.BEEFLOW_CATALOG_ID : 'https://beeflow.nl/a2ui/catalogs/beeflow/v1');

const TITLE_CHARS = 120;
/** What one inlined picture may weigh; the html cap holds the total. */
const IMAGE_LIMIT = { maxDim: 900, maxBytes: 60 * 1024 };

export const SHOW_VISUAL_NOTE = 'The visual is shown to the user in the chat. Do not repeat its content in text; one or two sentences next to it are enough.';

const DESCRIPTION = [
    'Draw a custom visual for the user with HTML and CSS: a designed overview, a diagram, a styled comparison, a small',
    'infographic, an SVG chart, a timeline or a layout that the components of show_ui cannot express. It is drawn in a',
    'sandboxed frame in the chat. Prefer show_ui (or a show_* widget) when one fits: use show_visual only when the',
    'layout itself carries the meaning.',
    'Rules: HTML and CSS only (a <style> element and style attributes); JavaScript, event handlers, iframes, forms that',
    'post somewhere, fonts and anything from another host are removed. Images: only data: images or the user\'s own',
    'Bee Flow images (/api/storage/file/... exactly as a tool gave them, or asset:img_... ids); they are embedded for',
    'you. Inline SVG works and is the way to draw charts and diagrams. Links (<a href="https://...">) open in a new',
    'tab after the user clicks them. Keep it compact: the frame is the width of a chat message and grows with its',
    'content; no fixed heights, no full-page layouts, no <html>/<body> styling beyond the content.',
    'Look: the frame already sets the chat\'s font, text colour and a transparent background, and offers CSS variables',
    '(--color-text-primary, --color-text-secondary, --color-background-secondary, --color-border-primary,',
    '--color-accent, --border-radius-md, --font-sans) and classes: bf-card (a bordered panel), bf-grid (responsive',
    'columns), bf-row (items side by side), bf-stack (items under each other), bf-label (small muted caption),',
    'bf-figure (a large number), bf-muted, bf-badge, bf-positive, bf-negative, bf-btn and bf-btn-primary. Use them',
    'and the variables instead of your own colours, so the visual matches light and dark mode. Sentence case, few',
    'words, no shadows heavier than the chat\'s own.',
    'Buttons: <button data-bf-action="name" data-bf-context=\'{"key":"value"}\' data-bf-message="What the user says">',
    'sends the user\'s next message back to you with that action (a <form data-bf-action="name"> sends its fields as',
    'the context). Use it for an obvious next step only.',
    'Give the visual a short `title` in the user\'s language. On an error nothing is shown: fix it and call again.',
].join('\n');

export function showVisualToolDef() {
    return {
        type: 'function',
        function: {
            name: SHOW_VISUAL_TOOL_NAME,
            description: DESCRIPTION,
            parameters: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: 'A short title for the visual (a screen reader announces it), in the user\'s language.' },
                    html: { type: 'string', description: 'The visual as an HTML fragment with its CSS in a <style> element. No JavaScript.' },
                },
                required: ['title', 'html'],
            },
        },
    };
}

/** The fast tier (and the swarm workers that run on it) never gets show_visual. */
export function isFastTier(tier: unknown): boolean {
    return tier === 'fast' || tier === 'swarm';
}

export interface VisualOfferInput {
    a2uiUi: boolean;
    unattended?: boolean;
    tier?: string | null;
    orgId?: string | null;
    /** Seam for tests; the default reads the organisation setting. */
    orgAllows?: (orgId: string | null | undefined) => Promise<boolean>;
}

/** Whether this turn may offer rich visuals (show_visual and MCP Apps). The org setting is read last, only when needed. */
export async function visualToolOffered(input: VisualOfferInput): Promise<boolean> {
    if (input.a2uiUi !== true || input.unattended === true || isFastTier(input.tier)) return false;
    const orgAllows = input.orgAllows
        ?? ((orgId: string | null | undefined) => (nodeRequire('./richVisualsSetting.mts') as typeof import('./richVisualsSetting.mts')).richVisualsEnabled(orgId));
    return orgAllows(input.orgId);
}

/** Offer show_visual once when `offered`; returns `offered` (the turn keeps it as `richVisuals`). */
export function addVisualTool(tools: Array<{ function?: { name?: unknown } }>, offered: boolean): boolean {
    if (offered && !tools.some((t) => t.function?.name === SHOW_VISUAL_TOOL_NAME)) tools.push(showVisualToolDef());
    return offered;
}

/**
 * An agent's turn (core/agentRuntime/toolStackAssembly.js): show_ui when the client draws surfaces, show_visual when
 * rich visuals are offered on top. What was offered goes on the message metadata for the tool round.
 */
export async function offerSurfaceTools(tools: Array<{ function?: { name?: unknown } }>, input: VisualOfferInput) {
    const a2uiOffered = (nodeRequire('./a2uiTool.mts') as typeof import('./a2uiTool.mts')).addA2uiTool(tools, input.a2uiUi === true && input.unattended !== true);
    const richVisualsOffered = addVisualTool(tools, await visualToolOffered({ ...input, a2uiUi: a2uiOffered }));
    return { _a2uiOffered: a2uiOffered, _richVisualsOffered: richVisualsOffered };
}

// ── One surface around an HTML component ────────────────────────────────────

/** A surface id no surface of the conversation has: `<prefix>_<8 hex>`. */
function freshSurfaceId(prefix: string, state: A2uiState): string {
    for (;;) {
        const id = `${prefix}_${randomBytes(4).toString('hex')}`;
        if (!Object.hasOwn(state.surfaces, id)) return id;
    }
}

/**
 * A new surface whose root is `component` (an HtmlFrame or an McpApp), validated with `allowHtml` against the turn's
 * surfaces and, when good, added to them. `{ errors }` when the core refuses it.
 */
export function showHtmlSurface(component: Record<string, unknown>, turn: A2uiTurn, prefix: string): { shown: A2uiShown } | { errors: Array<{ path: string; message: string }> } {
    const state = turn.getState();
    const surfaceId = freshSurfaceId(prefix, state);
    const raw = [
        { version: '1.0', createSurface: { surfaceId, catalogId: CATALOG_ID() } },
        { version: '1.0', updateComponents: { surfaceId, components: [{ id: 'root', ...component }] } },
    ];
    const options = { state, allowHtml: true } as Parameters<typeof a2ui.validateA2uiMessages>[1];
    const checked = a2ui.validateA2uiMessages(raw, options);
    if (!checked.ok) return { errors: checked.errors };
    turn.setState(a2ui.applyA2uiMessages(state, checked.messages));
    return { shown: { messages: checked.messages as A2uiMessage[], surfaceIds: [surfaceId] } };
}

// ── The executor ────────────────────────────────────────────────────────────

export interface ShowVisualContext {
    a2ui?: VisualTurn | null;
    userId?: string | null;
    /** The person who asked (an agent chat may act under another identity): images are theirs. */
    askerUserId?: string | null;
    /** Seam for tests; the default reads the person's own stored images (core/media/imageAssetRefs.mts). */
    resolveImage?: ResolveVisualImage | null;
}

function ownImageResolver(userId: string | null): ResolveVisualImage | null {
    if (!userId) return null;
    const refs = nodeRequire('../media/imageAssetRefs.mts') as typeof import('../media/imageAssetRefs.mts');
    return (ref) => refs.resolveImageRef(ref, userId, IMAGE_LIMIT);
}

function removalText(removed: string[]): string | null {
    return removed.length ? `Removed before showing (the frame does not take these): ${removed.join(', ')}.` : null;
}

/** The tool's arguments, or the error the model gets back. */
function visualArgsOf(args: unknown): { title: string; html: string } | { error: string } {
    const { title, html } = (args ?? {}) as { title?: unknown; html?: unknown };
    if (typeof title !== 'string' || !title.trim()) return { error: 'show_visual needs a short `title`.' };
    if (typeof html !== 'string' || !html.trim()) return { error: 'show_visual needs `html`: an HTML fragment with its CSS.' };
    return { title: title.trim().slice(0, TITLE_CHARS), html };
}

/** The executor the tool dispatcher runs (core/tools/builtinToolFamilies.js). */
export async function executeShowVisual(_toolName: string, args: unknown, context: ShowVisualContext = {}) {
    const turn = context.a2ui;
    if (!turn?.enabled || turn.richVisuals === false) return { error: 'show_visual is not available in this chat.' };
    const parsed = visualArgsOf(args);
    if ('error' in parsed) return parsed;
    const { title, html } = parsed;
    const userId = context.askerUserId ?? context.userId ?? null;
    const clean = await sanitizeVisualHtml(html, {
        budgetBytes: HTML_FRAME_BYTES(),
        resolveImage: context.resolveImage === undefined ? ownImageResolver(userId) : context.resolveImage,
    });
    const removed = removalText(clean.removed);
    if (!clean.html.trim()) return { error: `Nothing was left to show. ${removed ?? ''}`.trim() };
    if (Buffer.byteLength(clean.html, 'utf8') > HTML_FRAME_BYTES()) {
        return { error: `The visual is too large (over ${HTML_FRAME_BYTES()} bytes). Make it simpler or use fewer images.` };
    }
    const out = showHtmlSurface({ component: 'HtmlFrame', title, html: clean.html }, turn, 'visual');
    if ('errors' in out) return { error: 'The visual was not shown: it did not pass validation.', errors: out.errors };
    return {
        _action: 'a2ui', _messages: out.shown.messages, shown: true, surfaceIds: out.shown.surfaceIds, note: SHOW_VISUAL_NOTE,
        ...(removed ? { result: removed } : {}),
    };
}
