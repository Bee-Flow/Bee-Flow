/**
 * Shown cell values in the reader's language, as a spreadsheet program set to that language
 * shows them: the number separators (nl 1.134,70; en 1,134.70), the short date of the
 * locale-dependent built-in formats 14 and 22 (nl 02-12-2026, en 02/12/2026), month and day
 * names, TRUE/FALSE and (in Dutch) the error values.
 *
 *   const loc = displayLocale('nl-NL')        cached per language
 *   localNumber('1,134.70', loc)              '1.134,70'  (a separator between digits)
 *   localNames('1-Jul-26', loc)               '1-jul-26'
 *
 * English follows the product's English: day before month.
 */

export interface DisplayLocale {
    lang: string;
    group: string;
    decimal: string;
    /** Format code for the built-in short date (14); 22 adds " hh:mm". */
    shortDate: string;
    trueText: string;
    falseText: string;
    errors: Readonly<Record<string, string>>;
    /** English month and day names (long and short) -> the language's. */
    names: ReadonlyMap<string, string>;
}

const SHORT_DATES: Readonly<Record<string, string>> = Object.freeze({
    nl: 'dd-mm-yyyy', de: 'dd.mm.yyyy', fr: 'dd/mm/yyyy', es: 'dd/mm/yyyy', it: 'dd/mm/yyyy', pt: 'dd/mm/yyyy', en: 'dd/mm/yyyy',
});
const BOOLEANS: Readonly<Record<string, [string, string]>> = Object.freeze({
    nl: ['WAAR', 'ONWAAR'], de: ['WAHR', 'FALSCH'], fr: ['VRAI', 'FAUX'], es: ['VERDADERO', 'FALSO'], it: ['VERO', 'FALSO'], pt: ['VERDADEIRO', 'FALSO'],
});
const ERRORS: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
    nl: Object.freeze({ '#DIV/0!': '#DEEL/0!', '#N/A': '#N/B', '#VALUE!': '#WAARDE!', '#NAME?': '#NAAM?', '#REF!': '#VERW!', '#NUM!': '#GETAL!', '#NULL!': '#LEEG!' }),
});

const cache = new Map<string, DisplayLocale>();

/** The language part of a locale tag ('nl-NL' -> 'nl'); 'en' for anything unusable. */
export function displayLanguage(locale: unknown): string {
    if (typeof locale !== 'string') return 'en';
    const tag = locale.trim().toLowerCase();
    let end = 0;
    while (end < tag.length && end < 8 && tag[end] !== '-' && tag[end] !== '_') end += 1;
    const lang = tag.slice(0, end);
    if (!lang || lang === '*') return 'en';
    try {
        return Intl.NumberFormat.supportedLocalesOf([lang]).length ? lang : 'en';
    } catch {
        return 'en';
    }
}

function englishAndLocal(lang: string): Map<string, string> {
    const names = new Map<string, string>();
    if (lang === 'en') return names;
    const pairs: Array<[Intl.DateTimeFormatOptions, number, (i: number) => number]> = [
        [{ month: 'long' }, 12, (i) => Date.UTC(2026, i, 1)],
        [{ month: 'short' }, 12, (i) => Date.UTC(2026, i, 1)],
        [{ weekday: 'long' }, 7, (i) => Date.UTC(2026, 0, 4 + i)],
        [{ weekday: 'short' }, 7, (i) => Date.UTC(2026, 0, 4 + i)],
    ];
    for (const [options, count, at] of pairs) {
        const en = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' });
        const local = new Intl.DateTimeFormat(lang, { ...options, timeZone: 'UTC' });
        for (let i = 0; i < count; i += 1) {
            const text = local.format(at(i));
            names.set(en.format(at(i)), text.endsWith('.') ? text.slice(0, -1) : text);
        }
    }
    return names;
}

export function displayLocale(locale: unknown): DisplayLocale {
    const lang = displayLanguage(locale);
    const known = cache.get(lang);
    if (known) return known;
    const parts = new Intl.NumberFormat(lang === 'en' ? 'en-GB' : lang).formatToParts(12345.6);
    const [trueText, falseText] = BOOLEANS[lang] ?? ['TRUE', 'FALSE'];
    const made: DisplayLocale = {
        lang,
        group: parts.find((p) => p.type === 'group')?.value ?? ',',
        decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.',
        shortDate: SHORT_DATES[lang] ?? 'dd/mm/yyyy',
        trueText, falseText,
        errors: ERRORS[lang] ?? {},
        names: englishAndLocal(lang),
    };
    cache.set(lang, made);
    return made;
}

const isDigit = (ch: string | undefined): boolean => ch !== undefined && ch >= '0' && ch <= '9';

/** A number as formatted in en-US form, with the separators between digits in the language's form. */
export function localNumber(text: string, loc: DisplayLocale): string {
    if (loc.group === ',' && loc.decimal === '.') return text;
    let out = '';
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i] as string;
        const between = (ch === ',' || ch === '.') && isDigit(text[i + 1]) && (isDigit(text[i - 1]) || ch === '.');
        out += between ? (ch === ',' ? loc.group : loc.decimal) : ch;
    }
    return out;
}

const isLetter = (ch: string): boolean => (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z');

/** English month and day names in a formatted date replaced by the language's. */
export function localNames(text: string, loc: DisplayLocale): string {
    if (!loc.names.size) return text;
    let out = '';
    let i = 0;
    while (i < text.length) {
        if (!isLetter(text[i] as string)) {
            out += text[i];
            i += 1;
            continue;
        }
        let j = i;
        while (j < text.length && isLetter(text[j] as string)) j += 1;
        const word = text.slice(i, j);
        out += loc.names.get(word) ?? word;
        i = j;
    }
    return out;
}
