/** Shared shape checks for the editor and executor. A caller can supply a cursor, never a new query. */
type Obj = Record<string, unknown>;
export type PageSource = Obj & { kind: 'records'; tableId: string; limit?: number; fields?: string[] };
const columns = new Set(['kind', 'tableId', 'filter', 'fields', 'match', 'limit']);

function validProjection({ limit, fields }: Obj): boolean {
    if (limit !== undefined && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 200)) return false;
    return fields === undefined || (Array.isArray(fields) && fields.length > 0 && fields.length <= 100
        && fields.every(f => typeof f === 'string' && f));
}

export function pageSource(value: unknown): PageSource | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const source = value as Obj;
    if (source.kind !== 'records' || typeof source.tableId !== 'string' || !source.tableId) return null;
    if (Object.keys(source).some(k => !columns.has(k))) return null;
    if (source.match !== undefined && source.match !== 'all' && source.match !== 'any') return null;
    if (source.filter !== undefined && !Array.isArray(source.filter)) return null;
    return validProjection(source) ? source as PageSource : null;
}

export const PAGE_SOURCE_HINT = 'Use a records binding with tableId and optional filter, match, fields and limit (1–200). Remove custom ordering, expansion and pick.';

/** resolveBinding can only resolve values from the action's existing scope. */
export function validPageCursor(value: unknown): boolean {
    if (value == null || value === '') return true;
    if (typeof value !== 'object' || Array.isArray(value)) return false;
    const binding = value as Obj;
    switch (binding.kind) {
        case 'static': return binding.value == null || typeof binding.value === 'string';
        case 'field': return typeof binding.name === 'string' && !!binding.name.trim();
        case 'formula': return typeof binding.expr === 'string' && !!binding.expr.trim();
        default: return false;
    }
}

/** Before the twin makes local copies of linked tables, check the original storage. */
export function nonLocalTable(model: unknown, ref: string): boolean {
    const tables = (model as Obj | null)?.tables;
    return Array.isArray(tables) && tables.some(t => t && (t.id === ref || t.key === ref) && (t.source != null || t.layer));
}

export function checkRecordPage(step: Obj, path: string, ctx: { pushE: (error: Obj) => void; dataMeasureModel?: unknown }) {
    const source = pageSource(step.source);
    if (!source) ctx.pushE({
        code: 'action.page_source', severity: 'error', path: path + '.source',
        message: 'A paged read needs a fixed selection of app records.', hint: PAGE_SOURCE_HINT,
    });
    else if (nonLocalTable(ctx.dataMeasureModel, source.tableId)) ctx.pushE({
        code: 'action.page_source', severity: 'error', path: path + '.source.tableId',
        message: 'Select a local app table. Paged reads cannot use linked tables or warehouse layers.',
    });
    if (!validPageCursor(step.cursor)) ctx.pushE({
        code: 'action.page_cursor', severity: 'error', path: path + '.cursor',
        message: 'Leave the first cursor empty or use a formula, field or static text for the last completed cursor.',
    });
}
