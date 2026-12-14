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

export async function runStep(app: App, model: unknown, step: Row, ctx: Row) {
    try {
        const shared = nodeRequire('../actionExecutor/shared.js') as {
            buildServerScope: (c: Row) => unknown; resolveBinding: (binding: unknown, c: Row, scope: unknown) => unknown; writeViewer: (c: Row) => Row;
        };
        const scope = shared.buildServerScope(ctx);
        const resolve = (binding: unknown) => shared.resolveBinding(binding, ctx, scope);
        const source = sourceOf(step);
        const opts = settings(step, resolve);
        const reader = { app, model, viewer: shared.writeViewer(ctx), role: typeof ctx.role === 'string' ? ctx.role : null };
        const rows = source.kind === 'records'
            ? await readRows(reader, String(source.tableId), opts, criteria(source, resolve))
            : resolve(source);
        return { ok: true, result: analyze(rows, opts) };
    } catch (e) {
        if (!(e instanceof AnalysisError)) throw e;
        return { ok: false, code: e.code, error: e.message, retryable: false };
    }
}
