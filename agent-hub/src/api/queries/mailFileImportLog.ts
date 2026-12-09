// The files a mailbox connector's file import handled in earlier syncs, newest first
// (server/routes/studioAppMailImport.mts, stores/studioAppData/mailFileImports.mts), and
// "Import again" for a skipped one.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson } from '../typedRequest';

/** What one file's import wrote. */
export interface MailFileImportCounts {
    total?: number;
    inserted?: number;
    updated?: number;
    unchanged?: number;
    removed?: number;
    folded?: number;
    emptyKeys?: number;
    /** Times a derive rule of the table could not fill its field for a row (the field stayed empty). */
    deriveErrors?: number;
    /** The first of those failures: the row of the file (from 1), the rule, the field it left empty (null: all of the rule's), and why. */
    deriveFailures?: MailFileImportFailure[];
    /** Rows the import's row filter left out (only with a filter), and of those the rows it failed on. */
    filtered?: number;
    filterErrors?: number;
    /** The first rows the filter failed on: the row of the file (from 1) and why. */
    filterFailures?: Array<{ row: number; reason: string }>;
}

/** One failure of a derive rule on a row of an imported file. */
export interface MailFileImportFailure {
    row: number;
    rule: string;
    field: string | null;
    reason: string;
}

/** One handled file: imported with its counts, importing with its progress, or skipped with the reason. */
export interface MailFileImportEntry {
    id: string;
    file: string;
    outcome: 'imported' | 'skipped' | 'importing';
    rows: number;
    code: string | null;
    message: string | null;
    at: string | null;
    counts?: MailFileImportCounts | null;
    /** The limit a skipped file ran into (rows, or bytes for a file too large). */
    limit?: number | null;
    canImportAgain?: boolean;
}

/** The answer of "Import again": the outcome when the file was quick, else `done: false` while it goes on. */
export interface ImportAgainAnswer {
    done?: boolean;
    outcome?: 'imported' | 'skipped';
    rows?: number;
    code?: string | null;
    message?: string | null;
}

const mailFileImportLogKeys = {
    connector: (appId: string, connectorId: string) => ['mailFileImportLog', appId, connectorId] as const,
};

/** Files shown in the settings; the server keeps more. */
const SHOWN = 10;
/** How often the list is read again while a file is on its way in. */
const IMPORTING_POLL_MS = 3000;
/** How long the list waits for the entry of an "Import again" that went on in the background. */
export const IMPORT_AGAIN_WATCH_MS = 5 * 60_000;

/**
 * An "Import again" that went on in the background: its new entry comes only once the file is
 * downloaded and counted, so the list is read again until an entry newer than `afterId` (the
 * newest one when the button was pressed) has its outcome, or until `until`.
 */
export interface ImportAgainWatch {
    afterId: number;
    until: number;
}

/** Whether the list still waits for the outcome of an "Import again" that went on. */
export function stillWatching(watch: ImportAgainWatch | null | undefined, entries: MailFileImportEntry[] | undefined, now = Date.now()): boolean {
    if (!watch || now > watch.until) return false;
    return !(entries || []).some((e) => Number(e.id) > watch.afterId && e.outcome !== 'importing');
}

const importing = (entries: MailFileImportEntry[] | undefined) => (entries || []).some((e) => e.outcome === 'importing');

export function useMailFileImportLog(appId: string | null, connectorId: string, enabled: boolean, watch: ImportAgainWatch | null = null) {
    return useQuery<MailFileImportEntry[], Error>({
        queryKey: mailFileImportLogKeys.connector(appId || '', connectorId),
        enabled: enabled && !!appId,
        refetchInterval: (query) => (importing(query.state.data) || stillWatching(watch, query.state.data) ? IMPORTING_POLL_MS : false),
        queryFn: async ({ signal }) => {
            const body = await apiJson<'GET /api/studio-apps/{id}/data/connectors/{connectorId}/import-log', { entries?: MailFileImportEntry[] }>(
                'GET /api/studio-apps/{id}/data/connectors/{connectorId}/import-log',
                { params: { id: appId || '', connectorId }, query: { limit: SHOWN }, init: { signal } },
            );
            return body?.entries ?? [];
        },
    });
}

/**
 * "Import again" on a skipped file; the list is read again afterwards. `onStarted` runs when the
 * import goes on in the background (before that read, and also when the button is gone by then).
 */
export function useImportAgain(appId: string, connectorId: string, onStarted?: (() => void) | null) {
    const queryClient = useQueryClient();
    return useMutation<ImportAgainAnswer, Error, string>({
        mutationFn: (entryId) => apiJson<'POST /api/studio-apps/{id}/data/connectors/{connectorId}/import-log/{entryId}/import-again', ImportAgainAnswer>(
            'POST /api/studio-apps/{id}/data/connectors/{connectorId}/import-log/{entryId}/import-again',
            { params: { id: appId, connectorId, entryId: Number(entryId) }, body: {} },
        ),
        onSuccess: (data) => { if (data?.done === false) onStarted?.(); },
        onSettled: () => queryClient.invalidateQueries({ queryKey: mailFileImportLogKeys.connector(appId, connectorId) }),
    });
}

/**
 * The answer of "Import the newest file now": the outcome when the file was quick (`none` when
 * there was nothing to import: no matching file, or the newest one is in already), else
 * `done: false` while it goes on.
 */
export interface ImportNowAnswer {
    done?: boolean;
    outcome?: 'imported' | 'skipped' | 'none';
    file?: string;
    rows?: number;
    code?: string | null;
    message?: string | null;
}

/**
 * "Import the newest file now": the newest matching file in the mailbox, also when its mail came
 * in before the import was switched on. The list is read again afterwards; `onStarted` runs when
 * the import goes on in the background.
 */
export function useImportNow(appId: string, connectorId: string, onStarted?: (() => void) | null) {
    const queryClient = useQueryClient();
    return useMutation<ImportNowAnswer, Error, void>({
        mutationFn: () => apiJson<'POST /api/studio-apps/{id}/data/connectors/{connectorId}/import-now', ImportNowAnswer>(
            'POST /api/studio-apps/{id}/data/connectors/{connectorId}/import-now',
            { params: { id: appId, connectorId }, body: {} },
        ),
        onSuccess: (data) => { if (data?.done === false) onStarted?.(); },
        onSettled: () => queryClient.invalidateQueries({ queryKey: mailFileImportLogKeys.connector(appId, connectorId) }),
    });
}
