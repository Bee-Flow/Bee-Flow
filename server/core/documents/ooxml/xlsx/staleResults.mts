/**
 * Cached formula results that an edit made stale are removed, so every office suite
 * shows computed values when it opens the file. Excel recalculates the whole workbook
 * anyway (fullCalcOnLoad), but LibreOffice and the editors built on it keep a cached
 * result as it is and compute only formulas that have none.
 *
 * Which results are stale is decided per sheet: a sheet whose values changed, and every
 * sheet with a formula that reads such a sheet (directly, through a defined name or a
 * table, or through a function that can read anywhere such as INDIRECT), until nothing
 * more is reached. On those sheets the cached result of every formula cell (and of every
 * cell an array formula spills into) is removed; the formulas themselves stay.
 *
 *   clearStaleResults(draft, wb, changedParts)   the worksheet parts it changed
 */
import type { XlsxDraft } from './draft.mts';
import { parseRange, inRange, type CellRange } from './cellRef.mts';
import { FormulaSyntaxError, tokenizeFormula, type FormulaToken } from './formulaLexer.mts';
import { allTables } from './tables.mts';
import type { WorkbookInfo } from './workbook.mts';
import { attributeValue, decodeXmlText, walkXml, type XmlElement } from '../xmlSpans.mts';
import { deleteSpan, type Splice } from '../xmlEdit.mts';

/** Marks a formula that can read any sheet. */
const ANY = '*';
const READS_ANYWHERE = new Set(['INDIRECT']);

interface NameIndex {
    names: Map<string, Set<string>>;
    tables: Map<string, string>;
}

/** The sheets one token reads (lower case). */
function tokenSheets(t: FormulaToken, formula: string, own: string, index: NameIndex, depth: number): Iterable<string> {
    if (t.prefix?.external) return [];
    if (t.kind === 'function') return READS_ANYWHERE.has(t.text.toUpperCase()) ? [ANY] : [];
    if (t.kind === 'ref' || (t.kind === 'error' && t.prefix)) return (t.prefix?.sheets ?? [own]).map((s) => s.toLowerCase());
    if (t.kind === 'structured') {
        const body = t.bodyStart ?? t.start;
        return [index.tables.get(formula.slice(body, formula.indexOf('[', body)).toLowerCase()) ?? own.toLowerCase()];
    }
    return t.kind === 'name' ? nameSheets(t.text, index, depth) : [];
}

/** The sheets (lower case) a formula reads; ANY when it cannot be told. */
function sheetsRead(formula: string, own: string, index: NameIndex, depth = 0): Set<string> {
    const out = new Set<string>();
    let tokens: FormulaToken[];
    try {
        tokens = tokenizeFormula(formula);
    } catch (err) {
        if (err instanceof FormulaSyntaxError) return new Set([ANY]);
        throw err;
    }
    for (const t of tokens) for (const s of tokenSheets(t, formula, own, index, depth)) out.add(s);
    return out;
}

function nameSheets(name: string, index: NameIndex, depth: number): Set<string> {
    const local = name.includes('!') ? name.slice(name.lastIndexOf('!') + 1) : name;
    const sheets = index.names.get(local.toLowerCase());
    if (sheets && depth < 1) return sheets;
    return index.tables.has(local.toLowerCase()) ? new Set([index.tables.get(local.toLowerCase()) as string]) : new Set([ANY]);
}

function nameIndex(draft: XlsxDraft, wb: WorkbookInfo): NameIndex {
    const tables = new Map<string, string>();
    for (const t of allTables(draft, wb)) {
        tables.set(t.displayName.toLowerCase(), t.sheet.toLowerCase());
        tables.set(t.name.toLowerCase(), t.sheet.toLowerCase());
    }
    const index: NameIndex = { names: new Map(), tables };
    for (const d of wb.definedNames) {
        const own = d.localSheetId === null ? '' : (wb.sheets[d.localSheetId]?.name ?? '');
        const read = sheetsRead(d.formula, own, { names: new Map(), tables }, 1);
        const key = d.name.toLowerCase();
        const merged = index.names.get(key) ?? new Set<string>();
        for (const s of read) merged.add(s || ANY);
        index.names.set(key, merged);
    }
    return index;
}

interface SheetFormulas {
    reads: Set<string>;
    /** Splices that remove the cached results. */
    clear: Splice[];
}

/**
 * One walk of a worksheet: the cached results to remove and, when `needReads` (a sheet the
 * edit did not change itself), the sheets its formulas read; reading stops at the first
 * formula that can read anywhere.
 */
function readSheet(source: string, own: string, index: NameIndex, needReads: boolean): SheetFormulas {
    const reads = new Set<string>();
    const clear: Splice[] = [];
    const arrays: CellRange[] = [];
    let cell: { el: XmlElement; v: XmlElement | null; f: boolean; row: number; col: number } | null = null;
    walkXml(source, {
        open: (el) => {
            if (el.local === 'c' && el.depth === 3) {
                const ref = parseRange(attributeValue(el, 'r') ?? '');
                cell = { el, v: null, f: false, row: ref?.top ?? 0, col: ref?.left ?? 0 };
            }
            if (cell && el.depth === 4 && el.local === 'f') {
                cell.f = true;
                const ref = attributeValue(el, 't') === 'array' ? parseRange(attributeValue(el, 'ref') ?? '') : null;
                if (ref) arrays.push(ref);
            }
        },
        close: (el) => {
            if (!cell) return;
            if (el.depth === 4 && el.local === 'v') cell.v = el;
            if (needReads && !reads.has(ANY) && el.depth === 4 && el.local === 'f' && !el.selfClosing) {
                for (const s of sheetsRead(decodeXmlText(source.slice(el.inner.start, el.inner.end)), own, index)) reads.add(s);
            }
            if (el.depth !== 3) return;
            const spilled = !cell.f && arrays.some((a) => inRange(a, cell?.row ?? 0, cell?.col ?? 0));
            if ((cell.f || spilled) && cell.v) clear.push(...clearSplices(cell.el, cell.v));
            cell = null;
        },
    });
    return { reads, clear };
}

/** The <v> removed, and a t attribute that only described the cached result. */
function clearSplices(c: XmlElement, v: XmlElement): Splice[] {
    const out: Splice[] = [deleteSpan(v.span)];
    const t = c.attributes.find((a) => a.name === 't');
    if (t && (t.value === 'str' || t.value === 'b' || t.value === 'e' || t.value === 'n')) {
        const before = c.attributes[c.attributes.indexOf(t) - 1];
        out.push(deleteSpan({ start: before ? before.span.end : c.openTag.start + 1 + c.name.length, end: t.span.end }));
    }
    return out;
}

export function clearStaleResults(draft: XlsxDraft, wb: WorkbookInfo, changedParts: ReadonlySet<string>): string[] {
    const index = nameIndex(draft, wb);
    const sheets = wb.sheets.filter((s) => s.kind === 'worksheet' && s.part && draft.hasPart(s.part));
    const facts = new Map(sheets.map((s) => {
        const part = s.part as string;
        return [part, { name: s.name.toLowerCase(), ...readSheet(draft.text(part), s.name, index, !changedParts.has(part)) }];
    }));
    const stale = new Set<string>(changedParts);
    let grew = true;
    while (grew) {
        grew = false;
        const staleNames = new Set([...stale].map((p) => facts.get(p)?.name));
        for (const [part, f] of facts) {
            if (stale.has(part)) continue;
            if (f.reads.has(ANY) || [...f.reads].some((s) => staleNames.has(s))) {
                stale.add(part);
                grew = true;
            }
        }
    }
    const changed: string[] = [];
    for (const part of stale) {
        const clear = facts.get(part)?.clear ?? [];
        if (!clear.length) continue;
        draft.splice(part, clear);
        changed.push(part);
    }
    return changed;
}
