/**
 * The live "a tool call is being written" signal for the chats.
 *
 * Every adapter streams a tool call's arguments as `tool_args_delta` while the
 * model generates them, but the chat showed nothing until the tool ran: a
 * document or a page of 30k characters took a minute under a generic
 * "Writing the answer…". This turns those deltas into `tool_preparing`
 * events the chat can show as a live row with a rising count.
 *
 * Only the tool name, the content field being written and a character count
 * leave the server, never the argument text: the Privacy Shield has not seen
 * the arguments yet. Throttled to one event per interval (about 4 a second),
 * except that the first delta of every call, and the delta where a content
 * field starts, go out at once.
 */

// The narrowest sink every chat runtime satisfies (an SSE `send`, an adapter-style `onEvent`).
export type SendEvent = (event: string, data: Record<string, unknown>) => void;

export interface ToolPreparingEvent { name: string; chars: number; field?: string }

export interface ReporterOptions { now?: () => number; intervalMs?: number }

/** The argument fields that carry a long body, which the chat can name ("Writing the document…"). */
const CONTENT_FIELDS = ['content', 'bodyHtml', 'html', 'css', 'js', 'code', 'markdown', 'body', 'text', 'script'] as const;

/**
 * Does this tool's JSON schema take a long body (a top-level string field
 * named like `content`, `bodyHtml`, `code`)? Such tools are the ones whose
 * input is worth streaming as it is generated.
 */
export function takesLongBody(schema: unknown): boolean {
    const properties = (schema as { properties?: Record<string, { type?: unknown } | null> } | null)?.properties;
    if (!properties || typeof properties !== 'object') return false;
    return CONTENT_FIELDS.some((field) => {
        const prop = properties[field];
        return !!prop && (prop.type === 'string' || (Array.isArray(prop.type) && prop.type.includes('string')));
    });
}

/**
 * Claude's fine-grained tool streaming for a tool that takes a long body: its
 * input arrives as it is written instead of in late, buffered chunks, so the
 * chat can show it being written. Other tools keep the buffered default.
 * https://platform.claude.com/docs/en/agents-and-tools/tool-use/fine-grained-tool-streaming
 */
export function eagerInputStreamingFor(schema: unknown): { eager_input_streaming?: true } {
    return takesLongBody(schema) ? { eager_input_streaming: true } : {};
}

/** The content field the partial arguments have most recently started, or undefined. */
export function contentFieldOf(partial: string): string | undefined {
    let best: string | undefined;
    let bestAt = -1;
    for (const field of CONTENT_FIELDS) {
        const key = `"${field}":`;
        let at = partial.lastIndexOf(key);
        // A key is never preceded by a backslash; `\"code\":` is text inside a value.
        while (at > 0 && partial[at - 1] === '\\') at = partial.lastIndexOf(key, at - 1);
        if (at > bestAt) {
            bestAt = at;
            best = field;
        }
    }
    return best;
}

/**
 * A reporter for one stream: call it with every `tool_args_delta` (name, the
 * arguments so far). It sends `tool_preparing` through `send`.
 */
export function createToolPreparingReporter(send: SendEvent, { now = Date.now, intervalMs = 250 }: ReporterOptions = {}) {
    let lastName = '';
    let lastLen = 0;
    let lastField: string | undefined;
    let lastAt = -Infinity;
    return function reportToolArgs(name: unknown, partial: unknown): void {
        if (typeof name !== 'string' || !name || typeof partial !== 'string') return;
        const t = now();
        // Another tool, or the same tool's arguments starting over: a new call.
        const newCall = name !== lastName || partial.length < lastLen;
        const field = contentFieldOf(partial);
        // The label changes with the field ("Writing the document…"): that goes out at once too.
        const fieldChanged = field !== lastField;
        lastName = name;
        lastLen = partial.length;
        lastField = field;
        if (!newCall && !fieldChanged && t - lastAt < intervalMs) return;
        lastAt = t;
        const event: ToolPreparingEvent & Record<string, unknown> = { name, chars: partial.length };
        if (field) event.field = field;
        try {
            send('tool_preparing', event);
        } catch {
            // A progress line never breaks the stream.
        }
    };
}
