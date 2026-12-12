/**
 * The fixed decimals of a model table's number fields (`number: { scale }` in the data model): a
 * records answer names them (`scales: { field: decimals }`), and a grid column or a chart over that
 * table writes its numbers with that many decimals, unless the column says otherwise
 * (`formatOptions.decimals`). Kept per table id for the page's lifetime; a table without scales
 * changes nothing.
 */

const byTable = new Map<string, Record<string, number>>();

/** Note the scales of a records answer of `tableId` (an answer without them forgets none). */
export function rememberScales(tableId: string | null | undefined, body: unknown): void {
    if (!tableId || !body || typeof body !== 'object') return;
    const scales = (body as { scales?: unknown }).scales;
    if (!scales || typeof scales !== 'object' || Array.isArray(scales)) return;
    const clean: Record<string, number> = {};
    for (const [key, value] of Object.entries(scales as Record<string, unknown>)) {
        if (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 10) clean[key] = value as number;
    }
    byTable.set(tableId, clean);
}

/** The decimals of field `key` of `tableId`, or null. */
export function scaleOf(tableId: string | null | undefined, key: string): number | null {
    if (!tableId) return null;
    const scales = byTable.get(tableId);
    return scales && Object.hasOwn(scales, key) ? scales[key] : null;
}

type ScalableColumn = { key?: string; field?: string; format?: string; formatOptions?: unknown };

/** A number column over `tableId` with its field's decimals, unless it names its own. */
export function withScale<T extends ScalableColumn>(col: T, tableId: string | null | undefined): T {
    const key = col.key ?? col.field;
    if (!key || (col.format && col.format !== 'number')) return col;
    const scale = scaleOf(tableId, key);
    if (scale === null) return col;
    const options = col.formatOptions && typeof col.formatOptions === 'object' ? col.formatOptions as Record<string, unknown> : {};
    if (options.decimals !== undefined) return col;
    return { ...col, formatOptions: { ...options, decimals: scale } };
}

/** The scales known for `tableId` as one text ('' when none): what a memo of scaled columns depends on. */
export function scalesKey(tableId: string | null | undefined): string {
    const scales = tableId ? byTable.get(tableId) : undefined;
    return scales && Object.keys(scales).length ? JSON.stringify(scales) : '';
}

/** For tests: forget every table. */
export function _resetScales(): void {
    byTable.clear();
}

/** The table a records source reads (null for any other source). */
export function scaledTableOf(source: unknown): string | null {
    const s = source && typeof source === 'object' ? source as { kind?: unknown; tableId?: unknown } : {};
    return s.kind === 'records' && typeof s.tableId === 'string' ? s.tableId : null;
}

/** A chart's format options with the decimals every one of its series shares, unless it names its own. */
export function chartFormatWithScale(formatOptions: unknown, source: unknown, keys: readonly string[]): unknown {
    const options = formatOptions && typeof formatOptions === 'object' ? formatOptions as Record<string, unknown> : null;
    if (options?.decimals !== undefined || !keys.length) return formatOptions;
    const tableId = scaledTableOf(source);
    const scales = new Set(keys.map((k) => scaleOf(tableId, k)));
    const [only] = [...scales];
    return scales.size === 1 && typeof only === 'number' ? { ...(options ?? {}), decimals: only } : formatOptions;
}
