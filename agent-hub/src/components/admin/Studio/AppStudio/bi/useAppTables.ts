import { useQuery } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { TableColumn } from '../inspector/aiFieldMatching';
import { apiFetch } from '@/api/typedRequest';

/**
 * App Studio BI — the table/field catalogue hook.
 *
 * Reads GET /api/studio-apps/:appId/data/tables (the viewer-readable tables,
 * fields only — access rules never leave the server). It degrades gracefully:
 * a 404 (app has no data model yet, or the endpoint is empty) resolves to an
 * empty table list instead of an error, so the query builder renders a friendly
 * "no tables yet" state rather than crashing.
 *
 *   const { tables, fieldsFor, isLoading } = useAppTables(appId);
 *   const fields = fieldsFor(selectedTableId);   // [] when unknown
 */

/** One viewer-readable table of the app's data model: fields only, never its access rules. */
export interface AppTable {
    id: string;
    key: string;
    name?: string;
    fields?: TableColumn[];
    aiLookupEligible?: boolean;
    [key: string]: unknown;
}

interface TablesBody {
    error?: string;
    tables?: unknown;
}

async function fetchTables(appId: string | null | undefined, t: TranslateFn): Promise<AppTable[]> {
    const res = await apiFetch('GET /api/studio-apps/{id}/data/tables', { params: { id: String(appId) } });
    if (res.status === 404) return [];
    let body: TablesBody | null = null;
    try { body = await res.json(); } catch { body = null; }
    if (!res.ok) throw new Error(body?.error || t('studio_apps_bi.hooks.tables_load_failed', 'Could not load tables ({status})', { status: res.status }));
    return Array.isArray(body?.tables) ? body.tables : [];
}

/** Fields for a table resolved by id OR key (empty array when unknown). */
export function fieldsForTable(tables: AppTable[] | null | undefined, tableRef: string | null | undefined): TableColumn[] {
    const t = (Array.isArray(tables) ? tables : []).find((x) => x && (x.id === tableRef || x.key === tableRef));
    return t && Array.isArray(t.fields) ? t.fields : [];
}

/** `client` pins the query client for a caller that may sit outside the provider (it passes a spare one, and an unset appId never fetches). */
export default function useAppTables(appId: string | null | undefined, client?: QueryClient) {
    const { t } = useTranslation();
    const query = useQuery({
        queryKey: ['studio-app-tables', appId],
        queryFn: () => fetchTables(appId, t),
        enabled: !!appId,
        staleTime: 30_000,
        retry: false,
    }, client);

    const tables = useMemo(() => (Array.isArray(query.data) ? query.data : []), [query.data]);
    const fieldsFor = useCallback((tableRef: string | null | undefined) => fieldsForTable(tables, tableRef), [tables]);

    return {
        tables,
        fieldsFor,
        isLoading: !!appId && query.isLoading,
        isError: query.isError,
        error: query.error || null,
        refetch: query.refetch,
    };
}
