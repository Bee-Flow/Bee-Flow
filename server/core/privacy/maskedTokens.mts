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

/** The first placeholder in a text, or null. */
function tokenInText(text: string): string | null {
    let open = text.indexOf('[');
    while (open !== -1) {
        const close = text.indexOf(']', open + 1);
        if (close === -1) return null;
        const inner = text.slice(open + 1, close);
        if (inner.length <= MAX_TOKEN && isTokenBody(inner)) return `[${inner}]`;
        open = text.indexOf('[', open + 1);
    }
    return null;
}

/** Every placeholder in a text, in order (at most `max`). */
export function maskedTokensIn(text: string, max = 50): string[] {
    const found: string[] = [];
    let open = text.indexOf('[');
    while (open !== -1 && found.length < max) {
        const close = text.indexOf(']', open + 1);
        if (close === -1) break;
        const inner = text.slice(open + 1, close);
        if (inner.length <= MAX_TOKEN && isTokenBody(inner)) found.push(`[${inner}]`);
        open = text.indexOf('[', open + 1);
    }
    return found;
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
    let open = text.indexOf('[');
    while (open !== -1) {
        const close = text.indexOf(']', open + 1);
        if (close === -1) break;
        const inner = text.slice(open + 1, close);
        if (inner.length <= MAX_TOKEN && isTokenBody(inner)) {
            // A hyphen that only glued the placeholder to a word goes with it: "[organization_6]-dossier" is "dossier",
            // "dossier-[organization_6]" is "dossier".
            const glued = text[close + 1] === '-';
            const before = text.slice(at, open);
            out += !glued && before.endsWith('-') ? before.slice(0, -1) : before;
            at = glued ? close + 2 : close + 1;
        }
        open = text.indexOf('[', close + 1);
    }
    out += text.slice(at);
    return out === text ? text : out.split(' ').filter((w, i, all) => w !== '' || i === 0 || i === all.length - 1).join(' ').trim();
}
