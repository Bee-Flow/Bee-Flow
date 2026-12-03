// How a cell's text fits its column in the panel's grid, the way a spreadsheet shows it: text runs on over the
// empty cells beside it (left-aligned to the right, right-aligned to the left, centred both ways) up to the next cell
// with something in it, a merged block or the frozen edge; wrapped text stays in its cell. Numbers never run on: a
// General number too wide is rounded to fit (scientific when rounding would leave nothing), any other number too wide
// fills its cell with "#". The full text stays available (title, accessible name).
import type { GridCell, GridStyle } from '@/api/queries/filePreviews';
import { cellKey, type GridGeometry, type Merges } from './gridLayout';

/** px the text may run on to the left and to the right of its own cell. */
export interface Spill { left: number; right: number }

export interface SpillInput {
    g: GridGeometry;
    merges: Merges;
    styles: readonly GridStyle[];
    cells: ReadonlyMap<number, GridCell> | undefined;
    row: number;
    col: number;
}

/** Columns looked at on each side. */
const MAX_RUN = 40;
/** Horizontal padding of a cell (px-1 on both sides). */
const PAD = 8;
/** A digit's width as a share of the font size: a little narrow, so a number that fits is never shown as "#". */
const DIGIT_EM = 0.55;

/** A displayed number, date or amount: a digit and no letter. */
export function isNumberText(text: string): boolean {
    return /\d/.test(text) && !/\p{L}/u.test(text);
}

function runWidth(input: SpillInput, dir: 1 | -1): number {
    const { g, merges, cells, row, col } = input;
    const frozen = g.frozenCols;
    let width = 0;
    for (let c = col + dir, n = 0; c >= 1 && c <= g.columns && n < MAX_RUN; c += dir, n += 1) {
        if ((col <= frozen) !== (c <= frozen)) break;
        const key = cellKey(row, c);
        if (cells?.get(c)?.text || merges.covered.has(key) || merges.anchors.has(key)) break;
        width += g.widths[c] ?? 0;
    }
    return width;
}

/** The alignment of a cell whose text may run on; null for one that stays in its cell. */
function runningAlign(input: SpillInput): string | null {
    const cell = input.cells?.get(input.col);
    const text = cell?.text ?? '';
    if (!text || isNumberText(text) || input.merges.anchors.has(cellKey(input.row, input.col))) return null;
    const style = cell?.style === undefined ? undefined : input.styles[cell.style];
    return style?.wrap ? null : style?.horizontal ?? 'left';
}

const SPILLS: Readonly<Record<string, (input: SpillInput) => Spill>> = Object.freeze({
    left: (input: SpillInput) => ({ left: 0, right: runWidth(input, 1) }),
    general: (input: SpillInput) => ({ left: 0, right: runWidth(input, 1) }),
    right: (input: SpillInput) => ({ left: runWidth(input, -1), right: 0 }),
    center: (input: SpillInput) => {
        const side = Math.min(runWidth(input, -1), runWidth(input, 1));
        return { left: side, right: side };
    },
});

/** How far a cell's text runs on over its empty neighbours; null when it stays in its cell. */
export function spillOf(input: SpillInput): Spill | null {
    const align = runningAlign(input);
    const key = align === 'centerContinuous' ? 'center' : align;
    const how = key !== null && Object.hasOwn(SPILLS, key) ? SPILLS[key] : undefined;
    const spill = how?.(input);
    return spill && (spill.left || spill.right) ? spill : null;
}

/** "2222.5" in the separator the text uses, without trailing zeros. */
function decimalText(value: number, decimals: number, sep: string): string {
    let out = value.toFixed(decimals);
    if (out.includes('.')) out = out.replace(/0+$/, '').replace(/\.$/, '');
    if (out === '-0') out = '0';
    return out.replace('.', sep);
}

/** Scientific notation as a spreadsheet writes it: "1,2E-05", "-1E+10". */
function scientificText(value: number, digits: number, sep: string): string {
    const [mantissa = '0', exponent = '0'] = value.toExponential(digits).split('e');
    const exp = Number(exponent);
    const m = mantissa.includes('.') ? mantissa.replace(/0+$/, '').replace(/\.$/, '') : mantissa;
    return `${m.replace('.', sep)}E${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
}

/** A General number rounded to at most `chars` characters; null when even that does not fit. */
function roundedGeneral(text: string, chars: number): string | null {
    const sep = text.includes(',') ? ',' : '.';
    const value = Number(text.replace(',', '.'));
    if (!Number.isFinite(value)) return null;
    const decimals = text.length - text.indexOf(sep) - 1;
    for (let d = text.includes(sep) ? decimals - 1 : -1; d >= 0; d -= 1) {
        const out = decimalText(value, d, sep);
        if (out.length > chars) continue;
        if (value !== 0 && Number(out.replace(',', '.')) === 0) break;
        return out;
    }
    for (let d = 5; d >= 0; d -= 1) {
        const out = scientificText(value, d, sep);
        if (out.length <= chars) return out;
    }
    return null;
}

const isDigits = (part: string): boolean => part.length > 0 && [...part].every((c) => c >= '0' && c <= '9');

/** Digits with at most one decimal separator ("." or ","), and an optional leading minus: a General number. */
function isGeneralNumber(text: string): boolean {
    const body = text.startsWith('-') ? text.slice(1) : text;
    const parts = body.split(body.includes(',') ? ',' : '.');
    return parts.length <= 2 && parts.every(isDigits);
}

/** A displayed number as it fits a cell `width` px wide in a `fontPx` font. */
export function fitNumber(text: string, width: number, fontPx: number): string {
    const chars = Math.max(1, Math.floor((width - PAD) / (fontPx * DIGIT_EM)));
    if (text.length <= chars) return text;
    const general = isGeneralNumber(text) ? roundedGeneral(text, chars) : null;
    return general ?? '#'.repeat(chars);
}
