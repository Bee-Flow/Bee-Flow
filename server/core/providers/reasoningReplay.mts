/**
 * OpenAI's encrypted reasoning, carried from one tool round to the next.
 *
 * On the Responses API without server-side storage (Azure always, OpenAI by
 * default) a reasoning model returns its reasoning as encrypted `reasoning`
 * items. When a turn calls tools, OpenAI asks for those items back, in front of
 * the function calls they led to; without them the next round starts its
 * reasoning from scratch and cannot get a full prompt-cache hit
 * (https://developers.openai.com/api/docs/guides/reasoning). The adapter puts
 * them on its result (`reasoningItems`, with `reasoningModel`: the model that
 * wrote them) and on the usage of its `done` event; a tool loop hands that
 * source to `attachReasoningReplay` for the assistant message that carries the
 * tool calls, and the adapter's `toResponsesInput` replays them on the next
 * round.
 *
 * Turn-scoped on purpose: the two fields are set NON-ENUMERABLE, so they ride
 * on the in-memory message for the rest of the turn but never reach a stored
 * conversation (JSON skips them) or a later turn, where another model or a
 * folded history would make them invalid. `sanitizeMessages` reads them by
 * name and so still passes them to the adapter; code that rebuilds a message
 * with a spread copies them with `carryReasoningReplay`.
 */

import { hasReplay } from './openaiAstra.mts';

/** One encrypted reasoning item, exactly as the API returned it. */
export type ReasoningItem = { type?: string; id?: string; encrypted_content?: string; [k: string]: unknown };

/**
 * Where the items come from: an adapter result or the usage of its `done` event
 * (any object; only `reasoningItems` and `reasoningModel` are read).
 */
export type ReasoningSource = object | null | undefined;

const FIELDS = ['reasoningItems', 'reasoningModel'] as const;

function define(target: object, key: string, value: unknown): void {
    Object.defineProperty(target, key, { value, enumerable: false, writable: true, configurable: true });
}

/**
 * Put the encrypted reasoning of `source` on `message` (turn-scoped, see the
 * header). Nothing happens when the source carries no items. Returns `message`.
 */
export function attachReasoningReplay<T extends object>(message: T, source: ReasoningSource): T {
    const src = source as { reasoningItems?: unknown; reasoningModel?: unknown } | null | undefined;
    const items = src?.reasoningItems;
    if (!message || !hasReplay(items)) return message;
    define(message, 'reasoningItems', items);
    if (typeof src?.reasoningModel === 'string' && src.reasoningModel) define(message, 'reasoningModel', src.reasoningModel);
    return message;
}

/** Copy the replay fields of `from` onto `to` (for code that rebuilds a message with a spread). Returns `to`. */
export function carryReasoningReplay<T extends object>(from: unknown, to: T): T {
    if (!from || typeof from !== 'object' || !to) return to;
    const src = from as Record<string, unknown>;
    for (const key of FIELDS) {
        if (src[key] !== undefined) define(to, key, src[key]);
    }
    return to;
}
