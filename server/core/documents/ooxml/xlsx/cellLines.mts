/**
 * Cells as compact text lines, the way the model reads a sheet (inspect "cells", the
 * selection block, the lines after an edit):
 *
 *   A2:E2 | "Naam" | 12.5 | =B2*C2 → 30 | 2026-01-03 | _×2 | TRUE
 *
 * The line starts with the span from its first to its last cell with data; text is quoted,
 * numbers are as stored, dates ISO, a formula shows its cached result after "→" ("→ ?" when
 * an edit cleared it), "_" is one empty cell and "_×3" a run of three. With a StyleLegend a
 * cell whose look is not plain gets a key ("·s1") explained by one legend line.
 */
import { cellName, columnLetters, type CellRange } from './cellRef.mts';
import { readCell, type ReadEnv } from './cellRead.mts';
import { lookWords, type CellLooks } from './cellLook.mts';
import type { CellInfo, RowInfo } from './sheetScan.mts';
import { attributeValue } from '../xmlSpans.mts';

export const PENDING_NOTE = 'note: "→ ?" is a formula without a stored result (new, or changed by an edit here); Excel calculates it when the file is opened. It is not empty.';

/** Characters of one text value before it is cut. */
const MAX_TEXT = 160;

export function clip(text: string, max = MAX_TEXT): string {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Style keys for the looks used in a block of lines. */
export class StyleLegend {
    readonly #keys = new Map<string, string>();
    readonly #looks: CellLooks;

    constructor(looks: CellLooks) {
        this.#looks = looks;
    }

    /** '·s1' for a cell format that is not plain, '' otherwise. */
    keyOf(style: number | null): string {
        const words = lookWords(this.#looks.of(style));
        if (!words) return '';
        let key = this.#keys.get(words);
        if (!key) this.#keys.set(words, (key = `s${this.#keys.size + 1}`));
        return `·${key}`;
    }

    line(): string {
        if (!this.#keys.size) return '';
        return `styles: ${[...this.#keys].map(([words, key]) => `${key} ${words}`).join(' · ')}`;
    }
}

function plainValue(kind: string, value: unknown): string {
    if (value === null || value === undefined) return '';
    if (kind === 'string') return JSON.stringify(clip(String(value)));
    if (kind === 'boolean') return value ? 'TRUE' : 'FALSE';
    return String(value);
}

/** One cell as its token. */
export function cellToken(cell: CellInfo, env: ReadEnv): string {
    const r = readCell(cell, env);
    if (r.formula !== undefined) {
        const result = r.value === null ? '?' : plainValue(r.kind, r.value);
        return `=${clip(r.formula, 120)} → ${result}`;
    }
    return plainValue(r.kind, r.value);
}

export interface LineOptions {
    legend?: StyleLegend | null;
    /** Keep cells that hold no value but carry a look (with a legend only). */
    formatted?: boolean;
}

/** The line of one row within `range`, or null when the row has nothing there. */
export function rowLine(row: RowInfo, range: CellRange, env: ReadEnv, options: LineOptions = {}): string | null {
    const legend = options.legend ?? null;
    const cells = row.cells.filter((c) => c.col >= range.left && c.col <= range.right && (c.hasData || (legend && options.formatted && legend.keyOf(c.style))));
    if (!cells.length) return null;
    const tokens: string[] = [];
    let last = 0;
    for (const cell of cells) {
        const gap = last ? cell.col - last - 1 : 0;
        if (gap === 1) tokens.push('_');
        else if (gap > 1) tokens.push(`_×${gap}`);
        const key = legend ? legend.keyOf(cell.style) : '';
        tokens.push(`${cell.hasData ? cellToken(cell, env) : '_'}${key}`);
        last = cell.col;
    }
    const first = cells[0] as CellInfo;
    const span = first.col === last ? cellName(row.r, last) : `${cellName(row.r, first.col)}:${cellName(row.r, last)}`;
    const hidden = attributeValue(row.el, 'hidden');
    return `${span} | ${tokens.join(' | ')}${hidden === '1' || hidden === 'true' ? ' (hidden row)' : ''}`;
}

/** "C, F:G" for a list of hidden columns inside the range, '' when none. */
export function hiddenColumnsIn(range: CellRange, hidden: (col: number) => boolean): string {
    const out: string[] = [];
    let start = 0;
    for (let col = range.left; col <= range.right + 1; col += 1) {
        const h = col <= range.right && hidden(col);
        if (h && !start) start = col;
        if (!h && start) {
            out.push(start === col - 1 ? columnLetters(start) : `${columnLetters(start)}:${columnLetters(col - 1)}`);
            start = 0;
        }
        if (out.length > 20) break;
    }
    return out.join(', ');
}
