/** A single keyset page, under the same row and column rules as an interactive record list. */
import { createRequire } from 'node:module';
import { decodeCursor, encodeCursor } from '../../../core/dataEngine/queryCompilerOrder.mts';
import { hashDefinition } from '../../../core/packaging/definitionHash.mts';
import { resolveFilterList } from '../../../shared/expr/filterGroups.mjs';
import { PAGE_SOURCE_HINT, pageSource, validPageCursor } from '../../recordPage.mts';
import { signedInActor } from '../../visitorIdentity.mts';

const nodeRequire = createRequire(import.meta.url);
type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null };
type Reader = {
    requireReadableTable: (reader: Obj, ref: string) => Obj;
    runRecordList: (reader: Obj, table: Obj, query: Obj) => Promise<{ records: Obj[]; nextCursor: string | null; notes?: string[] }>;
};
type Shared = {
    buildServerScope(ctx: Obj): unknown;
    resolveBinding(binding: unknown, ctx: Obj, scope: unknown): unknown;
    writeViewer(ctx: Obj): Obj;
};

const fail = (code: string, error: string) => ({ ok: false as const, code, error, retryable: false });
const denied = () => fail('page_access', 'Sign in with a role that can read this app table and the selected fields.');
const badCursor = () => fail('page_cursor', 'This cursor does not match the selection. Start a new scan.');

/** An accidental switch of viewer, table or filter must not silently skip rows or restart at page one.
 * The digest only identifies the selection. It grants no access. Each query repeats the read checks. */
function position(value: unknown, selection: string): string | null | false {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || value.length > 1024 || !value.startsWith(selection + '.')) return false;
    const token = value.slice(selection.length + 1);
    const decoded = decodeCursor(token);
    if (!decoded || typeof decoded.i !== 'string' || !decoded.i || decoded.i.length > 64 || decoded.v !== decoded.i) return false;
    return encodeCursor(decoded.i, decoded.i) === token ? token : false;
}

function readContext(app: App, model: unknown, ctx: Obj, shared: Shared) {
    const viewer = shared.writeViewer(ctx);
    const id = signedInActor(app, ctx, viewer);
    if (!id) return null;
    const role = viewer.role;
    return { app, model, ownerScope: app.userId, viewerId: id, role, viewer: { ...viewer, role } };
}

function pageResult(page: Awaited<ReturnType<Reader['runRecordList']>>, selection: string, cursor: string | null) {
    const { records, nextCursor, notes } = page;
    if (nextCursor && nextCursor === cursor) return badCursor();
    const result = { records, count: records.length, hasMore: !!nextCursor, nextCursor: nextCursor ? selection + '.' + nextCursor : null };
    if (Buffer.byteLength(JSON.stringify(result)) > 1024 * 1024) {
        return fail('page_too_large', 'This page exceeds 1 MiB. Select fewer fields or reduce the page size.');
    }
    return { ok: true as const, result, ...(notes?.length ? { notes } : {}) };
}

function readFailure(error: unknown) {
    const err = error as { status?: number; name?: string };
    if (err?.status === 403 || err?.status === 404 || err?.name === 'CompileError') return denied();
    return fail('page_read_failed', 'The page could not be read. Keep the last completed cursor and retry.');
}

export async function runStep(app: App, model: unknown, step: Obj, ctx: Obj) {
    const source = pageSource(step.source);
    if (!source) return fail('page_source', PAGE_SOURCE_HINT);
    if (!validPageCursor(step.cursor)) return badCursor();
    const shared = nodeRequire('../shared.js') as Shared;
    const reader = readContext(app, model, ctx, shared);
    if (!reader) return denied();
    const { requireReadableTable, runRecordList } = nodeRequire('../../dataReadRunner.js') as Reader;
    const scope = shared.buildServerScope(ctx);
    const resolve = (v: unknown) => shared.resolveBinding(v, ctx, scope);
    const criteria = resolveFilterList(source.filter, raw =>
        raw && typeof raw === 'object' && Object.hasOwn(raw, 'kind') ? resolve(raw) : raw,
    { strict: true, isUnset: v => v == null || v === '' });
    if (criteria.status !== 'ok') return fail('page_filter', 'Complete the selection before reading records.');
    try {
        const table = requireReadableTable(reader, source.tableId);
        if (table.layer || nodeRequire('../../datatableSource.js').isDatatableBacked(table)) {
            return fail('page_source', 'Select a local app table for a paged read.');
        }
        const { filters } = criteria;
        const { match, fields } = source;
        const selection = hashDefinition([app.id, app.userId, reader.viewerId, reader.role, table.id, fields, match, filters]);
        const cursor = position(step.cursor === undefined ? null : resolve(step.cursor), selection);
        if (cursor === false) return badCursor();
        // Keep the order independent of the columns that a monitoring action may update.
        const page = await runRecordList(reader, table, {
            filters, match, fields, limit: source.limit ?? 100, sort: [{ field: 'id', dir: 'asc' }], cursor,
        });
        return pageResult(page, selection, cursor);
    } catch (e) {
        return readFailure(e);
    }
}
