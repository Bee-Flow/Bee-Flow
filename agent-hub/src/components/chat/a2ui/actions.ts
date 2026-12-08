/**
 * A Button's `action.event` on its way to the chat: the renderer_to_agent action (its context resolved at the moment
 * of the click, the surface's data model when the surface asked for it), cut to its allowed shape by the core, and
 * the words the AI reads for it. The person's message shows the action compactly instead (./A2uiActionBubble.tsx).
 */
import { a2uiActionModelText, resolveActionEvent, sanitizeA2uiAction } from '@shared/a2ui/index.mjs';
import type { A2uiAction, A2uiComponent, A2uiEvalContext, A2uiSurface } from '@shared/a2ui/index.mjs';

/** What a surface sends as the person's next message: the words the AI reads and the action itself. */
export interface A2uiReply {
    text: string;
    a2uiAction: A2uiAction;
}

/** What a click builds: the action, or `tooLarge` when it is over the size the chat accepts (A2UI_LIMITS.actionBytes). */
export type A2uiActionResult = { action: A2uiAction } | { tooLarge: true };

/** The action a click on `component` sends, or null when it sends nothing. */
export function buildA2uiAction(
    surface: A2uiSurface,
    model: Record<string, unknown>,
    component: A2uiComponent,
    ctx: A2uiEvalContext,
    now: Date,
): A2uiActionResult | null {
    const event = resolveActionEvent(component.action, ctx);
    if (!event) return null;
    const raw = {
        name: event.name,
        surfaceId: surface.surfaceId,
        sourceComponentId: component.id,
        timestamp: now.toISOString(),
        ...(event.userMessage ? { userMessage: event.userMessage } : {}),
        context: event.context,
        ...(surface.sendDataModel ? { dataModel: model } : {}),
    };
    const action = sanitizeA2uiAction(raw);
    if (action) return { action };
    // Refused: when the same action without its values would pass, it was its size.
    return sanitizeA2uiAction({ ...raw, context: {}, dataModel: undefined }) ? { tooLarge: true } : null;
}

export function a2uiReplyOf(action: A2uiAction): A2uiReply {
    return { text: a2uiActionModelText(action), a2uiAction: action };
}

/** "submitContactForm" / "submit_contact-form" -> "Submit contact form". */
export function friendlyActionName(name: string): string {
    const words = name
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/[_\-.]+/g, ' ')
        .trim()
        .toLowerCase();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
}

/** What a person's message that carries an action shows: its own words, else the action's name. Null without one. */
export function userActionOf(msg: { role?: string; a2uiAction?: unknown }): { name: string; userMessage: string } | null {
    if (msg.role !== 'user') return null;
    const raw = msg.a2uiAction;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const { name, userMessage } = raw as Record<string, unknown>;
    if (typeof name !== 'string') return null;
    return { name, userMessage: typeof userMessage === 'string' ? userMessage.trim() : '' };
}
