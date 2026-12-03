/**
 * The results of a workbook's formulas, computed by the product's own formula engine
 * (shared/expr/sheet.mjs: no dependency, the engine the Documents spreadsheet editor uses) for
 * the formulas whose stored result is missing or stale.
 *
 *   const model = new FormulaModel(reader, { recompute: stalePartsSet })
 *   model.results(part)          Map "row:col" -> EvalValue | null (null: the engine cannot
 *                                compute it the way Excel does), for every formula cell of the
 *                                sheet that has to be computed; null when the sheet is too large
 *   model.valueAt(part, r, c)    what a cell holds: its value, stored result or computed result
 *
 * A formula with a stored result is read as that result, unless its sheet is in `recompute`
 * (an edit changed what it reads): then it is computed again. Each sheet is read once, when a
 * formula or a caller first needs it. Text that the engine would read as a number or a
 * boolean is passed as a text formula, so a SUM leaves it out as Excel does.
 *
 * What the engine computes: arithmetic, percentages, comparisons, "&", and the functions of
 * SHEET_FUNCTIONS (SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, ROUND, ROUNDUP, ROUNDDOWN, ABS, IF,
 * AND, OR, NOT, SUMIF(S), COUNTIF(S), AVERAGEIF(S), IFERROR, VLOOKUP, TODAY, NOW, DATE, text
 * functions), across sheets. Everything else gives null (./formulaEngineText.mts), and so does
 * every formula that reads such a cell. Sheets above OFFICE_FORMULA_EVAL_MAX_CELLS cells are
 * not computed.
 */
import { evaluateSheet } from '../../../../shared/expr/sheet.mjs';
import { readConstant } from '../../../../shared/expr/sheetValues.mjs';
import { rawValue, readCell, type RawValue } from './cellRead.mts';
import { cellName, inRange, type CellRange } from './cellRef.mts';
import { engineFormula, type EngineSheets } from './formulaEngineText.mts';
import { officeFormulaEvalMaxCells } from '../limits.mts';
import type { WorkbookReader } from './reader.mts';
import { scanSheet } from './sheetScan.mts';
import { firstChild } from '../xmlSpans.mts';

export type EvalValue =
    | { kind: 'number'; value: number }
    | { kind: 'string'; value: string }
    | { kind: 'boolean'; value: boolean }
    | { kind: 'error'; value: string };

/** A cell the engine must not compute: its formula reads it as an error it cannot place. */
const UNSUPPORTED = '=#';
/** Errors that mean "the engine could not follow this", not a result Excel would show. */
const CANNOT: ReadonlySet<string> = new Set(['#NAME?', '#ERROR!', '#REF!', '#CIRC!']);
/** Error values the engine can produce itself. */
const ERROR_FORMULAS: Readonly<Record<string, string>> = Object.freeze({ '#DIV/0!': '=1/0', '#VALUE!': '="x"*1' });
/** Longest text passed as a text formula (the engine parses formulas up to 2000 characters). */
const MAX_TEXT_FORMULA = 1990;

interface SheetInput {
    alias: string;
    part: string;
    rows: number;
    cols: number;
    tooBig: boolean;
    cells: Record<string, string>;
    /** Constants and stored results, by "row:col". */
    values: Map<string, EvalValue>;
    /** The cells the engine computes, by engine name ("F2") -> "row:col". */
    formulas: Map<string, string>;
}

const keyOf = (row: number, col: number): string => `${row}:${col}`;

/**
 * True when the sheet holds more than `cap` cells (0: no cap): the cell tags inside sheetData
 * counted with plain searches for "<c " and "<c>" (and "<c/>"), the sheet's prefix included.
 */
function exceedsCells(source: string, cap: number): boolean {
    if (cap <= 0) return false;
    const data = source.indexOf('sheetData');
    const open = source.lastIndexOf('<', data);
    if (data < 0 || open < 0) return false;
    const tag = source.slice(open, data) + 'c';
    const end = source.indexOf('sheetData', data + 9);
    const stop = end < 0 ? source.length : end;
    let count = 0;
    for (const pattern of [`${tag} `, `${tag}>`, `${tag}/`]) {
        for (let i = source.indexOf(pattern, data); i >= 0 && i < stop; i = source.indexOf(pattern, i + pattern.length)) {
            count += 1;
            if (count > cap) return true;
        }
    }
    return false;
}

function constantValue(raw: RawValue): EvalValue | null {
    switch (raw.kind) {
        case 'number': return { kind: 'number', value: Number(raw.value) };
        case 'boolean': return { kind: 'boolean', value: Boolean(raw.value) };
        case 'error': return { kind: 'error', value: String(raw.value) };
        case 'string': return raw.value === '' || raw.value === null ? null : { kind: 'string', value: String(raw.value) };
        default: return null;
    }
}

/** A value as engine input text. */
function engineText(value: EvalValue): string {
    if (value.kind === 'number') return String(value.value);
    if (value.kind === 'boolean') return value.value ? 'TRUE' : 'FALSE';
    if (value.kind === 'error') return Object.hasOwn(ERROR_FORMULAS, value.value) ? ERROR_FORMULAS[value.value] as string : UNSUPPORTED;
    const text = value.value;
    const plain = !text.startsWith('=') && readConstant(text, undefined).value === text;
    if (plain) return text;
    return text.length > MAX_TEXT_FORMULA ? UNSUPPORTED : `="${text.split('"').join('""')}"`;
}

function resultOf(r: { value: unknown; error: string | null } | undefined): EvalValue | null {
    if (!r) return null;
    if (r.error) return CANNOT.has(r.error) ? null : { kind: 'error', value: r.error };
    const v = r.value;
    if (typeof v === 'number') return Number.isFinite(v) ? { kind: 'number', value: v } : { kind: 'error', value: '#NUM!' };
    if (typeof v === 'boolean') return { kind: 'boolean', value: v };
    if (typeof v === 'string') return { kind: 'string', value: v };
    return { kind: 'number', value: 0 };
}

export interface FormulaModelOptions {
    /** Worksheet parts whose formulas are computed again, their stored results set aside. */
    recompute?: ReadonlySet<string>;
    /** Per part in `recompute`: only these cells ("row:col") are computed again; the others keep their stored result. */
    recomputeCells?: ReadonlyMap<string, ReadonlySet<string>>;
    now?: Date;
    maxCells?: number;
}

export class FormulaModel {
    readonly #reader: WorkbookReader;
    readonly #recompute: ReadonlySet<string>;
    readonly #recomputeCells: ReadonlyMap<string, ReadonlySet<string>> | null;
    readonly #now: Date | undefined;
    readonly #maxCells: number;
    readonly #inputs = new Map<number, SheetInput>();
    readonly #results = new Map<string, Map<string, EvalValue | null> | null>();
    readonly #workbook: Record<string, Record<string, string> | undefined>;

    constructor(reader: WorkbookReader, options: FormulaModelOptions = {}) {
        this.#reader = reader;
        this.#recompute = options.recompute ?? new Set();
        this.#recomputeCells = options.recomputeCells ?? null;
        this.#now = options.now;
        this.#maxCells = options.maxCells ?? officeFormulaEvalMaxCells();
        this.#workbook = new Proxy({}, {
            get: (_target, key) => {
                if (typeof key !== 'string' || !key.startsWith('WS_')) return undefined;
                const input = this.#input(Number(key.slice(3)));
                return input && !input.tooBig ? input.cells : undefined;
            },
        });
    }

    #indexOfPart(part: string): number {
        return this.#reader.wb.sheets.findIndex((s) => s.part === part);
    }

    #sheets(own: SheetInput): EngineSheets {
        const { wb } = this.#reader;
        const indexOf = (name: string): number => wb.sheets.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
        return {
            alias: (name) => {
                const i = indexOf(name);
                return i >= 0 && this.#input(i) ? `WS_${i}` : null;
            },
            extent: (name) => {
                const other = name === null ? own : this.#input(indexOf(name));
                return { rows: other?.rows ?? 0, cols: other?.cols ?? 0 };
            },
            date1904: wb.date1904,
        };
    }

    #input(index: number): SheetInput | null {
        const known = this.#inputs.get(index);
        if (known) return known;
        const entry = this.#reader.wb.sheets[index];
        if (!entry || entry.kind !== 'worksheet' || !entry.part || !this.#reader.draft.hasPart(entry.part)) return null;
        const source = this.#reader.draft.text(entry.part);
        const input: SheetInput = { alias: `WS_${index}`, part: entry.part, rows: 0, cols: 0, tooBig: false, cells: {}, values: new Map(), formulas: new Map() };
        this.#inputs.set(index, input);
        if (exceedsCells(source, this.#maxCells)) {
            input.tooBig = true;
            return input;
        }
        const scan = scanSheet(source, { partName: entry.part, wantRow: () => true });
        input.rows = scan.used?.bottom ?? 0;
        input.cols = scan.used?.right ?? 0;
        this.#fill(input, scan);
        return input;
    }

    /** Whether the formula in this cell is computed again (its stored result set aside). */
    #againIn(part: string): (key: string) => boolean {
        if (!this.#recompute.has(part)) return () => false;
        const only = this.#recomputeCells ? this.#recomputeCells.get(part) ?? new Set<string>() : null;
        return (key) => !only || only.has(key);
    }

    #fill(input: SheetInput, scan: ReturnType<typeof scanSheet>): void {
        const env = this.#reader.envOf(scan);
        const again = this.#againIn(input.part);
        const spilled = (row: number, col: number): boolean => scan.arrays.some((a) => inRange(a, row, col));
        const sheets = this.#sheets(input);
        for (const row of scan.rows.values()) {
            for (const cell of row.cells) {
                const name = cellName(cell.row, cell.col);
                const f = firstChild(cell.el, 'f');
                const stored = constantValue(rawValue(cell, env));
                const isFormula = Boolean(f) || spilled(cell.row, cell.col);
                if (stored && (!isFormula || !again(keyOf(cell.row, cell.col)))) {
                    input.values.set(keyOf(cell.row, cell.col), stored);
                    input.cells[name] = engineText(stored);
                    continue;
                }
                if (!isFormula) continue;
                input.formulas.set(name, keyOf(cell.row, cell.col));
                const reading = f ? readCell(cell, env) : null;
                const text = reading?.formula !== undefined && reading.formulaKind !== 'array' ? engineFormula(reading.formula, sheets) : null;
                input.cells[name] = text ?? UNSUPPORTED;
            }
        }
    }

    /** The computed result of every formula of the sheet that has to be computed; null when the sheet is too large. */
    results(part: string): Map<string, EvalValue | null> | null {
        if (this.#results.has(part)) return this.#results.get(part) ?? null;
        const index = this.#indexOfPart(part);
        const input = index >= 0 ? this.#input(index) : null;
        let out: Map<string, EvalValue | null> | null = null;
        if (input && !input.tooBig) {
            out = new Map();
            if (input.formulas.size) {
                const options = { workbook: this.#workbook, activeSheet: input.alias, ...(this.#now ? { now: this.#now } : {}) };
                const done = evaluateSheet(input.cells, options) as Record<string, { value: unknown; error: string | null }>;
                for (const [name, key] of input.formulas) out.set(key, resultOf(done[name]));
            }
        }
        this.#results.set(part, out);
        return out;
    }

    /** What a cell holds: a constant, a stored result or a computed one; null for an empty cell or one that cannot be computed. */
    valueAt(part: string, row: number, col: number): EvalValue | null {
        const index = this.#indexOfPart(part);
        const input = index >= 0 ? this.#input(index) : null;
        if (!input || input.tooBig) return null;
        const key = keyOf(row, col);
        return input.values.get(key) ?? this.results(part)?.get(key) ?? null;
    }

    /** Every non-empty value inside `range` of the sheet; null when the sheet is too large. */
    valuesIn(part: string, range: CellRange): EvalValue[] | null {
        const index = this.#indexOfPart(part);
        const input = index >= 0 ? this.#input(index) : null;
        if (!input || input.tooBig) return null;
        const out: EvalValue[] = [];
        const add = (key: string, value: EvalValue | null | undefined): void => {
            const [r, c] = key.split(':').map(Number) as [number, number];
            if (value && inRange(range, r, c)) out.push(value);
        };
        for (const [key, value] of input.values) add(key, value);
        for (const [key, value] of this.results(part) ?? []) add(key, value);
        return out;
    }
}
