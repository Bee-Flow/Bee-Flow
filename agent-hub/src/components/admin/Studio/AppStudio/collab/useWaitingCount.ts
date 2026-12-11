// How many builders' changes wait for the owner of an app, for the badges where the owner looks
// (the Roles segment of the editor header, the Builders tab of the Roles view). The same query as
// the list itself (WaitingChanges), read again every half minute while the editor is open.

import { useQuery } from '@tanstack/react-query';
import { collabApi } from './collabApi';
import useBuilders from './useBuilders';

export const PENDING_KEY = (appId: string) => ['studio-app-pending-changes', appId];

/** How often an open editor asks again how many changes wait. */
export const WAITING_POLL_MS = 30_000;

/** The number of changes that wait for the caller, when they own the app; 0 for anyone else. */
export default function useWaitingCount(appId: string | null | undefined): number {
    const isOwner = useBuilders(appId).data?.role === 'owner';
    const pending = useQuery({
        queryKey: PENDING_KEY(appId ?? ''), queryFn: () => collabApi.listPendingChanges(appId ?? ''),
        enabled: !!appId && isOwner, retry: false, staleTime: 10_000, refetchInterval: WAITING_POLL_MS,
    });
    return isOwner ? (pending.data?.changes?.length ?? 0) : 0;
}

/**
 * Where a link opens the builders of an app: the Roles view on its Builders tab. Set by the deep
 * link (studio/apps/<id>/builders), taken once by the Roles view when it opens.
 */
const buildersAsked = new Set<string>();
export function askForBuilders(appId: string): void { buildersAsked.add(appId); }
export function takeBuildersAsk(appId: string | null | undefined): boolean {
    if (!appId || !buildersAsked.has(appId)) return false;
    buildersAsked.delete(appId);
    return true;
}
