/**
 * Privacy Shield placeholders left in a value: `[person_223]`, `[email_1]`,
 * the shape core/privacy/piiDetection/tokenizer.js mints (`[<category>_<n>]`).
 *
 * The chat restores the tokens of its OWN conversation in a tool's arguments
 * before the tool runs (usecases/ai/directChat/toolExecSteps.js
 * restoreDlpTokens). A token still there afterwards is one this conversation
 * does not know, so its real value is not here: a tool that stores what it is
 * given refuses it instead of saving the placeholder as if it were the value.
 *
 * Plain string scanning, no regular expression: the text is model output.
 */

const MAX_TOKEN = 80;
const isCategoryChar = (ch: string): boolean => (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch === '_';
const isDigit = (ch: string): boolean => ch >= '0' && ch <= '9';

/** Whether `inner` (the text between the brackets) reads `<category>_<number>`. */
function isTokenBody(inner: string): boolean {
    const cut = inner.lastIndexOf('_');
    if (cut < 1 || cut === inner.length - 1) return false;
    const category = inner.slice(0, cut);
    const number = inner.slice(cut + 1);
    return [...category].every(isCategoryChar) && [...number].every(isDigit);
}

// A valid token cannot contain another opening bracket. Only the last
// opening bracket before each close can match, even in nested JSON. Advance
// past that close so the work stays linear for long runs of '['.
function nextToken(text: string, from: number): { open: number; close: number } | null {
    let start = from;
    while (start < text.length) {
        const first = text.indexOf('[', start);
        if (first < 0) return null;
        const close = text.indexOf(']', first + 1);
        if (close < 0) return null;
        const open = text.lastIndexOf('[', close - 1);
        if (close - open <= MAX_TOKEN + 1 && isTokenBody(text.slice(open + 1, close))) return { open, close };
        start = close + 1;
    }
    return null;
}

function tokenInText(text: string): string | null {
    const span = nextToken(text, 0);
    return span ? text.slice(span.open, span.close + 1) : null;
}

/** Every placeholder in a text, in order (at most `max`). */
export function maskedTokensIn(text: string, max = 50): string[] {
    const found: string[] = [];
    let at = 0;
    while (found.length < max) {
        const span = nextToken(text, at);
        if (!span) break;
        at = span.close + 1;
        found.push(text.slice(span.open, at));
    }
    return found;
}

/**
 * A client may replay the values it restored for display. In that case no
 * placeholder survives in the request, but the earlier map is still needed
 * to mask the history before a model sees it. A fresh chat has only system
 * instructions and one user message. Skip binary attachment bodies.
 */
export function needsPriorTokens(messages: Array<{ role?: string; content?: unknown }>): boolean {
    let users = 0;
    for (const message of messages) {
        if (message.role === 'system') continue;
        if (message.role !== 'user' || ++users > 1) return true;
        const content = message.content;
        if (Array.isArray(content)) {
            if (content.some(part => findMaskedToken(part?.text))) return true;
        } else if (findMaskedToken(content)) return true;
    }
    return false;
}

/** The first placeholder anywhere in a value (texts, lists, objects), or null. */
export function findMaskedToken(value: unknown, depth = 0): string | null {
    if (typeof value === 'string') return tokenInText(value);
    if (depth > 4 || !value || typeof value !== 'object') return null;
    for (const item of Array.isArray(value) ? value : Object.values(value)) {
        const found = findMaskedToken(item, depth + 1);
        if (found) return found;
    }
    return null;
}

/**
 * The text with every placeholder taken out, and the spaces around it tidied. For a text a provider outside Bee Flow
 * turns into something people see (an image): a placeholder there is drawn as is, `[organization_6]` on the picture.
 */
export function withoutMaskedTokens(text: string): string {
    let out = '';
    let at = 0;
    while (at < text.length) {
        const span = nextToken(text, at);
        if (!span) break;
        const { open, close } = span;
        // A hyphen gluing the placeholder to a word goes with it.
        const glued = text[close + 1] === '-';
        const before = text.slice(at, open);
        out += !glued && before.endsWith('-') ? before.slice(0, -1) : before;
        at = glued ? close + 2 : close + 1;
    }
    out += text.slice(at);
    return out === text ? text : out.split(' ').filter((w, i, all) => w !== '' || i === 0 || i === all.length - 1).join(' ').trim();
}
