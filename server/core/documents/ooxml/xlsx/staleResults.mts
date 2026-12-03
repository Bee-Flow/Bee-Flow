/**
 * Which sheets hold formula results that an edit made stale. Excel recalculates the whole
 * workbook anyway (fullCalcOnLoad), but LibreOffice and the editors built on it keep a
 * stored result as it is and compute only formulas that have none, so the results on these
 * sheets are written again or removed (./cachedResults.mts).
 *
 * Decided per sheet: a sheet whose values changed, and every sheet with a formula that reads
 * such a sheet (directly, through a defined name or a table, or through a function that can
 * read anywhere such as INDIRECT), until nothing more is reached.
 *
 *   staleSheetParts(draft, wb, changedParts)   the worksheet parts it changed -> the stale parts
 */
import type { XlsxDraft } from './draft.mts';
import { FormulaSyntaxError, tokenizeFormula, type FormulaToken } from './formulaLexer.mts';
import { allTables } from './tables.mts';
import type { WorkbookInfo } from './workbook.mts';
import { decodeXmlText, walkXml } from '../xmlSpans.mts';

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

/** The sheets (lower case) the formulas of one worksheet read; stops at the first formula that can read anywhere. */
function readsOf(source: string, own: string, index: NameIndex): Set<string> {
    const reads = new Set<string>();
    walkXml(source, {
        close: (el) => {
            if (reads.has(ANY) || el.depth !== 4 || el.local !== 'f' || el.selfClosing) return;
            for (const s of sheetsRead(decodeXmlText(source.slice(el.inner.start, el.inner.end)), own, index)) reads.add(s);
        },
    });
    return reads;
}

/**
 * The worksheet parts whose formula results the edit made stale: the parts it changed, and
 * every sheet whose formulas read one of those, until nothing more is reached.
 */
export function staleSheetParts(draft: XlsxDraft, wb: WorkbookInfo, changedParts: ReadonlySet<string>): Set<string> {
    const index = nameIndex(draft, wb);
    const sheets = wb.sheets.filter((s) => s.kind === 'worksheet' && s.part && draft.hasPart(s.part));
    const facts = new Map(sheets.map((s) => {
        const part = s.part as string;
        return [part, { name: s.name.toLowerCase(), reads: changedParts.has(part) ? new Set<string>() : readsOf(draft.text(part), s.name, index) }];
    }));
    const stale = new Set<string>([...changedParts].filter((p) => facts.has(p)));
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
    return stale;
}
