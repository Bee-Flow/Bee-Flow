/**
 * An Excel workbook in the file panel beside the chat: not a picture but the panel's own read-only
 * grid, sent a window of rows at a time. Pure apart from the job runner it is given.
 *
 *   gridWindowOf({ bytes, format, sheet?, rowsFrom, rowsTo }, jobs)
 *       { status: 'ready', grid } | { status: 'unavailable' } | { status: 'failed', message }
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
 *     styles:  [{ bold?, italic?, underline?, color?, fill?, horizontal?, vertical?, wrap? }]
 *     from, to                                     the rows of this window (1-based, inclusive)
 *     rows:    [{ row, cells: [{ column, text, style? }] }]   only rows and cells with something to show
 *   }
 * `text` is the cell as a person reads it (number format applied); colours are "#RRGGBB"; `style`
 * indexes `styles`, which holds each look once.
 *
 * GRID SEAM: the 'xlsx.grid' worker job reads the window (args { sheet?, rowsFrom, rowsTo } →
 * { sheets, sheet: { name, rows, cols, defaultColWidth, colWidths, frozen: { rows, cols }, merges:
 * [{ ref }], window: { rowsFrom, rowsTo }, cells: [{ r, c, text, bold?, … align?, vAlign? }] } | null,
 * note?, error? }). When this build's worker has no such job the answer is `unavailable` and the
 * panel says it has no preview. `gridOfJob` is the one place that reads the job's result.
 */

export interface GridStyle {
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    color?: string;
    fill?: string;
    horizontal?: string;
    vertical?: string;
    wrap?: boolean;
}

export interface GridWindow {
    sheets: Array<{ name: string; hidden?: boolean }>;
    sheet: string;
    size: { rows: number; columns: number };
    frozen: { rows: number; columns: number } | null;
    defaultWidth?: number;
    columns: Array<{ column: number; width: number }>;
    merges: string[];
    styles: GridStyle[];
    from: number;
    to: number;
    rows: Array<{ row: number; cells: Array<{ column: number; text: string; style?: number }> }>;
}

export type GridAnswer = { status: 'ready'; grid: GridWindow } | { status: 'unavailable' } | { status: 'failed'; message: string };

export interface GridJobs {
    runJob: (request: { handler: string; buffer: Buffer; args?: unknown }) => Promise<{ result: unknown }>;
    hasJob: (name: string) => boolean;
}

export const GRID_JOB = 'xlsx.grid';
export const GRID_FORMATS: ReadonlySet<string> = new Set(['xlsx', 'xlsm']);

const count = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : fallback);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});

/** A cell's look in the wire's terms (left and bottom, the defaults, are left out). */
function styleOf(cell: Record<string, unknown>): GridStyle {
    const out: GridStyle = {};
    for (const k of ['bold', 'italic', 'underline', 'wrap'] as const) if (cell[k] === true) out[k] = true;
    for (const k of ['color', 'fill'] as const) if (typeof cell[k] === 'string' && cell[k]) out[k] = cell[k] as string;
    if (typeof cell.align === 'string' && cell.align) out.horizontal = cell.align;
    if (typeof cell.vAlign === 'string' && cell.vAlign) out.vertical = cell.vAlign;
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
        entry.cells.push(style === undefined ? { column, text: str(cell.text) } : { column, text: str(cell.text), style });
        byRow.set(row, entry);
    }
    return { rows: [...byRow.values()].sort((a, b) => a.row - b.row), styles };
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
    return {
        sheets: list(r.sheets).map(obj).filter((s) => str(s.name) && (s.kind === undefined || s.kind === 'worksheet'))
            .map((s) => (s.state && s.state !== 'visible' ? { name: str(s.name), hidden: true } : { name: str(s.name) })),
        sheet: name,
        size: { rows: count(sheet.rows, 0), columns: count(sheet.cols, 0) },
        frozen: frozen ? { rows: count(frozen.rows, 0), columns: count(frozen.cols, 0) } : null,
        ...(typeof sheet.defaultColWidth === 'number' ? { defaultWidth: count(sheet.defaultColWidth, 64) } : {}),
        columns: list(sheet.colWidths).map((w, i) => ({ column: i + 1, width: count(w, -1) })).filter((c) => c.width >= 0),
        merges: list(sheet.merges).map((m) => str(obj(m).ref)).filter(Boolean),
        styles,
        from: count(window.rowsFrom, 1),
        to: count(window.rowsTo, 0),
        rows,
    };
}

/** A window of rows of one sheet of a workbook, or why there is none. */
export async function gridWindowOf(
    input: { bytes: Buffer; format: string; sheet?: string | null; rowsFrom: number; rowsTo: number },
    jobs: GridJobs,
): Promise<GridAnswer> {
    if (!GRID_FORMATS.has(input.format) || !jobs.hasJob(GRID_JOB)) return { status: 'unavailable' };
    const args = { ...(input.sheet ? { sheet: input.sheet } : {}), rowsFrom: input.rowsFrom, rowsTo: input.rowsTo };
    const { result } = await jobs.runJob({ handler: GRID_JOB, buffer: input.bytes, args });
    const r = obj(result);
    if (typeof r.error === 'string') return { status: 'failed', message: r.error };
    const grid = gridOfJob(result);
    if (grid) return { status: 'ready', grid };
    return { status: 'failed', message: typeof r.note === 'string' && r.note ? r.note : 'The workbook could not be read.' };
}
