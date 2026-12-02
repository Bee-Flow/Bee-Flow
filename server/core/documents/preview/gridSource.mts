/**
 * An Excel workbook in the file panel beside the chat: not a picture but the panel's own read-only
 * grid, sent a window of rows at a time. Pure apart from the job runner it is given.
 *
 *   gridWindowOf({ bytes, format, sheet?, rowsFrom, rowsTo }, jobs)
 *       { status: 'ready', grid } | { status: 'unavailable' }
 *
 * The grid on the wire (what the client draws, agent-hub api/queries/filePreviews.ts):
 *   {
 *     sheets:  [{ name, hidden? }]                 the tabs, in workbook order
 *     sheet:   "Sheet1"                            the sheet of this window
 *     size:    { rows, columns }                   the used part (last row and column, 1-based)
 *     frozen:  { rows, columns } | null
 *     columns: [{ column, width }]                 widths in CSS px where not the default
 *     merges:  ["A1:C1"]
 *     styles:  [{ bold?, italic?, underline?, color?, fill?, horizontal?, vertical?, wrap? }]
 *     from, to                                     the rows of this window (1-based, inclusive)
 *     rows:    [{ row, cells: [{ column, text, style? }] }]   only rows and cells with text
 *   }
 * `text` is the cell as a person reads it (number format applied); colours are "#RRGGBB".
 *
 * GRID SEAM: the 'xlsx.grid' worker job makes the window (args { sheet?, rowsFrom, rowsTo }). When
 * this build's worker has no such job the answer is `unavailable` and the panel says it has no
 * preview. `gridOfJob` is where the job's result is read into the wire shape above.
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

const posInt = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : fallback);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});

function styleOf(raw: unknown): GridStyle {
    const s = obj(raw);
    const out: GridStyle = {};
    for (const k of ['bold', 'italic', 'underline', 'wrap'] as const) if (s[k] === true) out[k] = true;
    for (const k of ['color', 'fill', 'horizontal', 'vertical'] as const) if (typeof s[k] === 'string' && s[k]) out[k] = s[k] as string;
    return out;
}

function rowOf(raw: unknown): GridWindow['rows'][number] | null {
    const r = obj(raw);
    const row = posInt(r.row, 0);
    if (!row) return null;
    const cells = list(r.cells).map((c) => {
        const cell = obj(c);
        const column = posInt(cell.column, 0);
        if (!column) return null;
        const style = posInt(cell.style, -1);
        return style >= 0 ? { column, text: str(cell.text), style } : { column, text: str(cell.text) };
    }).filter((c): c is NonNullable<typeof c> => c !== null);
    return { row, cells };
}

/** The job's result read into the wire shape; anything that does not fit is dropped, never guessed. */
export function gridOfJob(result: unknown): GridWindow | null {
    const r = obj(result);
    const sheet = str(r.sheet);
    if (!sheet) return null;
    const frozen = obj(r.frozen);
    const size = obj(r.size);
    return {
        sheets: list(r.sheets).map((s) => obj(s)).filter((s) => str(s.name))
            .map((s) => (s.hidden === true ? { name: str(s.name), hidden: true } : { name: str(s.name) })),
        sheet,
        size: { rows: posInt(size.rows, 0), columns: posInt(size.columns, 0) },
        frozen: r.frozen ? { rows: posInt(frozen.rows, 0), columns: posInt(frozen.columns, 0) } : null,
        columns: list(r.columns).map((c) => obj(c)).filter((c) => posInt(c.column, 0) > 0 && typeof c.width === 'number' && c.width >= 0)
            .map((c) => ({ column: c.column as number, width: c.width as number })),
        merges: list(r.merges).filter((m): m is string => typeof m === 'string'),
        styles: list(r.styles).map(styleOf),
        from: posInt(r.from, 1),
        to: posInt(r.to, 0),
        rows: list(r.rows).map(rowOf).filter((x): x is GridWindow['rows'][number] => x !== null),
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
    const error = obj(result).error;
    if (typeof error === 'string') return { status: 'failed', message: error };
    const grid = gridOfJob(result);
    return grid ? { status: 'ready', grid } : { status: 'failed', message: 'The workbook could not be read.' };
}
