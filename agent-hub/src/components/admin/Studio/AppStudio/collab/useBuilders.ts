// The people who build an app (server: GET /api/studio-apps/:id/builders), read once per app and
// shared: the builders panel, the roles view and the editor header all ask who the caller is here.

import { useQuery } from '@tanstack/react-query';
import { collabApi } from './collabApi';
import type { BuildRole } from './collabApi';

export const BUILDERS_KEY = (appId: string) => ['studio-app-builders', appId];

export default function useBuilders(appId: string | null | undefined) {
    return useQuery({ queryKey: BUILDERS_KEY(appId ?? ''), queryFn: () => collabApi.listBuilders(appId ?? ''), enabled: !!appId, retry: false, staleTime: 30_000 });
}

/** The caller's role in building the app: 'owner', 'builder', or null while unknown. */
function useBuildRole(appId: string | null | undefined): BuildRole | null {
    return useBuilders(appId).data?.role ?? null;
}
