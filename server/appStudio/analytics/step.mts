/** A step can read a saved records binding or calculate over a caller-supplied array.
 * Only the saved binding can select a table. Client values are never interpreted as read descriptors.
 */
import { createRequire } from 'node:module';
import { resolveFilterList } from '../../shared/expr/filterGroups.mjs';
import { analyze } from './engine.mts';
import { sourceOf, settings } from './settings.mts';
import { readRows } from './read.mts';
import { AnalysisError, isRow, missing, refuse, type Row } from './values.mts';

const nodeRequire = createRequire(import.meta.url);
type Resolve = (binding: unknown) => unknown;
type App = { id: string; userId: string; organizationId?: string | null };

function criteria(source: Row, resolve: Resolve) {
    const result = resolveFilterList(source.filter, (v) => {
        if (!isRow(v) || !Object.hasOwn(v, 'kind')) return v;
        const resolved = resolve(v);
        if (missing(resolved)) refuse('analysis_filter', 'Complete the filter before running this analysis.');
        return resolved;
    }, { strict: true });
    if (result.status !== 'ok') refuse('analysis_filter', 'Complete the filter before running this analysis.');
    return { filters: result.filters, match: source.match };
}

/** Inspect textual results from model tables before they enter the MCP run, including variables.
 * Stop on a shield replacement: downstream steps must never act on altered task/stop labels. */
async function checkOutput(app: App, model: unknown, ref: unknown, result: ReturnType<typeof analyze>) {
    const table = isRow(model) && Array.isArray(model.tables) && model.tables.find((t) => t.id === ref || t.key === ref);
    if (!table || table.layer !== 'model') return;
    const rows: Row[] = result.rows;
    const labels = rows.flatMap((row) => [row.label, row.group, row.resource].filter((v) => typeof v === 'string'));
    if (result.kind === 'optimize' && result.mode === 'assignment') labels.push(...result.unassigned);
    if (!labels.length) return;
    const { aiDataPayload } = nodeRequire('../warehouse/aiDataPayload.mts') as typeof import('../warehouse/aiDataPayload.mts');
    const output = await aiDataPayload({
        tool: 'app_run_action', ownerId: app.userId, orgId: app.organizationId, appId: app.id,
        rows: labels.map((label) => ({ label })), personal: {},
    });
    if (output.rows.length !== labels.length || labels.some((label, i) => label !== output.rows[i].label)) {
        refuse('analysis_access', 'Review the protected results inside the app or use app_preview_analysis for a summary.');
    }
}

export async function runStep(app: App, model: unknown, step: Row, ctx: Row) {
    try {
        const shared = nodeRequire('../actionExecutor/shared.js') as {
            buildServerScope: (c: Row) => unknown; resolveBinding: (binding: unknown, c: Row, scope: unknown) => unknown; writeViewer: (c: Row) => Row;
        };
        const scope = shared.buildServerScope(ctx);
        const resolve = (binding: unknown) => shared.resolveBinding(binding, ctx, scope);
        const source = sourceOf(step);
        const opts = settings(step, resolve);
        const reader = { app, model, assistant: ctx.analysisMcp === true, viewer: shared.writeViewer(ctx), role: typeof ctx.role === 'string' ? ctx.role : null };
        const rows = source.kind === 'records'
            ? await readRows(reader, String(source.tableId), opts, criteria(source, resolve))
            : resolve(source);
        const result = analyze(rows, opts);
        if (reader.assistant && source.kind === 'records') await checkOutput(app, model, source.tableId, result);
        return { ok: true, result };
    } catch (e) {
        if (!(e instanceof AnalysisError)) throw e;
        return { ok: false, code: e.code, error: e.message, retryable: false };
    }
}
