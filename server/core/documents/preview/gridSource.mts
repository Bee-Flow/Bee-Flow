/**
 * An Excel workbook in the file panel beside the chat: not a picture but the panel's own read-only
 * grid, sent a window of rows at a time. Pure apart from the job runner it is given.
 *
 *   gridWindowOf({ bytes, format, sheet?, rowsFrom, rowsTo, locale? }, jobs)
 *       { status: 'ready', grid } | { status: 'failed', message }
 *
 * The grid on the wire (what the client draws, agent-hub api/queries/filePreviews.ts):
 *   {
 *     sheets:  [{ name, hidden? }]                 the tabs, in workbook order (worksheets only)
 *     sheet:   "Sheet1"                            the sheet of this window
 *     size:    { rows, columns }                   the used part (last row and column, 1-based)
 *     frozen:  { rows, columns } | null
 *     defaultWidth                                 CSS px of a column not listed
 *     columns: [{ column, width }]                 CSS px per column of the used part (0: hidden)
 *     merges:  ["A1:C1"]
 *     defaultHeight                                CSS px of a row not in `heights`
 *     heights: { "1": 28 }                         CSS px of the window's rows of another height (0: hidden)
 *     styles:  [{ bold?, italic?, underline?, strike?, font?, size? (pt), color?, fill?, horizontal?,
 *                 vertical?, wrap?, indent?, border?: { top?|right?|bottom?|left?: "thin #RRGGBB" },
 *                 bar?: "#RRGGBB" }]
 *     from, to                                     the rows of this window (1-based, inclusive)
 *     rows:    [{ row, cells: [{ column, text, style?, bar?, pending? }] }]   only rows and cells with something to show
 *   }
 * `text` is the cell as a person reads it (number format applied, in the reader's language);
 * colours are "#RRGGBB"; `style` indexes `styles`, which holds each look once (conditional
 * formatting included). `bar` is a data bar's length as a share of the cell (its colour is the
 * style's); `pending` marks a formula the product could not compute: `text` is the formula.
 *
 * The 'xlsx.grid' worker job (core/documents/ooxml/xlsx/gridView.mts) reads the window (args
 * { sheet?, rowsFrom, rowsTo, locale } → { sheets, sheet: { name, rows, cols, defaultColWidth,
 * defaultRowHeight, colWidths, rowHeights, frozen: { rows, cols }, merges: [{ ref }], window:
 * { rowsFrom, rowsTo }, cells: [{ r, c, text, pending?, bold?, … align?, vAlign?, border?, bar? }] }
 * | null, note?, error? }); it keeps a window to OFFICE_GRID_MAX_ROWS rows. `gridOfJob` is the one
 * place that reads the job's result.
 */

export interface GridStyle {
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strike?: boolean;
    font?: string;
    size?: number;
    color?: string;
    fill?: string;
    horizontal?: string;
    vertical?: string;
    wrap?: boolean;
    indent?: number;
    border?: Partial<Record<'top' | 'right' | 'bottom' | 'left', string>>;
    bar?: string;
}

export interface GridWireCell { column: number; text: string; style?: number; bar?: number; pending?: true }

export interface GridWindow {
    sheets: Array<{ name: string; hidden?: boolean }>;
    sheet: string;
    size: { rows: number; columns: number };
    frozen: { rows: number; columns: number } | null;
    defaultWidth?: number;
    columns: Array<{ column: number; width: number }>;
    merges: string[];
    defaultHeight?: number;
    heights?: Record<string, number>;
    styles: GridStyle[];
    from: number;
    to: number;
    rows: Array<{ row: number; cells: GridWireCell[] }>;
}

export type GridAnswer = { status: 'ready'; grid: GridWindow } | { status: 'failed'; message: string };

export interface GridJobs {
    runJob: (request: { handler: string; buffer: Buffer; args?: unknown }) => Promise<{ result: unknown }>;
}

export const GRID_JOB = 'xlsx.grid';
export const GRID_FORMATS: ReadonlySet<string> = new Set(['xlsx', 'xlsm']);

const count = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : fallback);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});

const SIDES = ['top', 'right', 'bottom', 'left'] as const;

/** The drawn edges as "style #RRGGBB", or undefined when there are none. */
function bordersOf(value: unknown): GridStyle['border'] {
    const edges = obj(value);
    const out: NonNullable<GridStyle['border']> = {};
    for (const side of SIDES) {
        const e = obj(edges[side]);
        if (str(e.style)) out[side] = `${str(e.style)} ${str(e.color) || '#000000'}`;
    }
    return Object.keys(out).length ? out : undefined;
}

/** A cell's look in the wire's terms (left and bottom, the defaults, are left out). */
function styleOf(cell: Record<string, unknown>): GridStyle {
    const out: GridStyle = {};
    for (const k of ['bold', 'italic', 'underline', 'strike', 'wrap'] as const) if (cell[k] === true) out[k] = true;
    for (const [from, to] of [['color', 'color'], ['fill', 'fill'], ['font', 'font'], ['align', 'horizontal'], ['vAlign', 'vertical']] as const) {
        if (str(cell[from])) out[to] = str(cell[from]);
    }
    for (const k of ['size', 'indent'] as const) if (typeof cell[k] === 'number' && Number.isFinite(cell[k]) && (cell[k] as number) > 0) out[k] = cell[k] as number;
    const border = bordersOf(cell.border);
    if (border) out.border = border;
    const bar = obj(cell.bar);
    if (str(bar.color)) out.bar = str(bar.color);
    return out;
}

/** A cell on the wire: its text, its look's index, its data bar's length, whether it is a formula not computed. */
function wireCell(column: number, cell: Record<string, unknown>, style: number | undefined): GridWireCell {
    const out: GridWireCell = { column, text: str(cell.text) };
    if (style !== undefined) out.style = style;
    const width = obj(cell.bar).width;
    if (typeof width === 'number' && Number.isFinite(width)) out.bar = Math.min(1, Math.max(0, width));
    if (cell.pending === true) out.pending = true;
    return out;
}

/** The cells, grouped by row, each look kept once in `styles`. */
function rowsOf(cells: unknown[]): { rows: GridWindow['rows']; styles: GridStyle[] } {
    const styles: GridStyle[] = [];
    const known = new Map<string, number>();
    const byRow = new Map<number, GridWindow['rows'][number]>();
    for (const raw of cells) {
        const cell = obj(raw);
        const row = count(cell.r, 0);
        const column = count(cell.c, 0);
        if (!row || !column) continue;
        const look = styleOf(cell);
        const key = JSON.stringify(look);
        let style = known.get(key);
        if (style === undefined && key !== '{}') {
            style = styles.length;
            styles.push(look);
            known.set(key, style);
        }
        const entry = byRow.get(row) ?? { row, cells: [] };
        entry.cells.push(wireCell(column, cell, style));
        byRow.set(row, entry);
    }
    return { rows: [...byRow.values()].sort((a, b) => a.row - b.row), styles };
}

/** The window's rows of another height than the default, in CSS px. */
function heightsOf(value: unknown): Record<string, number> | undefined {
    const out: Record<string, number> = {};
    for (const [row, px] of Object.entries(obj(value))) if (count(Number(row), 0) > 0 && typeof px === 'number' && px >= 0) out[String(count(Number(row), 0))] = Math.round(px);
    return Object.keys(out).length ? out : undefined;
}

/** The 'xlsx.grid' result read into the wire shape; null when it holds no sheet. Anything that does not fit is dropped. */
export function gridOfJob(result: unknown): GridWindow | null {
    const r = obj(result);
    const sheet = obj(r.sheet);
    const name = str(sheet.name);
    if (!name) return null;
    const frozen = sheet.frozen ? obj(sheet.frozen) : null;
    const window = obj(sheet.window);
    const { rows, styles } = rowsOf(list(sheet.cells));
    const heights = heightsOf(sheet.rowHeights);
    return {
        sheets: list(r.sheets).map(obj).filter((s) => str(s.name) && (s.kind === undefined || s.kind === 'worksheet'))
            .map((s) => (s.state && s.state !== 'visible' ? { name: str(s.name), hidden: true } : { name: str(s.name) })),
        sheet: name,
        size: { rows: count(sheet.rows, 0), columns: count(sheet.cols, 0) },
        frozen: frozen ? { rows: count(frozen.rows, 0), columns: count(frozen.cols, 0) } : null,
        ...(typeof sheet.defaultColWidth === 'number' ? { defaultWidth: count(sheet.defaultColWidth, 64) } : {}),
        columns: list(sheet.colWidths).map((w, i) => ({ column: i + 1, width: count(w, -1) })).filter((c) => c.width >= 0),
        merges: list(sheet.merges).map((m) => str(obj(m).ref)).filter(Boolean),
        ...(typeof sheet.defaultRowHeight === 'number' ? { defaultHeight: count(sheet.defaultRowHeight, 20) } : {}),
        ...(heights ? { heights } : {}),
        styles,
        from: count(window.rowsFrom, 1),
        to: count(window.rowsTo, 0),
        rows,
    };
}

/** A window of rows of one sheet of a workbook, or why there is none. */
export async function gridWindowOf(
    input: { bytes: Buffer; format: string; sheet?: string | null; rowsFrom: number; rowsTo: number; locale?: string },
    jobs: GridJobs,
): Promise<GridAnswer> {
    if (!GRID_FORMATS.has(input.format)) return { status: 'failed', message: 'Only a workbook is shown as a grid.' };
    const args = { ...(input.sheet ? { sheet: input.sheet } : {}), rowsFrom: input.rowsFrom, rowsTo: input.rowsTo, ...(input.locale ? { locale: input.locale } : {}) };
    const { result } = await jobs.runJob({ handler: GRID_JOB, buffer: input.bytes, args });
    const r = obj(result);
    if (typeof r.error === 'string') return { status: 'failed', message: r.error };
    const grid = gridOfJob(result);
    if (grid) return { status: 'ready', grid };
    return { status: 'failed', message: typeof r.note === 'string' && r.note ? r.note : 'The workbook could not be read.' };
}
