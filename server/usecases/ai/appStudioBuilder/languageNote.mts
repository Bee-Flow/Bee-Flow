/**
 * App Studio Builder: the language the person reads Bee Flow in, as a machine note of the turn.
 *
 * The prompts say "in the user's language", but everything else the model reads (the prompt, the
 * catalogue, tool results, the notes) is English, and a Dutch person who asked for a calendar and a
 * measure got English answers turn after turn. The note names the language of their account (or of
 * their browser: i18n/personLocale.mts), so the model knows it even before they write a word in it.
 * It rides the turn's user message, never the cached system prompt.
 */

export const LANGUAGE_NOTE_PREFIX = '[LANGUAGE — machine-generated]';

/** The English name of a language tag ("nl-NL" -> "Dutch"), or the tag when the runtime does not know it. */
function languageName(tag: string): string {
    try {
        return new Intl.DisplayNames(['en'], { type: 'language' }).of(tag.split(/[-_]/)[0]) || tag;
    } catch {
        return tag;
    }
}

/** A language tag as it may reach the prompt: letters, digits, "-" and "_" only (it can come from a request header). */
function cleanTag(locale: unknown): string {
    const text = typeof locale === 'string' ? locale.trim().slice(0, 35) : '';
    const ok = (c: string): boolean => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '-' || c === '_';
    return [...text].every(ok) ? text : '';
}

/** The note for a person who reads in `locale`; null when there is no language to name. */
export function renderLanguageNote(locale: string | null | undefined): string | null {
    const tag = cleanTag(locale);
    if (!tag) return null;
    const name = languageName(tag);
    return `${LANGUAGE_NOTE_PREFIX}\nThe person reads Bee Flow in ${name} (${tag}). Write every reply, question and plan to them in ${name}, also when tool results, notes and the catalogue are in English; answer in another language only when they write to you in it. `
        + `That includes every short line you write between tool calls while you work ("I'll add the chart now.", "That did not fit, I'll try it another way."): the person reads each one as it streams, so each is a plain ${name} sentence, also right after an English tool result or refusal, and never repeats a tool's English message, a tool name or a key. Keys and ids in tool calls stay as they are.`;
}
