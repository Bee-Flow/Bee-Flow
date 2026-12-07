/**
 * Claude adapter: where a system message that is not the first one goes.
 *
 * Top-level `system` renders BEFORE every message, so anything that changes
 * per turn there (the volatile block of prompt assembly: clock, memories,
 * KB chunks, step guards; a wrap-up nudge) rewrites the whole cached history
 * at the write price, and on the models with preserved thinking it fails the
 * conversation check of every replayed thinking block. So only the FIRST
 * system message, the stable one, stays top-level. Every later system message
 * moves to just after the user turn (or tool results) it precedes:
 *
 *   - models that take mid-conversation system messages (catalog
 *     `midConvSystem`) get it as `{role:'system'}` inside `messages`; the API
 *     requires it to follow a user message and to be last or followed by an
 *     assistant turn, which this placement gives;
 *   - the others (Sonnet 5, 4.x) get it as a framed text block appended to
 *     that user message, so the user's own content stays first and the cache
 *     breakpoint on it still marks a reusable prefix.
 *
 * A late block that cannot be placed that way (no user message before it) is
 * lifted into top-level `system`, the old behaviour.
 *
 * What this does not do: keep the earlier turns' blocks. The runtime does not
 * persist them, so turn N+1 no longer carries turn N's block; the history
 * stays cached up to that turn's user message, but its replayed thinking still
 * fails the conversation check (claude/params.js asks the API to drop such
 * blocks instead of answering 400).
 */

/** The frame a folded block carries, so the model can tell it from the user's words. */
export const LATE_SYSTEM_FRAME = '[Instructions from the system — not written by the user]';

type Block = { type?: string; text?: string; [k: string]: unknown };
type Msg = { role?: string; content?: unknown; [k: string]: unknown };

const isSystem = (m: Msg | null | undefined): boolean => !!m && m.role === 'system';
const textOf = (content: unknown): string => (typeof content === 'string' ? content : JSON.stringify(content));

/**
 * Split an OpenAI-shape list into the stable system message and the rest, with
 * every later system message moved behind the user/tool run that follows it.
 * Extra system messages at the start (`[stable, volatile, …]`, the shape
 * before the volatile block is placed) first move in front of the LAST user
 * message, where prompt assembly puts the volatile block once there is history,
 * so turn 1 and turn 2 lay out the same way. Consecutive late messages merge.
 */
export function layoutSystemMessages(messages: Array<Msg | null | undefined>): { stable: Msg[]; body: Msg[] } {
    const list = (messages || []).filter((m): m is Msg => !!m && !!m.role);
    const stable = isSystem(list[0]) ? [list[0]] : [];
    const rest = list.slice(stable.length);

    let lead = 0;
    while (lead < rest.length && isSystem(rest[lead])) lead++;
    const extras = rest.slice(0, lead);
    const body = rest.slice(lead);
    if (extras.length > 0) {
        let lastUser = -1;
        for (let i = body.length - 1; i >= 0; i--) {
            if (body[i].role === 'user') { lastUser = i; break; }
        }
        if (lastUser === -1) body.push(...extras);
        else body.splice(lastUser, 0, ...extras);
    }

    const out: Msg[] = [];
    let pending: Msg[] = [];
    const flush = () => {
        if (pending.length === 0) return;
        const text = pending.map((m) => textOf(m.content)).filter((t) => t.trim()).join('\n\n');
        if (text) out.push({ role: 'system', content: text });
        pending = [];
    };
    for (const m of body) {
        if (isSystem(m)) { pending.push(m); continue; }
        // Past the user turn / tool results it precedes, never past an assistant turn.
        if (m.role !== 'user' && m.role !== 'tool') flush();
        out.push(m);
    }
    flush();
    return { stable, body: out };
}

/**
 * On the normalised (Claude-shape) list: keep each system message where the
 * API accepts it (inline), or fold it into the user message before it. Returns
 * the texts that fit neither, for top-level `system`.
 */
export function placeLateSystem(normalized: Msg[], inline: boolean): { messages: Msg[]; lifted: string[] } {
    const messages: Msg[] = [];
    const lifted: string[] = [];
    for (let i = 0; i < normalized.length; i++) {
        const m = normalized[i];
        if (!isSystem(m)) { messages.push(m); continue; }
        const text = textOf(m.content);
        const prev = messages[messages.length - 1];
        const next = normalized[i + 1];
        const afterUser = !!prev && prev.role === 'user';
        if (inline && afterUser && (!next || next.role === 'assistant')) {
            messages.push({ role: 'system', content: text });
        } else if (!inline && afterUser) {
            const own: Block[] = typeof prev.content === 'string'
                ? (prev.content.trim() ? [{ type: 'text', text: prev.content }] : [])
                : Array.isArray(prev.content) ? (prev.content as Block[]) : [];
            messages[messages.length - 1] = { ...prev, content: [...own, { type: 'text', text: `${LATE_SYSTEM_FRAME}\n${text}` }] };
        } else {
            lifted.push(text);
        }
    }
    return { messages, lifted };
}
