/**
 * What hangs off a sheet through its relationships, for the overview and for
 * warnings: the charts it shows (and the ranges each chart reads), the pivot
 * tables on it (with the range their cache reads), and its comments.
 *
 *   sheetCharts(draft, sheetPart)   [{ part, title, ranges: ["'Data'!$B$2:$B$9", ...] }]
 *   sheetPivots(draft, sheetPart)   [{ part, name, source, refreshOnLoad }]
 *   commentCount(draft, sheetPart)
 *   chartsReading(draft, wb, sheet, row)   charts whose ranges on `sheet` end at `row`
 */
import { parseRange } from './cellRef.mts';
import type { XlsxDraft } from './draft.mts';
import { FormulaSyntaxError } from './formulaLexer.mts';
import { formulaReferences } from './formulaRewrite.mts';
import { relTypeIs, type WorkbookInfo } from './workbook.mts';
import { attributeValue, descendants, firstChild, walkXml } from '../xmlSpans.mts';

export interface ChartInfo {
    part: string;
    title: string;
    ranges: string[];
}

export interface PivotInfo {
    part: string;
    name: string;
    /** "Sheet!A1:D20", a table or name, or '' when the cache reads something else. */
    source: string;
    refreshOnLoad: boolean;
}

function related(draft: XlsxDraft, source: string, suffix: string): string[] {
    return draft.relationships(source)
        .filter((r) => !r.external && r.partName && relTypeIs(r.type, suffix) && draft.hasPart(r.partName))
        .map((r) => r.partName as string);
}

function chartInfo(draft: XlsxDraft, part: string): ChartInfo {
    const ranges: string[] = [];
    let title = '';
    let inTitle = 0;
    walkXml(draft.text(part), {
        open: (el) => {
            if (el.local === 'title') inTitle += 1;
        },
        close: (el) => {
            if (el.local === 'title') inTitle -= 1;
        },
        node: (n) => {
            if (n.kind !== 'text' || !n.parent) return;
            if (n.parent.local === 'f') ranges.push(n.text);
            else if (inTitle && n.parent.local === 't') title += n.text;
        },
    }, { partName: part });
    return { part, title, ranges };
}

export function sheetCharts(draft: XlsxDraft, sheetPart: string): ChartInfo[] {
    const out: ChartInfo[] = [];
    for (const drawing of related(draft, sheetPart, 'drawing')) {
        for (const chart of related(draft, drawing, 'chart')) out.push(chartInfo(draft, chart));
    }
    return out;
}

function pivotSource(draft: XlsxDraft, cachePart: string): { source: string; refreshOnLoad: boolean } {
    const root = draft.xml(cachePart).root;
    const ws = firstChild(firstChild(root, 'cacheSource') ?? root, 'worksheetSource');
    const sheet = ws ? attributeValue(ws, 'sheet') : undefined;
    const ref = ws ? attributeValue(ws, 'ref') : undefined;
    const name = ws ? attributeValue(ws, 'name') : undefined;
    const source = ref ? `${sheet ? `${sheet}!` : ''}${ref}` : (name ?? '');
    const refresh = attributeValue(root, 'refreshOnLoad');
    return { source, refreshOnLoad: refresh === '1' || refresh === 'true' };
}

export function sheetPivots(draft: XlsxDraft, sheetPart: string): PivotInfo[] {
    return related(draft, sheetPart, 'pivotTable').map((part) => {
        const cache = related(draft, part, 'pivotCacheDefinition')[0];
        const { source, refreshOnLoad } = cache ? pivotSource(draft, cache) : { source: '', refreshOnLoad: false };
        return { part, name: attributeValue(draft.xml(part).root, 'name') ?? '', source, refreshOnLoad };
    });
}

export function commentCount(draft: XlsxDraft, sheetPart: string): number {
    let count = 0;
    for (const part of related(draft, sheetPart, 'comments')) {
        const list = firstChild(draft.xml(part).root, 'commentList');
        if (list) count += [...descendants(list, 'comment')].length;
    }
    return count;
}

/** Titles (or part names) of charts anywhere in the workbook that read a range on `sheet` ending at `row`. */
export function chartsReading(draft: XlsxDraft, wb: WorkbookInfo, sheet: string, row: number): string[] {
    const out = new Set<string>();
    for (const s of wb.sheets) {
        if (!s.part || !draft.hasPart(s.part)) continue;
        for (const chart of sheetCharts(draft, s.part)) {
            if (chart.ranges.some((f) => endsAt(f, sheet, row))) out.add(chart.title || chart.part);
        }
    }
    return [...out];
}

function endsAt(formula: string, sheet: string, row: number): boolean {
    try {
        return formulaReferences(formula).some((r) => r.sheet.toLowerCase() === sheet.toLowerCase() && parseRange(r.ref)?.bottom === row);
    } catch (err) {
        if (err instanceof FormulaSyntaxError) return false;
        throw err;
    }
}

