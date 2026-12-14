/** A table calculation is one ordinary, viewer-scoped Studio read. Never fit a model to a truncated page. */
import { createRequire } from 'node:module';
import { roleFor } from '../layerReadRole.mts';
import { columns, type Options } from './options.mts';
import { MAX_ROWS, refuse, tooMany, type Row } from './values.mts';

const nodeRequire = createRequire(import.meta.url);
type Context = {
    app: { id: string; userId: string; organizationId?: string | null };
    model: unknown;
    role?: string | null;
    layerRole?: string | null;
    viewer?: Row;
    viewerId?: string | null;
    assistant?: boolean;
};
type Reader = {
    requireReadableTable: (ctx: Context, id: string) => Row;
    runRecordList: (ctx: Context, table: Row, opts: Row) => Promise<{ records: Row[]; nextCursor?: string | null }>;
};

/** An assistant cannot infer masked values from estimates, groups or filters. */
async function checkAssistant(ctx: Context, table: Row, fields: string[], filter: unknown) {
    const { tableReadRefusal } = nodeRequire('../warehouse/maskedReadGuard.mts') as typeof import('../warehouse/maskedReadGuard.mts');
    const { relationReadRefusal } = nodeRequire('../warehouse/relationReadGuard.mts') as typeof import('../warehouse/relationReadGuard.mts');
    const draft = { appId: ctx.app.id, userId: ctx.app.userId };
    if (relationReadRefusal(ctx.model, table, { filter })) {
        refuse('analysis_access', 'This relation cannot be used in an assistant filter.');
    }
    const denied = await tableReadRefusal(draft, ctx.model, table, { filter, analysisFields: fields });
    if (denied) refuse(denied.code, 'A selected field is masked for AI. Use a non-personal key or review the result inside the app.');
}

export async function readRows(ctx: Context, tableId: string, opts: Options, query: Row = {}) {
    const { requireReadableTable, runRecordList } = nodeRequire('../dataReadRunner.js') as Reader;
    const { canReadField } = nodeRequire('../rlsGateway.js') as { canReadField: (table: Row, role: string, key: string) => boolean };
    const viewerId = ctx.viewer?.id ?? ctx.viewerId;
    const role = ctx.role;
    if (!role || role === 'public' || typeof viewerId !== 'string' || !viewerId) {
        refuse('analysis_access', 'Sign in with a role that can read this table.');
    }
    const reader = { app: ctx.app, ownerScope: ctx.app.userId, model: ctx.model, role, layerRole: ctx.layerRole, viewerId, viewer: { ...ctx.viewer, id: viewerId, role } };
    const table = requireReadableTable(reader, tableId);
    if (table.layer === 'raw') refuse('analysis_raw', 'Use a model or app table with access rules instead of a raw source.');
    const readRole = roleFor(reader, table);
    const available = new Set((Array.isArray(table.fields) ? table.fields as Row[] : []).map((f) => f.key));
    const fields = columns(opts);
    if (!readRole || !fields.every((key) => available.has(key) && canReadField(table, readRole, key))) {
        refuse('analysis_field', 'One of the selected fields is missing or unavailable. Check the field mapping.');
    }
    if (ctx.assistant) await checkAssistant(ctx, table, fields, query.filters);
    const { records, nextCursor } = await runRecordList(reader, table, { ...query, fields, limit: MAX_ROWS });
    if (nextCursor != null) tooMany();
    return records;
}
