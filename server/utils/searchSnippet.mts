/**
 * The line a search result shows under its title: about 120 characters of the
 * text around the first place the search term occurs, with an ellipsis where
 * the text was cut.
 *
 * Built on the server, where the matching text is: the conversation search
 * reads the matching message there (from conversation_messages, or decrypted
 * in the process for an encrypted conversation), and only this short excerpt
 * goes to the client, never the whole conversation.
 *
 * Matching is plain text, case-insensitive, the same `includes` the in-process
 * search strategies use: no wildcards, no regular expression.
 */

/** Characters of context kept before the term. */
const BEFORE = 40;
/** The longest excerpt, ellipses not counted. */
const LENGTH = 120;

/** Collapse runs of whitespace (newlines from a message, indentation) to one space. */
function flat(text: string): string {
    return text.split(/\s+/).filter(Boolean).join(' ');
}

/**
 * The excerpt of `text` around the first occurrence of `query`, or null when
 * the text does not contain it (a title match has no excerpt of its own).
 */
export function snippetAround(text: unknown, query: string): string | null {
    if (typeof text !== 'string' || !query) return null;
    const plain = flat(text);
    const at = plain.toLowerCase().indexOf(query.toLowerCase());
    if (at < 0) return null;
    const start = Math.max(0, at - BEFORE);
    const end = Math.min(plain.length, start + Math.max(LENGTH, query.length));
    return `${start > 0 ? '…' : ''}${plain.slice(start, end)}${end < plain.length ? '…' : ''}`;
}

/** The readable text of a message's content: a string, or the text parts of a list. */
export function messageText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        return content
            .map((part) => (typeof part === 'string' ? part : (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : '')))
            .filter(Boolean)
            .join(' ');
    }
    return '';
}

export interface MessageMatch {
    snippet: string;
    role: string;
}

/**
 * The first message whose text contains `query`, as an excerpt and the role of
 * who wrote it ('user', 'assistant'); null when none does.
 */
export function matchingMessage(messages: unknown, query: string): MessageMatch | null {
    if (!Array.isArray(messages)) return null;
    for (const m of messages) {
        if (!m || typeof m !== 'object') continue;
        const snippet = snippetAround(messageText((m as { content?: unknown }).content), query);
        if (snippet) {
            const role = (m as { role?: unknown }).role;
            return { snippet, role: typeof role === 'string' ? role : 'user' };
        }
    }
    return null;
}

/** The messages of a legacy blob (a JSON array as text); an empty list when it does not parse. */
export function messagesOfBlob(blob: unknown): unknown[] {
    if (Array.isArray(blob)) return blob;
    if (typeof blob !== 'string') return [];
    try {
        const parsed: unknown = JSON.parse(blob);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}
