/**
 * The charts of an imported workbook's sheets without cells (a chart sheet, or a worksheet that only holds a chart),
 * moved onto the tab whose cells they read (core/documents/sheetImport.js). A Bee Flow sheet chart reads cells of
 * its own tab (core/documents/sheetChartFields.js), so a simple chart becomes a native chart on its data tab,
 * floating beside the data; anything else stays in the original file, with the reason.
 *
 *   readSheetCharts(buffer, names)                  per sheet name the chart it holds, read from the package
 *                                                   (sheet → drawing → chart parts), or why it is not one we take
 *   placeImportedCharts(found, placed, idOf)        the stored chart configs on the data tabs, and per sheet
 *                                                   whether its chart moved or why not
 *
 * Simple means: one bar/column (clustered or stacked columns), line or pie chart on the sheet, every series a column
 * of numbers on one sheet over the same rows and in adjacent columns, the labels (if any) one column over those rows.
 * A pie reads its first series. Plain string work on the refs, no patterns.
 */
import { openPackage, type OoxmlPackage } from './ooxml/package.mts';
import { rangeName, type CellRange } from './ooxml/xlsx/cellRef.mts';
import { XlsxDraft } from './ooxml/xlsx/draft.mts';
import { parseSheetRef } from './ooxml/xlsx/sheetRef.mts';
import { readWorkbook, relTypeIs } from './ooxml/xlsx/workbook.mts';
import { childElements, descendants, firstChild, textContent, type XmlElement } from './ooxml/xmlSpans.mts';

/** What a Bee Flow sheet can hold: columns A to Z, rows 1 to 2000. */
const COLUMNS = 26;
const ROWS = 2000;
/** Rows between two charts moved onto the same tab (a chart is 14 rows high by default). */
const CHART_STEP = 15;

export interface SheetChart {
    type: 'bar' | 'hbar' | 'stacked' | 'line' | 'pie';
    /** The sheet the chart reads, as the workbook names it. */
    sheet: string;
    dataRange: string;
    categoriesRange?: string;
    title?: string;
}

export type ChartRead = { chart: SheetChart } | { reason: string };

/** The sheet's chart parts: sheet → drawing → chart. */
function chartParts(pkg: OoxmlPackage, part: string): string[] {
    const drawings = pkg.relationships(part).filter((r) => !r.external && r.partName && relTypeIs(r.type, 'drawing'));
    return drawings.flatMap((d) => pkg.relationships(d.partName as string).filter((r) => !r.external && r.partName && relTypeIs(r.type, 'chart')).map((r) => r.partName as string));
}

/** A series ref ("'Q1 data'!$B$2:$B$9") as its sheet and range; null for anything else (several areas, a name). */
function refOf(formula: string): { sheet: string; range: CellRange } | null {
    const ref = parseSheetRef(formula.trim().split('$').join(''));
    return ref?.sheet && ref.range ? { sheet: ref.sheet, range: ref.range } : null;
}

/** The formula of a series part (c:val, c:cat): its numRef / strRef / multiLvlStrRef c:f. */
function formulaOf(el: XmlElement | undefined): string | null {
    if (!el) return null;
    const f = [...descendants(el, 'f')][0];
    return f ? textContent(f) : null;
}

/** The chart type of a chart group, or why it is not one we take. */
function typeOf(group: XmlElement): SheetChart['type'] | { reason: string } {
    const val = (name: string) => {
        const el = firstChild(group, name);
        return el ? el.attributes.find((a) => a.local === 'val')?.value : undefined;
    };
    const grouping = val('grouping') ?? 'clustered';
    if (group.local === 'pieChart') return 'pie';
    if (group.local === 'lineChart' && (grouping === 'standard' || grouping === 'clustered')) return 'line';
    if (group.local === 'barChart') {
        const horizontal = val('barDir') === 'bar';
        if (grouping === 'clustered' || grouping === 'standard') return horizontal ? 'hbar' : 'bar';
        if (grouping === 'stacked' && !horizontal) return 'stacked';
    }
    const name = group.local.endsWith('Chart') ? group.local.slice(0, -'Chart'.length) : group.local;
    return { reason: `it is a ${grouping !== 'clustered' && group.local !== 'pieChart' ? `${grouping} ` : ''}${name} chart; only simple bar, line and pie charts are moved` };
}

/** The chart title written in the chart itself (a title read from a cell is left out). */
function titleOf(chart: XmlElement): string | undefined {
    const title = firstChild(chart, 'title');
    if (!title) return undefined;
    const text = [...descendants(title, 't')].map((t) => textContent(t)).join('').trim();
    return text || undefined;
}

type Ref = { sheet: string; range: CellRange };
const refused = (x: object): x is { reason: string } => 'reason' in x;
const sameSheet = (a: Ref, b: Ref): boolean => a.sheet.toLowerCase() === b.sheet.toLowerCase();

/** The series' columns as one data range, or why they are not one. */
function dataOf(refs: readonly Ref[]): Ref | { reason: string } {
    const first = refs[0] as Ref;
    if (refs.some((r) => !sameSheet(r, first))) return { reason: 'its series read different sheets' };
    if (refs.some((r) => r.range.left !== r.range.right)) return { reason: 'a series runs along a row; a sheet chart reads its series down columns' };
    const adjacent = refs.every((r, k) => r.range.top === first.range.top && r.range.bottom === first.range.bottom && r.range.left === first.range.left + k);
    if (!adjacent) return { reason: 'its series are not adjacent columns over the same rows' };
    return { sheet: first.sheet, range: { ...first.range, right: first.range.left + refs.length - 1 } };
}

/** The labels' column, or why it does not go with the data. */
function labelsOf(series: XmlElement, data: Ref): Ref | null | { reason: string } {
    const formula = formulaOf(firstChild(series, 'cat'));
    if (!formula) return null;
    const cat = refOf(formula);
    if (!cat) return { reason: 'its labels do not read a range of cells' };
    const fits = sameSheet(cat, data) && cat.range.left === cat.range.right && cat.range.top === data.range.top && cat.range.bottom === data.range.bottom;
    return fits ? cat : { reason: 'its labels are not one column beside the same rows' };
}

/** The data and label ranges of a group's series, or why they do not fit a sheet chart. */
function rangesOf(group: XmlElement, type: SheetChart['type']): { sheet: string; data: CellRange; categories: CellRange | null } | { reason: string } {
    const series = childElements(group, 'ser');
    const used = type === 'pie' ? series.slice(0, 1) : series;
    if (!used.length) return { reason: 'it has no series' };
    const values = used.map((s) => refOf(formulaOf(firstChild(s, 'val')) ?? ''));
    if (values.some((v) => !v)) return { reason: 'a series does not read a range of cells' };
    const data = dataOf(values as Ref[]);
    if (refused(data)) return data;
    const labels = labelsOf(used[0] as XmlElement, data);
    let cat: Ref | null = null;
    if (labels) {
        if (refused(labels)) return labels;
        cat = labels;
    }
    if (Math.max(data.range.right, cat?.range.right ?? 0) > COLUMNS || data.range.bottom > ROWS) return { reason: 'it reads cells past column Z or row 2000' };
    return { sheet: data.sheet, data: data.range, categories: cat ? cat.range : null };
}

/** The one chart of a chart part, or why it is not taken. */
function chartOf(pkg: OoxmlPackage, part: string): ChartRead {
    const chart = firstChild(pkg.readXml(part).root, 'chart');
    const plot = chart ? firstChild(chart, 'plotArea') : undefined;
    const groups = plot ? childElements(plot).filter((el) => el.local.endsWith('Chart') || el.local.endsWith('Chart3D')) : [];
    if (!chart || groups.length !== 1) return { reason: groups.length > 1 ? 'it combines several chart types' : 'its chart could not be read' };
    const type = typeOf(groups[0] as XmlElement);
    if (typeof type !== 'string') return type;
    const ranges = rangesOf(groups[0] as XmlElement, type);
    if ('reason' in ranges) return ranges;
    const title = titleOf(chart);
    return {
        chart: {
            type, sheet: ranges.sheet, dataRange: rangeName(ranges.data),
            ...(ranges.categories ? { categoriesRange: rangeName(ranges.categories) } : {}), ...(title ? { title } : {}),
        },
    };
}

/** Per sheet name (of those asked for) the chart it holds, or why it is not taken; a sheet without a chart is left out. */
export async function readSheetCharts(buffer: Buffer, names: readonly string[]): Promise<Record<string, ChartRead>> {
    const out: Record<string, ChartRead> = {};
    if (!names.length) return out;
    const pkg = await openPackage(buffer);
    const wanted = new Set(names);
    for (const entry of readWorkbook(new XlsxDraft(pkg)).sheets) {
        if (!wanted.has(entry.name) || !entry.part || !pkg.hasPart(entry.part)) continue;
        const charts = chartParts(pkg, entry.part);
        if (charts.length > 1) out[entry.name] = { reason: `it holds ${charts.length} charts` };
        else if (charts.length === 1) out[entry.name] = chartOf(pkg, charts[0] as string);
    }
    return out;
}

/** An imported tab: the workbook's sheet name, its id and how much of it holds cells. */
export interface PlacedTab { source: string; tabId: string; tabName: string; rows: number; cols: number }

const columnName = (index: number): string => String.fromCharCode(65 + index);

/** Where the k-th moved chart of a tab floats: one column right of its data, else under it. */
function anchorFor(tab: PlacedTab, k: number): string {
    const col = tab.cols + 1;
    if (col < COLUMNS) return `${columnName(col)}${2 + k * CHART_STEP}`;
    return `A${Math.min(tab.rows + 2 + k * CHART_STEP, ROWS)}`;
}

export interface PlacedCharts {
    /** Chart configs for settings.sheet.charts (sheetChartSpec.js). */
    charts: Array<Record<string, unknown>>;
    converted: Array<{ sheet: string; tab: string }>;
    notConverted: Array<{ sheet: string; reason: string }>;
}

/**
 * The charts found, as sheet charts on the tabs whose cells they read. `size` gives a new chart's stored size
 * (sizeInPx), `newId` its id, `problem` the sheet chart check (chartProblem).
 */
export function placeImportedCharts(
    found: Readonly<Record<string, ChartRead>>, placed: readonly PlacedTab[],
    tools: { newId: () => string; size: () => Record<string, number>; problem: (c: unknown) => string | null },
): PlacedCharts {
    const out: PlacedCharts = { charts: [], converted: [], notConverted: [] };
    const perTab = new Map<string, number>();
    for (const [sheet, read] of Object.entries(found)) {
        if ('reason' in read) { out.notConverted.push({ sheet, reason: read.reason }); continue; }
        const tab = placed.find((p) => p.source.toLowerCase() === read.chart.sheet.toLowerCase());
        if (!tab) { out.notConverted.push({ sheet, reason: `the sheet it reads ("${read.chart.sheet}") was not imported` }); continue; }
        const k = perTab.get(tab.tabId) ?? 0;
        const { type, dataRange, categoriesRange } = read.chart;
        const config = { id: tools.newId(), ...tools.size(), type, dataRange, ...(categoriesRange ? { categoriesRange } : {}), title: read.chart.title ?? sheet, anchor: anchorFor(tab, k), tab: tab.tabId };
        const problem = tools.problem(config);
        if (problem) { out.notConverted.push({ sheet, reason: problem }); continue; }
        perTab.set(tab.tabId, k + 1);
        out.charts.push(config);
        out.converted.push({ sheet, tab: tab.tabName });
    }
    return out;
}
