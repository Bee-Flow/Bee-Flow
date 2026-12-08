/**
 * add_chart { sheet, type, dataRange, title?, anchor?, seriesIn? }: a native Excel chart in the workbook
 * itself, so a chart asked for in a workbook the chat built or the person attached is a new version of that
 * file, with everything else in it as it was.
 *
 *   type       column (vertical bars) | bar (horizontal bars) | line | pie | area | scatter
 *   dataRange  the header row and the numbers, "A1:D13" or "Data!A1:D13" (read by ./chartData.mts: the first
 *              column holds the labels, every other column is a series named by its header; seriesIn "rows"
 *              turns that a quarter). The data may be on another sheet than the chart.
 *   anchor     the cell of the chart's top-left corner; by default two columns right of the sheet's data, at
 *              the range's first row (another sheet's data: from row 1), moved down past a chart or picture
 *              whose corner is on that cell already
 *
 * The chart part is written by create_spreadsheet's own chart writer (core/documents/office/xlsxCharts.js),
 * reading the cells by reference with their values cached; it sits in the sheet's drawing
 * (./sheetDrawing.mts) at Excel's default size (480 × 288 px) and keeps that size when rows and columns change.
 * A pie chart shows the first series only, and says so.
 */
import { createRequire } from 'node:module';
import { cellName, type CellRange } from './cellRef.mts';
import { readChartData, type ChartData } from './chartData.mts';
import { XlsxArgError, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { A_NS, anchoredCells, appendAnchor, freePartName, nextObjectId, sheetDrawing, XDR_NS } from './sheetDrawing.mts';
import { kindOf, parseSheetRef, sheetRef } from './sheetRef.mts';
import { OFFICE_REL_NS, REL_TYPE_BASE } from './workbook.mts';
import { escapeAttribute } from '../xmlSpans.mts';

const nodeRequire = createRequire(import.meta.url);
const { chartSpaceXml } = nodeRequire('../../office/xlsxCharts.js') as { chartSpaceXml: (chart: { type: string; title?: string }, data: ChartData) => string };

/** The operation's chart types and the writer's names for them. */
const WRITER_TYPE: Readonly<Record<string, string>> = Object.freeze({ column: 'bar', bar: 'hbar', line: 'line', pie: 'pie', area: 'area', scatter: 'scatter' });
const ADD_CHART_TYPES: readonly string[] = Object.keys(WRITER_TYPE);
const C_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const CHART_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml';
/** Excel's default chart size, 480 × 288 px in EMU. */
const WIDTH_EMU = 4_572_000;
const HEIGHT_EMU = 2_743_200;
/** Rows a default chart covers at the default row height (20 px), and one more: where the next one starts. */
const STACK_ROWS = 16;
/** Excel shows at most this many series in one chart. */
const MAX_SERIES = 255;
const MAX_TITLE = 255;

interface ChartArgs { type: string; byRows: boolean; title: string; anchor: { sheet: string | null; row: number; col: number } | null; data: { sheet: string | null; range: CellRange } }

function readType(raw: unknown): string {
    if (typeof raw === 'string' && Object.hasOwn(WRITER_TYPE, raw.trim().toLowerCase())) return raw.trim().toLowerCase();
    throw new XlsxArgError(`"type" must be one of ${ADD_CHART_TYPES.join(', ')} (column: vertical bars, bar: horizontal bars).`);
}

function readTitle(raw: unknown): string {
    if (raw === undefined || raw === null) return '';
    if (typeof raw !== 'string' || raw.trim().length > MAX_TITLE) throw new XlsxArgError(`"title" must be text of at most ${MAX_TITLE} characters.`);
    return raw.trim();
}

function readAnchor(raw: unknown): ChartArgs['anchor'] {
    if (raw === undefined || raw === null || raw === '') return null;
    const ref = parseSheetRef(raw);
    if (!ref?.range || kindOf(ref.range) !== 'cell') throw new XlsxArgError('"anchor" must be one cell, such as "F2": the cell the chart\'s top-left corner sits on.');
    return { sheet: ref.sheet, row: ref.range.top, col: ref.range.left };
}

function readDataRange(raw: unknown): ChartArgs['data'] {
    const ref = parseSheetRef(raw);
    if (!ref?.range) throw new XlsxArgError('add_chart needs "dataRange": the header row and the numbers below it, such as "A1:D13" (or "Data!A1:D13"), with the labels in its first column.');
    return { sheet: ref.sheet, range: ref.range };
}

function readArgs(args: Record<string, unknown>): ChartArgs {
    const type = readType(args.type);
    const seriesIn = args.seriesIn ?? 'columns';
    if (seriesIn !== 'columns' && seriesIn !== 'rows') throw new XlsxArgError('"seriesIn" must be "columns" or "rows" (default "columns": one series per column).');
    return { type, byRows: seriesIn === 'rows', title: readTitle(args.title), anchor: readAnchor(args.anchor), data: readDataRange(args.dataRange) };
}

/** Where the data is: its range, the data of the chart's own sheet, and whether the data is on that sheet. */
interface DataPlace { range: CellRange; hostData: CellRange | null; sameSheet: boolean }

/**
 * The anchor cell: the one given, else two columns right of the data of the chart's sheet, at the range's first
 * row when the data is on that sheet, below whatever has its corner there already.
 */
function placeOf(ctx: XlsxEditContext, drawing: string, a: ChartArgs, data: DataPlace): { row: number; col: number } {
    if (a.anchor) return { row: a.anchor.row, col: a.anchor.col };
    const right = Math.max(data.sameSheet ? data.range.right : 0, data.hostData?.right ?? 0);
    const at = { row: data.sameSheet ? data.range.top : 1, col: right ? right + 2 : 1 };
    const taken = anchoredCells(ctx, drawing);
    while (taken.has(`${at.row}:${at.col}`)) at.row += STACK_ROWS;
    return at;
}

function frameXml(id: number, relId: string, at: { row: number; col: number }, title: string): string {
    const descr = title ? ` descr="${escapeAttribute(title)}"` : '';
    return `<xdr:oneCellAnchor xmlns:xdr="${XDR_NS}" xmlns:a="${A_NS}" xmlns:r="${OFFICE_REL_NS}">`
        + `<xdr:from><xdr:col>${at.col - 1}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${at.row - 1}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>`
        + `<xdr:ext cx="${WIDTH_EMU}" cy="${HEIGHT_EMU}"/>`
        + `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${id}" name="Chart ${id - 1}"${descr}/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>`
        + '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>'
        + `<a:graphic><a:graphicData uri="${C_NS}"><c:chart xmlns:c="${C_NS}" r:id="${relId}"/></a:graphicData></a:graphic>`
        + '</xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>';
}

/** What the chart shows, checked against its type: a pie keeps its first series, a scatter needs its x values. */
function shownData(data: ChartData, type: string): { data: ChartData; warnings: string[] } {
    if (type === 'scatter' && (!data.catRef || (data.xs ?? []).every((x) => x === null))) {
        throw new XlsxArgError('A scatter chart needs the x values: put them in the first column of dataRange (seriesIn "rows": its first row), the y values after them.');
    }
    if (data.series.length > MAX_SERIES) throw new XlsxArgError(`Excel shows at most ${MAX_SERIES} series in one chart; dataRange holds ${data.series.length}.`);
    if (type !== 'pie' || data.series.length === 1) return { data, warnings: [] };
    const [first] = data.series;
    const left = data.series.length - 1;
    return { data: { ...data, series: data.series.slice(0, 1) }, warnings: [`A pie chart shows one series: it shows "${first?.name}"; the other ${left === 1 ? 'one is' : `${left} are`} left out.`] };
}

export function addChart(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    const a = readArgs(args);
    const host = ctx.sheet(args.sheet ?? a.anchor?.sheet ?? a.data.sheet);
    const source = a.data.sheet ? ctx.sheet(a.data.sheet) : host;
    const sameSheet = source.part === host.part;
    const read = readChartData(ctx, { name: source.name, part: source.part, range: a.data.range, byRows: a.byRows });
    const shown = shownData(read.data, a.type);
    const xml = chartSpaceXml({ type: WRITER_TYPE[a.type] as string, ...(a.title ? { title: a.title } : {}) }, shown.data);
    const drawing = sheetDrawing(ctx, host);
    const at = placeOf(ctx, drawing, a, { range: read.range, hostData: sameSheet ? read.sheetData : ctx.scan(host.part).data, sameSheet });
    const chartPart = freePartName(ctx, 'xl/charts/chart', 'xml');
    const relId = ctx.draft.addPart(chartPart, xml, { contentType: CHART_CONTENT_TYPE, relationship: { source: drawing, type: `${REL_TYPE_BASE}chart` } }) as string;
    appendAnchor(ctx, drawing, frameXml(nextObjectId(ctx, drawing), relId, at, a.title));
    const where = sheetRef(host.name, { top: at.row, left: at.col, bottom: at.row, right: at.col });
    const what = `${a.type} chart${a.title ? ` "${a.title}"` : ''} of ${sheetRef(source.name, read.range)}`;
    const counts = `${shown.data.series.length} series, ${shown.data.rows} point${shown.data.rows === 1 ? '' : 's'}`;
    return {
        summary: `Added ${a.type === 'area' ? 'an' : 'a'} ${what} (${counts}) on "${host.name}" at ${cellName(at.row, at.col)}.`,
        refs: [where],
        show: 'sheet',
        after: [`${where} ${what}`],
        ...(shown.warnings.length ? { warnings: shown.warnings } : {}),
    };
}
