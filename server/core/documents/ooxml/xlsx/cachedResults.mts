/**
 * After an edit that changed values or formulas, the stored results of the formulas it made
 * stale are written again: the formulas the edit wrote and every formula that reads a cell it
 * wrote, directly or through other formulas (./formulaDependents.mts), on the sheets that can
 * read them (./staleResults.mts). Every other formula keeps the result the file stored, byte
 * for byte, so an edit never changes what an untouched cell shows. Each stale formula the
 * product's formula engine can compute (./formulaEval.mts) gets that result as its stored value, so the
 * file panel, the AI's next look and an office suite that does not recalculate on opening all
 * show it. A formula the engine cannot compute, and every cell an array formula spills into,
 * keeps no stored result: an office suite computes it when it opens the file. The caller also
 * sets fullCalcOnLoad, so Excel replaces every stored result with its own.
 *
 *   writeCachedResults(draft, wb, changedParts, { written?, now? })
 *     written: part -> the ranges the edit wrote ('all' = the whole sheet); without it every
 *              formula on the stale sheets is computed again
 *     -> refs of the cells whose stored result changed ("Data!F2:G2", one per row run)
 */
import { cellRefs } from './editReview.mts';
import type { XlsxDraft } from './draft.mts';
import { parseRange, inRange, type CellRange } from './cellRef.mts';
import { dirtyCells, type WrittenCells } from './formulaDependents.mts';
import { FormulaModel, type EvalValue } from './formulaEval.mts';
import { WorkbookReader } from './reader.mts';
import { staleSheetParts } from './staleResults.mts';
import type { WorkbookInfo } from './workbook.mts';
import { attributeValue, decodeXmlText, escapeText, walkXml, type XmlElement } from '../xmlSpans.mts';
import { deleteSpan, insertAt, removeAttribute, replaceSpan, setAttribute, type Splice } from '../xmlEdit.mts';

interface FormulaCell { c: XmlElement; f: XmlElement | null; v: XmlElement | null; row: number; col: number }

/** The formula cells of a worksheet and the cells array formulas spill into, with their spans. */
function formulaCells(source: string): FormulaCell[] {
    const out: FormulaCell[] = [];
    const arrays: CellRange[] = [];
    let cell: FormulaCell | null = null;
    walkXml(source, {
        open: (el) => {
            if (el.local === 'c' && el.depth === 3) {
                const ref = parseRange(attributeValue(el, 'r') ?? '');
                cell = { c: el, f: null, v: null, row: ref?.top ?? 0, col: ref?.left ?? 0 };
            }
            if (cell && el.depth === 4 && el.local === 'f' && attributeValue(el, 't') === 'array') {
                const ref = parseRange(attributeValue(el, 'ref') ?? '');
                if (ref) arrays.push(ref);
            }
        },
        close: (el) => {
            if (!cell) return;
            if (el.depth === 4 && el.local === 'v') cell.v = el;
            if (el.depth === 4 && el.local === 'f') cell.f = el;
            if (el.depth !== 3) return;
            const current: FormulaCell = cell;
            if (current.f || arrays.some((a) => inRange(a, current.row, current.col))) out.push(current);
            cell = null;
        },
    });
    return out;
}

/** The <v> removed, and a t attribute that only described the stored result. */
function clearSplices(cell: FormulaCell): Splice[] {
    if (!cell.v) return [];
    const out: Splice[] = [deleteSpan(cell.v.span)];
    const t = attributeValue(cell.c, 't');
    if (t === 'str' || t === 'b' || t === 'e' || t === 'n') out.push(removeAttribute(cell.c, 't') as Splice);
    return out;
}

function valueText(value: EvalValue): string {
    if (value.kind === 'number') {
        const clean = Number(value.value.toPrecision(15));
        return Object.is(clean, -0) ? '0' : String(clean);
    }
    if (value.kind === 'boolean') return value.value ? '1' : '0';
    return value.value;
}

const TYPE: Readonly<Record<EvalValue['kind'], string | null>> = Object.freeze({ number: null, string: 'str', boolean: 'b', error: 'e' });

function writeSplices(source: string, cell: FormulaCell, value: EvalValue): Splice[] {
    const text = escapeText(valueText(value));
    const out: Splice[] = [];
    const type = TYPE[value.kind];
    const t = attributeValue(cell.c, 't');
    if (type && t !== type) out.push(setAttribute(source, cell.c, 't', type));
    if (!type && t !== undefined) out.push(removeAttribute(cell.c, 't') as Splice);
    if (cell.v) {
        const p = cell.v.prefix ? `${cell.v.prefix}:` : '';
        out.push(replaceSpan(cell.v.span, `<${p}v>${text}</${p}v>`));
    } else if (cell.f) {
        const p = cell.c.prefix ? `${cell.c.prefix}:` : '';
        out.push(insertAt(cell.f.span.end, `<${p}v>${text}</${p}v>`));
    }
    return out;
}

/** True when the stored text differs from the new result (numbers compared with a tolerance). */
function differs(source: string, cell: FormulaCell, value: EvalValue): boolean {
    if (!cell.v) return false;
    const old = decodeXmlText(source.slice(cell.v.inner.start, cell.v.inner.end));
    if (value.kind === 'number') {
        const n = Number(old);
        return old === '' || !Number.isFinite(n) || Math.abs(n - value.value) > 1e-9 * Math.max(1, Math.abs(n));
    }
    return old !== valueText(value);
}

/** True when the cell already stores exactly this result with the right type. */
function storedAlready(source: string, cell: FormulaCell, value: EvalValue): boolean {
    if (!cell.v) return false;
    const t = attributeValue(cell.c, 't');
    return (t ?? null) === TYPE[value.kind] && decodeXmlText(source.slice(cell.v.inner.start, cell.v.inner.end)) === valueText(value);
}

export function writeCachedResults(draft: XlsxDraft, wb: WorkbookInfo, changedParts: ReadonlySet<string>, options: { now?: Date; written?: WrittenCells } = {}): string[] {
    const stale = staleSheetParts(draft, wb, changedParts);
    const dirty = options.written ? dirtyCells(draft, wb, options.written, stale) : null;
    const model = new FormulaModel(new WorkbookReader(draft), { recompute: stale, ...(dirty ? { recomputeCells: dirty } : {}), ...(options.now ? { now: options.now } : {}) });
    const refs: string[] = [];
    for (const sheet of wb.sheets) {
        const part = sheet.part;
        if (!part || !stale.has(part)) continue;
        const source = draft.text(part);
        const again = dirty ? dirty.get(part) ?? new Set<string>() : null;
        const { splices, moved } = sheetSplices(source, model.results(part), again);
        if (splices.length) draft.splice(part, splices);
        if (moved.length) refs.push(...cellRefs(sheet.name, moved));
    }
    return refs;
}

/**
 * The splices that store the new results of one sheet, and the cells whose result moved.
 * `again`: the cells to write ("row:col"); null for every formula of the sheet.
 */
function sheetSplices(source: string, results: Map<string, EvalValue | null> | null, again: ReadonlySet<string> | null): { splices: Splice[]; moved: Array<{ row: number; col: number }> } {
    const splices: Splice[] = [];
    const moved: Array<{ row: number; col: number }> = [];
    for (const cell of formulaCells(source)) {
        const key = `${cell.row}:${cell.col}`;
        if (again && !again.has(key)) continue;
        const value = cell.f ? results?.get(key) ?? null : null;
        if (!value) {
            splices.push(...clearSplices(cell));
            continue;
        }
        if (differs(source, cell, value)) moved.push({ row: cell.row, col: cell.col });
        if (!storedAlready(source, cell, value)) splices.push(...writeSplices(source, cell, value));
    }
    return { splices, moved };
}
