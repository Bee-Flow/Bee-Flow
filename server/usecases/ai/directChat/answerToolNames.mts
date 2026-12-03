/**
 * The names of the file tools never reach the person: in the final answer a name in brackets ("(undo_file_change)")
 * goes, and a name in the running text ("`undo_file_change`", "undo_file_change") becomes what it does as a noun
 * phrase ("het terugzetten van de vorige versie"), in the answer's language (Dutch or English, from its common words).
 * Plain string scans.
 *
 *   withoutToolNames(text)   the text with the file tools' names put in person words; the same string when none is there
 */
import { languageOfText } from '../../../integrations/pdfDeliveryName.mts';

type Words = { nl: string; en: string };

/** What each file tool does, as the answer can say it. */
const PERSON_WORDS: Readonly<Record<string, Words>> = Object.freeze({
    undo_file_change: { nl: 'het terugzetten van de vorige versie', en: 'a step back to the previous version' },
    office_edit: { nl: 'een aanpassing van het bestand', en: 'an edit of the file' },
    office_inspect: { nl: 'een blik in het bestand', en: 'a look into the file' },
    view_file_pages: { nl: 'een blik op de pagina\'s', en: 'a look at the pages' },
    show_file: { nl: 'het openen van het bestand', en: 'opening the file' },
    extract_file_images: { nl: 'het uitlezen van de afbeeldingen', en: 'reading out the pictures' },
});

const NAMES = Object.keys(PERSON_WORDS);

/** Whether a character belongs to a tool-like name. */
const isNameChar = (c: string | undefined): boolean => !!c && ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_');

/** The text with every standalone `name` (optionally in backticks) handled: dropped when bracketed, else replaced. */
function replaceName(text: string, name: string, words: string): string {
    let out = '';
    let from = 0;
    for (let at = text.indexOf(name, from); at >= 0; at = text.indexOf(name, from)) {
        const end = at + name.length;
        if (isNameChar(text[at - 1]) || isNameChar(text[end])) {
            out += text.slice(from, end);
            from = end;
            continue;
        }
        const ticked = text[at - 1] === '`' && text[end] === '`';
        const start = ticked ? at - 1 : at;
        const stop = ticked ? end + 1 : end;
        if (text[start - 1] === '(' && text[stop] === ')') {
            const space = text[start - 2] === ' ' ? 1 : 0;
            out += text.slice(from, start - 1 - space);
            from = stop + 1;
            continue;
        }
        out += text.slice(from, start) + words;
        from = stop;
    }
    return out + text.slice(from);
}

export function withoutToolNames(text: string): string {
    if (!text || !NAMES.some((n) => text.includes(n))) return text;
    const lang = languageOfText(text) === 'nl' ? 'nl' : 'en';
    let out = text;
    for (const name of NAMES) if (out.includes(name)) out = replaceName(out, name, (PERSON_WORDS[name] as Words)[lang]);
    return out;
}
