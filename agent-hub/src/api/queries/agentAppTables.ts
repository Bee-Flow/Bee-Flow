// The App Studio apps and tables the agent editor names and offers for `config.tools.appTables`:
// `GET /api/studio-apps` (the apps this person may open) and `GET /api/studio-apps/{id}/data/tables`
// (the tables of one app their role may read). No route of its own: an agent may only be given a
// table its editor can see. Responses are typed here; the generated types describe the requests.

import { useQuery } from '@tanstack/react-query';
import { apiJson } from '../typedRequest';

export interface StudioAppName { id: string; name: string }
export interface StudioTableName { id: string; name: string }

function named(list: unknown): Array<{ id: string; name: string }> {
    if (!Array.isArray(list)) throw new Error('not a list');
    return list
        .filter((r): r is { id: unknown; name?: unknown } => !!r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string')
        .map(r => ({ id: r.id as string, name: typeof r.name === 'string' && r.name ? r.name : (r.id as string) }));
}

async function appList(): Promise<StudioAppName[]> {
    const body = await apiJson<'GET /api/studio-apps', { apps?: unknown }>('GET /api/studio-apps');
    return named(body?.apps);
}

async function tablesOf(appId: string): Promise<StudioTableName[]> {
    const body = await apiJson<'GET /api/studio-apps/{id}/data/tables', { tables?: unknown }>('GET /api/studio-apps/{id}/data/tables', { params: { id: appId } });
    return named(body?.tables);
}

/** The apps this person may open; throws on a refused or malformed answer. */
export function useStudioAppList(enabled: boolean) {
    return useQuery<StudioAppName[], Error>({
        queryKey: ['agentWizard', 'studioApps'],
        enabled,
        queryFn: appList,
        staleTime: 30_000,
        retry: false,
    });
}

/** The tables of one app this person's role may read. */
export function useStudioAppTables(appId: string | null) {
    return useQuery<StudioTableName[], Error>({
        queryKey: ['agentWizard', 'studioAppTables', appId],
        enabled: !!appId,
        queryFn: () => tablesOf(appId as string),
        staleTime: 30_000,
        retry: false,
    });
}

/**
 * The names behind the app-table grants: the app list, and the tables of every granted app.
 * An app whose tables could not be read has `null` there (its rows stay, unnamed).
 */
export function useAppTableGrantNames(enabled: boolean, appIds: readonly string[]) {
    const key = [...new Set(appIds)].sort();
    return useQuery<{ apps: StudioAppName[]; tables: Record<string, StudioTableName[] | null> }, Error>({
        queryKey: ['agentWizard', 'appTableGrantNames', key.join(',')],
        enabled: enabled && key.length > 0,
        queryFn: async () => {
            const [apps, ...lists] = await Promise.all([
                appList(),
                ...key.map(id => tablesOf(id).catch(() => null)),
            ]);
            return { apps: apps as StudioAppName[], tables: Object.fromEntries(key.map((id, i) => [id, lists[i] as StudioTableName[] | null])) };
        },
        staleTime: 30_000,
        retry: false,
    });
}
