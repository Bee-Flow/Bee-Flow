// The files a mailbox connector's file import handled in earlier syncs, newest first
// (server/routes/studioAppMailImport.mts, stores/studioAppData/mailFileImports.mts).

import { useQuery } from '@tanstack/react-query';
import { apiJson } from '../typedRequest';

/** One handled file: imported with its row count, or skipped with the code and message of the reason. */
export interface MailFileImportEntry {
    id: string;
    file: string;
    outcome: 'imported' | 'skipped';
    rows: number;
    code: string | null;
    message: string | null;
    at: string | null;
}

const mailFileImportLogKeys = {
    connector: (appId: string, connectorId: string) => ['mailFileImportLog', appId, connectorId] as const,
};

/** Files shown in the settings; the server keeps more. */
const SHOWN = 10;

export function useMailFileImportLog(appId: string | null, connectorId: string, enabled: boolean) {
    return useQuery<MailFileImportEntry[], Error>({
        queryKey: mailFileImportLogKeys.connector(appId || '', connectorId),
        enabled: enabled && !!appId,
        queryFn: async ({ signal }) => {
            const body = await apiJson<'GET /api/studio-apps/{id}/data/connectors/{connectorId}/import-log', { entries?: MailFileImportEntry[] }>(
                'GET /api/studio-apps/{id}/data/connectors/{connectorId}/import-log',
                { params: { id: appId || '', connectorId }, query: { limit: String(SHOWN) }, init: { signal } },
            );
            return body?.entries ?? [];
        },
    });
}
