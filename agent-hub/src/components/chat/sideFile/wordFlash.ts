// The paragraphs a new version of a Word file changed, found on the pages of the panel: the pages are
// the converter's PDF, which has no paragraph ids, so each changed paragraph (its ref and its text,
// from the server) is looked up in the page's text layer by its text and outlined as one box.
//
// The comparison keeps letters and digits only (NFKC, lower case): the PDF splits a paragraph into
// lines and runs, hyphenates long words at a line end, and puts list numbers in front, none of which
// the document's text has.
import type { Box } from '@/api/queries/filePreviews';

/** One run of the page's text layer, with its box as fractions of the page. */
export interface TextRun { text: string; box: Box }

/** Folded characters a paragraph's start (or end, on the next page) must match to be found. */
const EDGE = 40;
/** A folded text shorter than this matches too much to mean anything. */
const MIN_FOLDED = 3;
/** The shortest part of a paragraph that splits over pages still looked for on its own. */
const MIN_EDGE = 12;

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** The text as it is compared: NFKC, lower case, letters and digits only. */
export function foldText(text: string): string {
    let out = '';
    for (const ch of text.normalize('NFKC').toLowerCase()) if (LETTER_OR_DIGIT.test(ch)) out += ch;
    return out;
}

interface Folded { text: string; owner: number[] }

function foldRuns(runs: readonly TextRun[]): Folded {
    let text = '';
    const owner: number[] = [];
    runs.forEach((run, i) => {
        const f = foldText(run.text);
        text += f;
        for (let k = 0; k < f.length; k += 1) owner.push(i);
    });
    return { text, owner };
}

/** The longest start of the paragraph (at least MIN_EDGE characters) found on the page, extended as far as it keeps matching. */
function headSpan(page: string, paragraph: string): [number, number] | null {
    for (let n = Math.min(EDGE, paragraph.length); n >= MIN_EDGE; n -= 1) {
        const at = page.indexOf(paragraph.slice(0, n));
        if (at < 0) continue;
        let k = n;
        while (at + k < page.length && k < paragraph.length && page[at + k] === paragraph[k]) k += 1;
        return [at, at + k];
    }
    return null;
}

/** The longest end of the paragraph (at least MIN_EDGE characters) found on the page, extended back as far as it keeps matching. */
function tailSpan(page: string, paragraph: string): [number, number] | null {
    for (let n = Math.min(EDGE, paragraph.length); n >= MIN_EDGE; n -= 1) {
        const at = page.indexOf(paragraph.slice(-n));
        if (at < 0) continue;
        let start = at;
        let p = paragraph.length - n;
        while (start > 0 && p > 0 && page[start - 1] === paragraph[p - 1]) { start -= 1; p -= 1; }
        return [start, at + n];
    }
    return null;
}

/** Where on the page a paragraph's folded text lies: whole, its start running to the page's end, or its end from the page's start. */
function spanOf(page: string, paragraph: string): [number, number] | null {
    if (paragraph.length < MIN_FOLDED) return null;
    const whole = page.indexOf(paragraph);
    if (whole >= 0) return [whole, whole + paragraph.length];
    if (paragraph.length < MIN_EDGE) return null;
    return headSpan(page, paragraph) ?? tailSpan(page, paragraph);
}

function unionOf(boxes: readonly Box[]): Box {
    const left = Math.min(...boxes.map((b) => b[0]));
    const top = Math.min(...boxes.map((b) => b[1]));
    const right = Math.max(...boxes.map((b) => b[0] + b[2]));
    const bottom = Math.max(...boxes.map((b) => b[1] + b[3]));
    return [left, top, right - left, bottom - top];
}

/** The box of each paragraph found among the runs of one page (a paragraph not on it is left out). */
export function paragraphBoxes(runs: readonly TextRun[], paragraphs: ReadonlyArray<{ ref: string; text: string }>): Array<{ ref: string; box: Box }> {
    const page = foldRuns(runs);
    const out: Array<{ ref: string; box: Box }> = [];
    for (const p of paragraphs) {
        const span = spanOf(page.text, foldText(p.text));
        if (!span) continue;
        const owners = new Set(page.owner.slice(span[0], span[1]));
        const boxes = [...owners].map((i) => (runs[i] as TextRun).box);
        if (boxes.length) out.push({ ref: p.ref, box: unionOf(boxes) });
    }
    return out;
}
