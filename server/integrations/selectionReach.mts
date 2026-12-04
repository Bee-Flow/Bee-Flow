/**
 * Whether the person's message itself asks for more than what they selected in the file panel. office_edit takes
 * `outsideSelection: true` only then (./officeEditGuards.mts checkSelection): a selection left attached from an
 * earlier message must not let a "make it nicer" restyle the whole file.
 *
 *   asksBeyondSelection(message, selection, family)
 *       true when the message says the whole file ("alles", "het hele blad", "de hele presentatie", "every slide",
 *       "the whole sheet", …) or names a place outside the selection: a slide ("dia 3", "slide 3") none of whose
 *       objects is selected, a cell or range ("B2", "A1:D9") or a column ("kolom C", "column C") that does not
 *       overlap the selected cells. Plain word scans, no expressions over the text.
 *   saysThisSlide(message)
 *       true when the message speaks of the slide of the selection itself ("deze dia", "this slide"): a selected
 *       shape then holds the rest of its slide too.
 */
import { columnIndex, MAX_ROW, parseRange, rangesOverlap, type CellRange } from '../core/documents/ooxml/xlsx/cellRef.mts';
import { parseSheetRef } from '../core/documents/ooxml/xlsx/sheetRef.mts';
import type { OfficeFormat } from './officeFileToolDefs.mts';

/** Single words that mean the whole file. */
const WHOLE_WORDS: ReadonlySet<string> = new Set(['alles', 'overal', 'everything', 'everywhere', 'throughout', 'whole', 'entire']);
/** Phrases that mean the whole file; the last word may go on ("alle dia" holds "alle dia's"). */
const WHOLE_PHRASES: readonly string[] = [
    'het hele', 'de hele', 'heel het', 'heel de', 'alle dia', 'alle slide', 'alle kolom', 'alle rij', 'alle blad', 'alle tabblad',
    'alle pagina', 'alle cel', 'elke dia', 'iedere dia', 'elk blad', 'ieder blad', 'elke kolom', 'elke pagina',
    'all slide', 'all sheet', 'all column', 'all row', 'all page', 'all cell', 'every slide', 'every sheet', 'every column', 'every page',
];
/** Phrases for the slide the selection is on. */
const THIS_SLIDE_PHRASES: readonly string[] = ['deze dia', 'deze slide', 'dezelfde dia', 'this slide', 'same slide'];
const SLIDE_WORDS: ReadonlySet<string> = new Set(['dia', 'slide', 'dias', "dia's", 'slides']);
const COLUMN_WORDS: ReadonlySet<string> = new Set(['kolom', 'column', 'kolommen', 'columns']);

const isLetter = (c: string): boolean => (c >= 'a' && c <= 'z') || 'áàäâéèëêíìïîóòöôúùüûçñ'.includes(c);
const isDigit = (c: string): boolean => c >= '0' && c <= '9';

/** The message in lower case as words: letters, digits, and the ':' / '-' / '\'' inside a word. */
export function wordsOf(message: string): string[] {
    const out: string[] = [];
    let word = '';
    for (const c of message.toLowerCase()) {
        if (isLetter(c) || isDigit(c) || ((c === ':' || c === '-' || c === '\'') && word)) word += c;
        else if (word) { out.push(word); word = ''; }
    }
    if (word) out.push(word);
    return out.map((w) => (w.endsWith(':') || w.endsWith('-') ? w.slice(0, -1) : w)).filter(Boolean);
}

function saysWholeFile(words: readonly string[]): boolean {
    if (words.some((w) => WHOLE_WORDS.has(w))) return true;
    const text = ` ${words.join(' ')}`;
    return WHOLE_PHRASES.some((p) => text.includes(` ${p}`));
}

/** Whether the message speaks of the slide of the selection ("maak de titel van deze dia ook korter"). */
export function saysThisSlide(message: unknown): boolean {
    const text = ` ${wordsOf(typeof message === 'string' ? message : '').join(' ')} `;
    return THIS_SLIDE_PHRASES.some((p) => text.includes(` ${p} `));
}

/** The numbers in "3", "2-4". */
function numbersOf(word: string): number[] {
    const [a = '', b = a] = word.split('-');
    const from = Number(a);
    const to = Number(b);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to - from > 50) return [];
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/** The slides the message names ("dia 3", "slide 2-4", "dia's 2 en 5"). */
function slidesNamed(words: readonly string[]): number[] {
    const out: number[] = [];
    words.forEach((w, i) => {
        if (!SLIDE_WORDS.has(w)) return;
        for (let k = i + 1; k < Math.min(words.length, i + 5); k += 1) {
            const next = words[k] as string;
            if (next === 'en' || next === 'and' || next === 'tot' || next === 'to') continue;
            const n = numbersOf(next);
            if (!n.length) break;
            out.push(...n);
        }
    });
    return out;
}

const slideOf = (item: string): number => (item.startsWith('s') ? Number(item.slice(1).split('/')[0]) : Number.NaN);

/** Letters at the start of a word, before its first digit. */
const leadingLetters = (w: string): number => { let n = 0; while (n < w.length && isLetter(w[n] as string)) n += 1; return n; };

/** The cell ranges the message names: "B2", "a1:d9", "kolom C"; a word that is a sheet name ("Q3") is not a cell. */
function rangesNamed(words: readonly string[], sheets: ReadonlySet<string>): CellRange[] {
    const out: CellRange[] = [];
    words.forEach((w, i) => {
        if (COLUMN_WORDS.has(w)) {
            const col = columnIndex((words[i + 1] ?? '').toUpperCase());
            if (col && (words[i + 1] ?? '').length <= 2) out.push({ top: 1, bottom: MAX_ROW, left: col, right: col });
            return;
        }
        if (sheets.has(w) || !isDigit(w[w.length - 1] ?? '') || leadingLetters(w) === 0 || leadingLetters(w) > 2) return;
        const range = parseRange(w.toUpperCase());
        if (range) out.push(range);
    });
    return out;
}

function selectedRanges(items: readonly string[], columns: Readonly<Record<string, string>> | undefined): CellRange[] {
    const refs = [...items, ...Object.values(columns ?? {})];
    return refs.map((r) => parseSheetRef(r)?.range ?? null).filter((r): r is CellRange => !!r);
}

export interface SelectionLike { items: string[]; columns?: Record<string, string> }

/** Whether the message asks for more than the selection (see the top of this file). */
export function asksBeyondSelection(message: unknown, selection: SelectionLike, family: OfficeFormat | null): boolean {
    const words = wordsOf(typeof message === 'string' ? message : '');
    if (!words.length) return false;
    if (saysWholeFile(words)) return true;
    if (family === 'pptx') {
        const selected = new Set(selection.items.map(slideOf).filter((n) => Number.isInteger(n)));
        return slidesNamed(words).some((n) => !selected.has(n));
    }
    if (family === 'xlsx') {
        const selected = selectedRanges(selection.items, selection.columns);
        const sheets = new Set(selection.items.map((r) => parseSheetRef(r)?.sheet?.toLowerCase() ?? '').filter(Boolean));
        return rangesNamed(words, sheets).some((r) => !selected.some((s) => rangesOverlap(s, r)));
    }
    return false;
}
