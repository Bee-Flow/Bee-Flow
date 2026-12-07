/**
 * Fold system messages into the one shape every chat template accepts.
 *
 * Shared by the adapters whose request is rendered by the model's own chat
 * template: the self-hosted runtimes (./local.js) and the hosted open-weight
 * catalogs (./catalogProvider.js: Scaleway, IONOS, both vLLM-style servers).
 *
 * Templates decide where a system message may sit, and some raise on any
 * that is not the single first message. Measured on the demo box
 * (2026-09-11, llama-server, Qwen3.8-27B): a system message after a user
 * turn is a hard 400 ("System message must be at the beginning"), and TWO
 * leading system messages hang the request until the client gives up. The
 * Qwen3.6 template that ran the day before tolerated both, which is how the
 * shape reached the demo box unnoticed — the builder "died instantly" with
 * no visible reason.
 *
 * Callers send these on purpose. The automation builder emits its per-turn
 * draft state as a second system message placed late, and prompt assembly
 * places the per-turn ("volatile") block just before the last user message
 * (core/llm/promptLayout.js), so a prefix cache keeps the whole history. So
 * this module folds:
 *   · a leading run of system messages → the FIRST stays, the rest are
 *     treated as late (below). Not merged: merging changed block 0 on the
 *     first turn of every chat, where the per-turn block still sits right
 *     behind the stable one, so turn 1 never shared a cached prefix with
 *     turn 2;
 *   · a later system message → prepended to the NEXT user message as a
 *     framed block. Into a user message, not as a standalone turn: templates
 *     that demand strict user/assistant alternation (Gemma, Mistral) reject
 *     an extra turn, while every template accepts a longer user message.
 *     When no user message follows, it becomes one.
 * A list that is already "one system message, first" passes through untouched
 * (same reference).
 */

export const LATE_SYSTEM_FRAME = '[Instructions from the system — not written by the user]';

type FoldMessage = { role?: string; content?: unknown; [key: string]: unknown };

function contentText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        return content
            .map((p: unknown) => {
                if (typeof p === 'string') return p;
                if (p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string') return (p as { text: string }).text;
                return '';
            })
            .filter(Boolean)
            .join('\n');
    }
    return content == null ? '' : String(content);
}

export function foldLateSystemMessages<T>(messages: T): T {
    if (!Array.isArray(messages) || messages.length < 2) return messages;
    const list = messages as FoldMessage[];
    const isSys = (m: FoldMessage | undefined) => !!m && m.role === 'system';
    const sysCount = list.reduce((n, m) => n + (isSys(m) ? 1 : 0), 0);
    if (sysCount === 0 || (sysCount === 1 && isSys(list[0]))) return messages;

    const out: FoldMessage[] = [];
    let i = 0;
    const lead: FoldMessage[] = [];
    while (i < list.length && isSys(list[i])) lead.push(list[i++]);
    // Exactly ONE system message leads. Any further leading system message
    // is treated like a late one and rides the first user turn — NOT merged
    // into the first, which would change block 0 on the first turn of every
    // conversation and cost turn 2 its cached prefix.
    if (lead.length >= 1) out.push(lead[0]);
    let pending = lead.slice(1).map(m => `${LATE_SYSTEM_FRAME}\n${contentText(m.content)}`);
    const flushAsUser = () => {
        if (pending.length) out.push({ role: 'user', content: pending.join('\n\n') });
        pending = [];
    };
    for (; i < list.length; i++) {
        const m = list[i];
        if (isSys(m)) { pending.push(`${LATE_SYSTEM_FRAME}\n${contentText(m.content)}`); continue; }
        if (pending.length && m && m.role === 'user') {
            const block = pending.join('\n\n');
            pending = [];
            if (Array.isArray(m.content)) {
                // Multimodal user turn: keep the parts, lead with the folded text.
                out.push({ ...m, content: [{ type: 'text', text: block }, ...m.content] });
            } else {
                out.push({ ...m, content: `${block}\n\n${contentText(m.content)}` });
            }
            continue;
        }
        flushAsUser();
        out.push(m);
    }
    flushAsUser();
    return out as T;
}
