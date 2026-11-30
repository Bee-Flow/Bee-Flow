/**
 * Does a team chat message or a comment mention Bee by name?
 *
 * The screens call the AI "Bee" and teach `@Bee`. `@ai` and `@assistant` are
 * still accepted: people kept typing them, and messages stored before the
 * rename carry them. A mention is `@` plus one of these names, not glued to a
 * word or another `@` before it (`me@bee.example`, `@@bee`), and not running
 * on into a longer word or a hyphenated name after it (`@beekeeper`,
 * `@ai-team`). Plain string operations: this reads text a member typed.
 */

export const BEE_MENTION_NAMES: readonly string[] = Object.freeze(['bee', 'ai', 'assistant']);

/** ASCII letters, digits and `_`: what a name may not run on into. */
function isWordChar(ch: string): boolean {
    const c = ch.charCodeAt(0);
    return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
}

function mentionAt(text: string, at: number): boolean {
    const before = at > 0 ? text[at - 1] : '';
    if (before && (before === '@' || isWordChar(before))) return false;
    const rest = text.slice(at + 1).toLowerCase();
    return BEE_MENTION_NAMES.some((name) => {
        if (!rest.startsWith(name)) return false;
        const after = rest.charAt(name.length);
        return !after || (after !== '-' && !isWordChar(after));
    });
}

export function mentionsBee(content: unknown): boolean {
    if (typeof content !== 'string') return false;
    for (let at = content.indexOf('@'); at !== -1; at = content.indexOf('@', at + 1)) {
        if (mentionAt(content, at)) return true;
    }
    return false;
}
