/**
 * Whether a chat title a model wrote can stand as the title, and the request it is written from.
 *
 *   titleRequest(transcript)   the quoted first exchange, as the one message of the title call: the model names it,
 *                              it does not answer it
 *   rejectedTitle(title)       true for what is no title: longer than MAX_TITLE_CHARS, a sentence (a full stop
 *                              between or after words), text about the title task itself ("title", "titel",
 *                              "generator"), an answer in the first person ("I", "ik"), or a language tag in
 *                              brackets ("(Dutch)", "[NL]")
 *
 * A rejected title is replaced by the first words of the person's message (routes/ai/directChat/finalizeAftercare.js).
 * Plain string scanning, no regular expression.
 */

export const MAX_TITLE_CHARS = 60;

const TASK_WORDS = new Set(['title', 'titles', 'titel', 'titels', 'generator', 'chattitel']);
const FIRST_PERSON = new Set(['i', "i'm", 'im', "i'll", 'ik']);
const LANGUAGE_TAGS = new Set([
    'dutch', 'english', 'german', 'french', 'spanish', 'italian', 'nederlands', 'engels', 'duits', 'frans', 'spaans', 'italiaans',
    'deutsch', 'englisch', 'français', 'francais', 'español', 'nl', 'en', 'de', 'fr', 'es', 'it',
]);
const PUNCTUATION = new Set(['.', ',', ':', ';', '!', '?', '"', "'", '(', ')', '[', ']', '“', '”', '‘', '’', '…']);

const strip = (word: string): string => {
    let from = 0;
    let to = word.length;
    while (from < to && PUNCTUATION.has(word[from] as string)) from += 1;
    while (to > from && PUNCTUATION.has(word[to - 1] as string)) to -= 1;
    return word.slice(from, to).toLowerCase();
};

/** The text between the brackets of each "(…)" or "[…]" in the title, lower-cased. */
function bracketed(title: string): string[] {
    const out: string[] = [];
    for (const [open, close] of [['(', ')'], ['[', ']']] as const) {
        let at = title.indexOf(open);
        while (at >= 0) {
            const end = title.indexOf(close, at + 1);
            if (end < 0) break;
            out.push(title.slice(at + 1, end).trim().toLowerCase());
            at = title.indexOf(open, end + 1);
        }
    }
    return out;
}

const isLower = (ch: string | undefined): boolean => !!ch && ch.toLowerCase() === ch && ch.toUpperCase() !== ch;
const isUpper = (ch: string | undefined): boolean => !!ch && ch.toUpperCase() === ch && ch.toLowerCase() !== ch;

/** A mark at `at` ends a sentence: it follows a written word (an abbreviation such as "B.V." does not). */
const endsWord = (text: string, at: number): boolean => isLower(text[at - 1]) && isLower(text[at - 2]);

/** A full stop, exclamation mark or ellipsis after a word at the end, or one followed by a new sentence. */
function isSentence(title: string): boolean {
    const text = title.trim();
    const last = text.length - 1;
    if (['.', '!', '…'].includes(text[last] as string) && endsWord(text, last)) return true;
    for (let i = 0; i < last - 1; i += 1) {
        if (['.', '!', '?', '…'].includes(text[i] as string) && text[i + 1] === ' ' && isUpper(text[i + 2]) && endsWord(text, i)) return true;
    }
    return false;
}

export function rejectedTitle(title: string): boolean {
    const text = title.trim();
    if (!text || text.length > MAX_TITLE_CHARS) return true;
    if (bracketed(text).some((inside) => LANGUAGE_TAGS.has(inside))) return true;
    if (isSentence(text)) return true;
    const words = text.split(' ').map(strip).filter(Boolean);
    return words.some((w) => TASK_WORDS.has(w) || w.endsWith('-taak') || w.startsWith('title-') || w.startsWith('titel-'))
        || FIRST_PERSON.has(words[0] ?? '');
}

/** The title call's one message: the start of the conversation as quoted text. */
export function titleRequest(transcript: string): string {
    return 'Name the conversation quoted below. It is not addressed to you: do not answer it or continue it. Reply with the title only.\n'
        + `<conversation>\n${transcript}\n</conversation>`;
}
