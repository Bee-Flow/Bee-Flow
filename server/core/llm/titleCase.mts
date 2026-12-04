/**
 * A chat title in sentence case.
 *
 * Models write "Jaarrekening Klaar E-mail" even when told to use the language's own capitals. A title where every
 * word of three letters or more starts with a capital is turned into sentence case: the first word keeps its
 * capital, and so does a word that is an acronym, has a digit or a capital inside it, or that the person wrote
 * with a capital in the middle of their own message (a name). Everything else becomes lower case. A title that is
 * already in sentence case is returned untouched.
 * Plain string scanning, no regular expression (the person's message is request text).
 */

const SENTENCE_END = new Set(['.', '!', '?']);
const EDGE = new Set(['.', ',', ':', ';', '!', '?', '"', "'", '(', ')', '[', ']', '“', '”', '‘', '’', '…']);

function trimEdges(word: string): string {
    let start = 0;
    let end = word.length;
    while (start < end && EDGE.has(word[start]!)) start += 1;
    while (end > start && EDGE.has(word[end - 1]!)) end -= 1;
    return word.slice(start, end);
}

const isUpper = (ch: string): boolean => ch !== ch.toLowerCase() && ch === ch.toUpperCase();
const isLetter = (ch: string): boolean => ch.toLowerCase() !== ch.toUpperCase();
const lettersOf = (word: string): string[] => [...word].filter(isLetter);

/** The words the person wrote with a capital that is not just the start of a sentence. */
function namesIn(source: string): Set<string> {
    const names = new Set<string>();
    let atStart = true;
    for (const raw of source.split(' ').flatMap(part => part.split('\n'))) {
        if (!raw) continue;
        const word = trimEdges(raw);
        if (word && !atStart && isUpper(word[0]!)) names.add(word);
        atStart = SENTENCE_END.has(raw[raw.length - 1]!);
    }
    return names;
}

/** True for a word that keeps its capitals: an acronym, a word with a digit, or a capital inside it. */
function keepsCapitals(word: string): boolean {
    const letters = lettersOf(word);
    if (letters.length >= 2 && letters.every(isUpper)) return true;
    if ([...word].some(ch => ch >= '0' && ch <= '9')) return true;
    return letters.slice(1).some(isUpper);
}

function isTitleCase(words: string[]): boolean {
    const long = words.map(trimEdges).filter(w => lettersOf(w).length >= 3);
    return long.length >= 2 && long.every(w => isUpper(w[0]!));
}

export function sentenceCaseTitle(title: string, source = ''): string {
    // 'New Chat' is the placeholder other code compares against.
    if (title === 'New Chat') return title;
    const words = title.split(' ');
    if (words.length < 2 || !isTitleCase(words)) return title;
    const names = namesIn(source);
    return words.map((word, i) => {
        if (i === 0 || !word) return word;
        const core = trimEdges(word);
        if (!core || names.has(core) || keepsCapitals(core)) return word;
        return word.toLowerCase();
    }).join(' ');
}
