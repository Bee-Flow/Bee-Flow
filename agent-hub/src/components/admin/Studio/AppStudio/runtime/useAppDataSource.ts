import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { reportAppVersion } from './appVersionSignal';
import { NOT_BATCHED, queueRead, unwrapReadResult } from '@/api/dataBatchClient';
import { useDataContext } from './DataContext';
import { dataErrorFromResponse, isRateLimited, type DataError } from '@/api/dataErrors';
import { dataCacheKey } from './resolveBinding';
import { apiUrl } from '@/api/typedRequest';
import { studioAppFetch } from '@/api/queries/studioApps';
import type { ConnectorBinding, DataBinding } from './resolveBinding.types';
import { measureQuery } from './measureBinding';
import { rememberScales } from './fieldScales';

/** The bindings this hook fetches: a data read, or a connector run. */
type FetchBinding = DataBinding | ConnectorBinding;

/** What a read answers with, once unwrapped. */
interface ReadBody {
    rows?: unknown[];
    result?: unknown;
    records?: unknown[];
    appVersion?: unknown;
}

// While EDITING, records are fetched in "sample" mode: a small, capped page so
// bound grids/charts/relation inputs show real data without paying for a full
// scan. The published run view fetches live (non-sampled).
const SAMPLE_LIMIT = 50;

/**
 * App Studio runtime — the record/records/dataset/connector fetch hook.
 *
 * Given a data binding, it fetches from the live backend endpoints:
 *   GET  /api/studio-apps/:appId/data/tables/:tableId/records
 *   POST /api/studio-apps/:appId/data/query
 *   POST /api/studio-apps/:appId/data/connectors/:connectorId/run
 * and mirrors the react-query lifecycle into the shared DataContext so
 * resolveBinding resolves it. Called by AppDataScope's BindingFetcher for
 * every data binding on the active screen. Degrades to an EMPTY result
 * (never crashes):
 *   404              → [] (records/records/connector) or null (record/dataset)
 *   other non-ok     → react-query error state (surfaced, never thrown to UI)
 *   network failure  → react-query error state
 *
 * Records, aggregates and datasets are offered to ./dataBatchClient first,
 * which coalesces the bindings that start together into ONE POST to
 * /data/batch — a 19-tile dashboard as two requests instead of nineteen. That
 * is a transport detail: the query, its key, its interval and its invalidation
 * are unchanged, the fail-soft rules are applied identically on both roads, and
 * whenever batching is unavailable (an older server, a fail-closed public or
 * demo transport) the client is handed NOT_BATCHED and everything below runs
 * exactly as it always has. Connectors and the org directory never batch.
 */

const DATA_KINDS = new Set<string | undefined>(['record', 'records', 'aggregate', 'dataset', 'connector', 'measures']);

export function qs(params: ArrayLike<unknown>|{ [s: string]: unknown; }) {
    const usp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
        if (v == null || v === '') continue;
        usp.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    }
    const s = usp.toString();
    return s ? `?${s}` : '';
}

/**
 * Carry the HTTP status (and the server's own Retry-After) on the thrown error.
 *
 * Without this every failure is an indistinguishable `new Error(message)`, so
 * the retry rule below cannot tell "the viewer is over the per-minute budget"
 * from "this query is broken" — and a 429 became red "could not be loaded" text
 * in the component instead of a short wait. Shared with the batch path, which
 * has to produce identical errors — see ./dataErrors.
 */
const dataError = dataErrorFromResponse;

;

/** The page size for a record/records read — capped hard while editing. */
export function recordLimit(binding: DataBinding, sample: boolean) {
    if (!sample) return binding.limit;
    return Math.min(Number.isFinite(binding.limit) ? Number(binding.limit) : SAMPLE_LIMIT, SAMPLE_LIMIT);
}

/**
 * A dataset binding's parameter values (already resolved to literals by the
 * fetcher layer), or null when it sends none: a request without params is the
 * request it always was.
 */
function datasetParams(binding: FetchBinding): Record<string, unknown> | null {
    const p = binding.kind === 'dataset' ? binding.params : null;
    return p && typeof p === 'object' && !Array.isArray(p) && Object.keys(p).length > 0 ? p as Record<string, unknown> : null;
}

/**
 * The optional parts of a record read (several sort columns, the related rows to bring along, the
 * columns to load): each travels only when the binding has it, on both roads.
 */
const recordReadExtras = (b: DataBinding) => ({ orderBy: b.orderBy ?? undefined, expand: b.expand ?? undefined, fields: b.fields ?? undefined });

/**
 * The query an aggregate binding sends, the same on the batch road and on /data/query. Note
 * the key rename: the binding says `filter` (matching records), the server says `filters`.
 */
const aggregateQuery = (b: DataBinding) => ({
    tableId: b.tableId,
    filters: b.filter ?? undefined,
    match: b.match ?? undefined,
    groupBy: b.groupBy ?? undefined,
    aggregates: b.aggregates ?? undefined,
    sort: b.sort ?? undefined,
    orderBy: b.orderBy ?? undefined,
    groupFilter: b.groupFilter ?? undefined,
    limit: b.limit ?? undefined,
});

/**
 * The batch descriptor for a binding, or null if this kind never batches.
 *
 * Connectors are excluded because they are not a read: another router, another
 * limiter, and a server-side call to a third party. `sys_org_members` is
 * excluded because it is the organisation's member directory rather than app
 * data — the batch route knows nothing about it, and would answer a truthful
 * 404 that the caller would degrade to an empty picker.
 */
function batchDescriptor(id: string, binding: FetchBinding, limit: unknown) {
    if (binding.kind === 'connector') return null;
    if (binding.kind === 'dataset') {
        if (binding.datasetId === 'sys_org_members') return null;
        const params = datasetParams(binding);
        return { id, kind: 'dataset', datasetId: binding.datasetId, ...(params ? { params } : {}) };
    }
    if (binding.kind === 'aggregate') return { id, kind: 'aggregate', ...aggregateQuery(binding) };
    if (binding.kind === 'measures') return { id, kind: 'measures', ...measureQuery(binding) };
    // record + records are one query; which of the rows the caller wants is a
    // client-side concern, exactly as it is on the single-request path.
    return {
        id,
        kind: 'records',
        tableId: binding.tableId,
        filters: binding.filter ?? undefined,
        match: binding.match ?? undefined,
        search: binding.search ?? undefined,
        sort: binding.sort ?? undefined,
        ...recordReadExtras(binding),
        limit,
    };
}

/** A dataset answer that is a measure answer: rows with the columns (splits and measures) and the moment they were computed. */
function isMeasureAnswerBody(body: unknown): boolean {
    const b = body as { rows?: unknown; columns?: unknown; asOf?: unknown } | null;
    return !!b && Array.isArray(b.rows) && typeof b.asOf === 'string' && Array.isArray(b.columns) && b.columns.some((c) => !!c && typeof c === 'object' && ((c as { kind?: unknown }).kind === 'measure' || (c as { kind?: unknown }).kind === 'by'));
}

/**
 * Try to serve a binding from a coalesced batch.
 *
 * Returns NOT_BATCHED whenever the caller must make the request itself — this
 * kind never batches, or the server/transport cannot. The 404 fallbacks handed
 * to unwrapReadResult are exactly the ones fetchBinding applies below; that
 * duplication is deliberate and load-bearing, because the two roads must
 * degrade identically.
 */
async function fetchBatched(appId: string | null, binding: FetchBinding, key: string | null, { sample, limit }: { sample: boolean; limit: unknown }) {
    // The id must separate sampled from live, exactly as the react-query key
    // does: an editor canvas and a run view can ask for the same binding in the
    // same millisecond, and they want different page sizes.
    const id = key ? `${sample ? 'sample' : 'live'}:${key}` : null;
    const read = id ? batchDescriptor(id, binding, limit) : null;
    if (!read) return NOT_BATCHED;

    const answer = await queueRead(appId, read);
    if (answer === NOT_BATCHED) return NOT_BATCHED;

    // `undefined` marks "the server said 404" — a successful read's `data` is
    // always an object, so the two can never be confused.
    const body = unwrapReadResult(answer.result, undefined) as ReadBody | null | undefined;

    if (binding.kind === 'aggregate') {
        return Array.isArray(body?.rows) ? body.rows : [];
    }
    // The whole answer (rows, columns, asOf): the resolver takes the value and the moment from it.
    if (binding.kind === 'measures') return body ?? null;
    if (binding.kind === 'dataset') {
        if (body === undefined) return null;
        // A saved view that reads measures answers like a measure query: the whole answer (rows, columns, asOf) is kept.
        if (isMeasureAnswerBody(body)) return body;
        return (body as ReadBody).result !== undefined ? (body as ReadBody).result : body;
    }
    if (body === undefined) return binding.kind === 'record' ? null : [];
    reportAppVersion(encodeURIComponent(String(appId)), answer.appVersion as string | number | null | undefined);
    rememberScales('tableId' in binding ? binding.tableId : null, body);
    const rows = Array.isArray((body as ReadBody).records) ? (body as ReadBody).records as NonNullable<ReadBody['records']> : [];
    return binding.kind === 'record' ? (rows[0] ?? null) : rows;
}

export async function fetchBinding(appId: string | null, binding: FetchBinding, {
    sample = false, cacheKey = null, actionRead = false,
}: { sample?: boolean; cacheKey?: string | null; actionRead?: boolean } = {}) {
    const id = encodeURIComponent(String(appId));
    if (binding.kind === 'connector') {
        // Runs server-side with the owner's (or, for runAs:'viewer' connectors,
        // the viewer's) connection; params are already resolved to literals
        // (resolveBindingParams) by the fetcher layer.
        const res = await studioAppFetch(apiUrl('POST /api/studio-apps/{id}/data/connectors/{connectorId}/run', { params: { id: String(appId), connectorId: binding.connectorId ?? '' } }), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ params: (binding.params && typeof binding.params === 'object' && !Array.isArray(binding.params)) ? binding.params : {} }),
        });
        if (res.status === 404) return []; // connector not found / app not live → empty
        let body = null;
        try { body = await res.json(); } catch { body = null; }
        if (!res.ok) {
            // 409 connection_required (runAs:'viewer' + no connection): a
            // human-readable message plus typed code/provider fields so bound
            // components and the pre-flight banner can render "connect first".
            const err: DataError = body?.code === 'connection_required'
                ? Object.assign(
                    new Error(`Connect ${body?.provider || 'this app'} in Settings → Connections to load this data`),
                    { status: res.status },
                )
                : dataError(res, body, 'Could not run connector');
            if (body?.code) err.code = body.code;
            if (body?.provider) err.provider = body.provider;
            throw err;
        }
        return Array.isArray(body?.rows) ? body.rows : [];
    }

    // record / records — while editing, cap the page and flag it as a sample
    // (the server ignores unknown params harmlessly if it isn't live yet).
    const limit = recordLimit(binding, sample);

    // One request for the whole screen where the server supports it. Returns
    // NOT_BATCHED — never data — when it does not, and then everything below
    // runs exactly as it always has.
    const batched = await fetchBatched(appId, binding, cacheKey, { sample, limit });
    if (batched !== NOT_BATCHED) return batched;
    // Measures are read only through the batch: a transport without one cannot read them.
    if (binding.kind === 'measures') throw Object.assign(new Error('Measures cannot be read here'), { status: 501 });

    const signal = actionRead ? AbortSignal.timeout(30_000) : undefined;
    if (binding.kind === 'aggregate') {
        // The /data/query endpoint already accepts an INLINE descriptor, so a
        // count-per-status needs no saved dataset and no new route (aggregateQuery).
        const res = await studioAppFetch(apiUrl('POST /api/studio-apps/{id}/data/query', { params: { id: String(appId) } }), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(aggregateQuery(binding)),
            ...(signal ? { signal } : {}),
        });
        if (res.status === 404 && !actionRead) return [];
        let body = null;
        try { body = await res.json(); } catch { body = null; }
        if (!res.ok) throw dataError(res, body, 'Could not load totals');
        return Array.isArray(body?.rows) ? body.rows : [];
    }
    if (binding.kind === 'dataset') {
        const params = datasetParams(binding);
        const res = await studioAppFetch(apiUrl('POST /api/studio-apps/{id}/data/query', { params: { id: String(appId) } }), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ...(sample ? { datasetId: binding.datasetId, sample: true, limit: SAMPLE_LIMIT } : { datasetId: binding.datasetId }),
                ...(params ? { params } : {}),
            }),
        });
        if (res.status === 404) return null; // endpoint not live yet → empty
        let body = null;
        try { body = await res.json(); } catch { body = null; }
        if (!res.ok) throw dataError(res, body, 'Could not load dataset');
        return body && body.result !== undefined ? body.result : body;
    }

    const query = qs({
        filter: binding.filter,
        match: binding.match,
        search: binding.search,
        sort: binding.sort,
        ...recordReadExtras(binding),
        limit,
        sample: sample ? 1 : undefined,
    });
    const res = await studioAppFetch(`${apiUrl('GET /api/studio-apps/{id}/data/tables/{tableId}/records', { params: { id: String(appId), tableId: binding.tableId ?? '' } })}${query}`, signal ? { signal } : undefined);
    if (res.status === 404 && !actionRead) return binding.kind === 'record' ? null : [];
    let body = null;
    try { body = await res.json(); } catch { body = null; }
    if (!res.ok) throw dataError(res, body, 'Could not load records');
    // Which published generation the SERVER is on. Reported, not returned:
    // the run page listens for it and offers a reload when it moves past the
    // version this session loaded. See appVersionSignal.
    reportAppVersion(id, body?.appVersion);
    rememberScales(binding.tableId, body);
    const rows = Array.isArray(body?.records) ? body.records : Array.isArray(body) ? body : [];
    return binding.kind === 'record' ? (rows[0] ?? null) : rows;
}

/**
 * Never poll faster than this. The data-read endpoint allows 60 requests per
 * minute per user+app (STUDIO_APP_DATA_READ_RPM), which is shared with every
 * click the viewer makes — a screen that spent all of it on background polling
 * would make the app feel broken, not live.
 */
export const MIN_REFRESH_MS = 15_000;

/**
 * Everything except "you are over the per-minute read budget" is a real
 * failure and is surfaced immediately — a blind retry would only hide it.
 * A 429 is different: the data is fine, the viewer just spent the budget,
 * and the server tells us exactly how long to wait. react-query keeps the
 * previous rows on screen while a retry is pending, so a busy minute now
 * looks like a slightly late table instead of red "could not be loaded".
 * Shared with the paged reads (pagedSource.tsx).
 */
export const RATE_LIMIT_RETRY = {
    retry: (attempt: number, err: DataError) => isRateLimited(err) && attempt < 2,
    retryDelay: (attempt: number, err: DataError) => (isRateLimited(err) && err.retryAfter
        ? (err.retryAfter + 1) * 1000
        : Math.min(30_000, 2_000 * 2 ** attempt)),
};

export default function useAppDataSource(binding: unknown, { appId: appIdOverride, sample = false, refreshMs = 0 }: { appId?: string | null; sample?: boolean; refreshMs?: number } = {}) {
    const ctx = useDataContext();
    const appId = appIdOverride ?? ctx.appId;
    const key = dataCacheKey(binding as FetchBinding | null | undefined);
    const enabled = !!key && !!appId && DATA_KINDS.has((binding as FetchBinding | null | undefined)?.kind);

    // Editing never polls: the canvas re-renders on every keystroke and sampled
    // data is a preview, not a live view.
    const intervalMs = (!sample && Number.isFinite(refreshMs) && refreshMs >= MIN_REFRESH_MS) ? refreshMs : false;

    const query = useQuery<unknown, DataError>({
        // Sampled and live share nothing: cache them under distinct keys so an
        // edit-mode sample never masquerades as the full published result.
        queryKey: ['studio-app-data', appId, sample ? 'sample' : 'live', key],
        queryFn: () => fetchBinding(appId, binding as FetchBinding, { sample, cacheKey: key }),
        enabled,
        // A polled query must go stale BEFORE its own tick, or refetchInterval
        // fires against fresh cache and does nothing at all.
        staleTime: intervalMs ? Math.min(30_000, intervalMs - 1_000) : 30_000,
        refetchInterval: intervalMs,
        // Pinned explicitly rather than left to the default: this is the rule
        // that stops a forgotten background tab from polling all day.
        refetchIntervalInBackground: false,
        ...RATE_LIMIT_RETRY,
    });

    // Mirror the query lifecycle into the shared store so resolveBinding sees it.
    // Depend on the stable setEntry, NOT the whole ctx: the context value embeds
    // dataState, so a ctx dep would refire this effect after its own write —
    // with the fresh entry object below, an infinite update loop.
    const { setEntry, retainEntry, releaseEntry } = ctx;
    // Read the ids ONCE, defensively. `binding` is null whenever a required
    // filter has nothing to resolve against (nothing selected yet), and a
    // dependency array is evaluated on every render — the `enabled` guard
    // inside the effect body does not protect it. Dereferencing null there
    // crashed the whole app to the error boundary the moment a screen with a
    // selection-scoped component first rendered.
    const tableId = (binding as DataBinding | null | undefined)?.tableId ?? null;
    const datasetId = (binding as DataBinding | null | undefined)?.datasetId ?? null;
    const connectorId = (binding as ConnectorBinding | null | undefined)?.connectorId ?? null;

    useEffect(() => {
        if (!enabled || !key) return;
        const status = query.isError ? 'error' : query.isSuccess ? 'success' : 'loading';
        setEntry(key, {
            status,
            result: query.data,
            error: query.error ? (query.error.message || String(query.error)) : null,
            // Typed error metadata (connector 409s): 'connection_required' +
            // the provider id lets consumers render a "connect first" state.
            errorCode: query.error?.code ?? null,
            errorProvider: query.error?.provider ?? null,
            tableId,
            datasetId,
            connectorId,
        });
    }, [enabled, key, query.data, query.isError, query.isSuccess, query.error, setEntry, tableId, datasetId, connectorId]);

    // An entry outlives its fetcher otherwise: every screen change and every
    // new resolved filter mints a fresh cache key, so the store would grow for
    // the whole session. Kept in its OWN effect — the mirror effect above
    // re-runs on each query tick, and evicting there would blank the entry
    // (isLoading) between two paints.
    //
    // REFCOUNTED, because a cache key is shared: two fetchers with the same
    // binding hold the same entry, and an unconditional evict on one unmount
    // blanked it under the other. The entry goes when the LAST holder does.
    useEffect(() => {
        if (!enabled || !key) return undefined;
        retainEntry(key);
        return () => releaseEntry(key);
    }, [enabled, key, retainEntry, releaseEntry]);

    return { ...query, cacheKey: key };
}
