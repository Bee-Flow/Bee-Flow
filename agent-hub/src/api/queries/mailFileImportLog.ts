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

export function useMailFileImportLog(appId: string | null, connectorId: string, enabled: boolean) {
    return useQuery<MailFileImportEntry[], Error>({
        queryKey: mailFileImportLogKeys.connector(appId || '', connectorId),
        enabled: enabled && !!appId,
        refetchInterval: (query) => ((query.state.data || []).some((e) => e.outcome === 'importing') ? IMPORTING_POLL_MS : false),
        queryFn: async ({ signal }) => {
            const body = await apiJson<'GET /api/studio-apps/{id}/data/connectors/{connectorId}/import-log', { entries?: MailFileImportEntry[] }>(
                'GET /api/studio-apps/{id}/data/connectors/{connectorId}/import-log',
                { params: { id: appId || '', connectorId }, query: { limit: SHOWN }, init: { signal } },
            );
            return body?.entries ?? [];
        },
    });
}

/** "Import again" on a skipped file; the list is read again afterwards. */
export function useImportAgain(appId: string, connectorId: string) {
    const queryClient = useQueryClient();
    return useMutation<ImportAgainAnswer, Error, string>({
        mutationFn: (entryId) => apiJson<'POST /api/studio-apps/{id}/data/connectors/{connectorId}/import-log/{entryId}/import-again', ImportAgainAnswer>(
            'POST /api/studio-apps/{id}/data/connectors/{connectorId}/import-log/{entryId}/import-again',
            { params: { id: appId, connectorId, entryId: Number(entryId) }, body: {} },
        ),
        onSettled: () => queryClient.invalidateQueries({ queryKey: mailFileImportLogKeys.connector(appId, connectorId) }),
    });
}
