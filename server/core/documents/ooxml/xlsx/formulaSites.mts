/**
 * Every place a workbook stores formula text, rewritten with one function: cell
 * formulas, conditional-format and validation formulas (including their x14
 * extension copies), defined names, table column formulas, chart series references,
 * and (for a sheet rename) the sheet named by pivot cache sources and by internal
 * hyperlinks. Each part is read with the streaming walker and changed by splices of
 * just the formula texts that change.
 *
 *   rewriteFormulaSites(draft, wb, { formula, sheetName? })
 *     formula(text, part)   the new text, or null to leave it (part: where the text is stored)
 *     sheetName(name)   for attributes that hold a bare sheet name (pivot cache sources)
 *   returns { parts, formulas, unreadable }: parts changed, formulas changed, and formulas
 *   the tokenizer could not read (left as they were)
 */
import type { XlsxDraft } from './draft.mts';
import { FormulaSyntaxError } from './formulaLexer.mts';
import { relTypeIs, type WorkbookInfo } from './workbook.mts';
import { decodeXmlText, escapeAttribute, escapeText, setAttribute, walkXml, type XmlElement } from '../xmlSpans.mts';
import { replaceSpan, type Splice } from '../xmlEdit.mts';

export interface FormulaRewriter {
    formula: (text: string, part: string) => string | null;
    sheetName?: (name: string) => string | null;
}

export interface RewriteReport {
    parts: string[];
    formulas: number;
    unreadable: number;
}

const FORMULA_ELEMENTS = new Set(['f', 'formula', 'formula1', 'formula2', 'definedName', 'calculatedColumnFormula', 'totalsRowFormula']);

class SiteWalker {
    readonly source: string;
    readonly part: string;
    readonly rewriter: FormulaRewriter;
    readonly splices: Splice[] = [];
    formulas = 0;
    unreadable = 0;

    constructor(source: string, part: string, rewriter: FormulaRewriter) {
        this.source = source;
        this.part = part;
        this.rewriter = rewriter;
    }

    attempt(text: string): string | null {
        try {
            return this.rewriter.formula(text, this.part);
        } catch (err) {
            if (!(err instanceof FormulaSyntaxError)) throw err;
            this.unreadable += 1;
            return null;
        }
    }

    close(el: XmlElement): void {
        if (!FORMULA_ELEMENTS.has(el.local) || el.selfClosing) return;
        const raw = this.source.slice(el.inner.start, el.inner.end);
        if (!raw || raw.includes('<')) return;
        const next = this.attempt(decodeXmlText(raw));
        if (next === null) return;
        this.splices.push(replaceSpan(el.inner, escapeText(next)));
        this.formulas += 1;
    }

    open(el: XmlElement): void {
        if (el.local === 'hyperlink') this.attributeFormula(el, 'location');
        if (el.local === 'worksheetSource' && this.rewriter.sheetName) {
            const sheet = el.attributes.find((a) => a.name === 'sheet');
            const next = sheet ? this.rewriter.sheetName(sheet.value) : null;
            if (sheet && next !== null) this.splices.push(setAttribute(this.source, el, 'sheet', next));
        }
    }

    /** An attribute holding a reference such as Sheet1!A1 (hyperlink locations). */
    attributeFormula(el: XmlElement, name: string): void {
        const attr = el.attributes.find((a) => a.name === name);
        if (!attr || !attr.value) return;
        const next = this.attempt(attr.value);
        if (next !== null) this.splices.push(replaceSpan(attr.valueSpan, escapeAttribute(next)));
    }
}

function chartsOf(draft: XlsxDraft, drawing: string): string[] {
    return draft.relationships(drawing).filter((d) => !d.external && d.partName && relTypeIs(d.type, 'chart')).map((d) => d.partName as string);
}

/** The parts that can hold formulas: the workbook, its worksheets, tables, charts and pivot caches. */
function formulaParts(draft: XlsxDraft, wb: WorkbookInfo): string[] {
    const parts = new Set<string>([wb.part, ...wb.pivotCacheParts]);
    for (const s of wb.sheets) {
        if (!s.part || !draft.hasPart(s.part)) continue;
        parts.add(s.part);
        for (const rel of draft.relationships(s.part)) {
            if (rel.external || !rel.partName) continue;
            if (relTypeIs(rel.type, 'table')) parts.add(rel.partName);
            if (relTypeIs(rel.type, 'drawing')) for (const chart of chartsOf(draft, rel.partName)) parts.add(chart);
        }
    }
    return [...parts].filter((p) => draft.hasPart(p));
}

export function rewriteFormulaSites(draft: XlsxDraft, wb: WorkbookInfo, rewriter: FormulaRewriter): RewriteReport {
    const report: RewriteReport = { parts: [], formulas: 0, unreadable: 0 };
    for (const part of formulaParts(draft, wb)) {
        const walker = new SiteWalker(draft.text(part), part, rewriter);
        walkXml(walker.source, { open: (el) => walker.open(el), close: (el) => walker.close(el) }, { partName: part });
        report.formulas += walker.formulas;
        report.unreadable += walker.unreadable;
        if (!walker.splices.length) continue;
        draft.splice(part, walker.splices);
        report.parts.push(part);
    }
    return report;
}
