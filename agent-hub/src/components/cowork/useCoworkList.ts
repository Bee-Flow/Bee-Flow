/**
 * The owner's tasks (GET /api/cowork), for the home, the list, the sidebar's count and the bell: one query, so all of
 * them read the same list.
 *
 * Runs and the making of steps go on on the server, whatever page is open. While something in the list is on the go it
 * is read again every few seconds, and when that ends everything else Cowork shows is read again too.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listCowork } from '@/api/coworkApi';
import { isMaking, isRunning } from '@/api/coworkState';
import { waitingForFirstRun } from '@/utils/coworkTaskState';
import type { CoworkItem } from '@/api/cowork.types';

type List = Awaited<ReturnType<typeof listCowork>>;

const COWORK_LIST_KEY = ['cowork', 'list'] as const;
const LIVE_POLL_MS = 5_000;
/** With something switched on, now and then: a run its clock starts is noticed. */
const QUIET_POLL_MS = 60_000;

/** Something of it is on the go: a run, the making of its steps, or a first run that is about to start. */
const busy = (item: CoworkItem): boolean => isRunning(item) || isMaking(item.planJob) || waitingForFirstRun(item);

/** What Cowork shows besides the list itself. */
const besideList = { queryKey: ['cowork'], predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => queryKey[1] !== 'list' };

/** Something that was on the go in `before` no longer is in `now`. */
function somethingEnded(before: List | undefined, now: List): boolean {
    const still = new Set(now.items.filter(busy).map((item) => item.id));
    return !!before?.items.some((item) => busy(item) && !still.has(item.id));
}

export default function useCoworkList() {
    const client = useQueryClient();
    return useQuery<List>({
        queryKey: COWORK_LIST_KEY,
        staleTime: 0,
        retry: false,
        refetchInterval: ({ state: { data } }) => {
            if (data?.items.some(busy)) return LIVE_POLL_MS;
            return data?.items.some((item) => item.isActive) ? QUIET_POLL_MS : false;
        },
        refetchIntervalInBackground: true,
        queryFn: async () => {
            const before = client.getQueryData<List>(COWORK_LIST_KEY);
            const now = await listCowork();
            if (somethingEnded(before, now)) void client.invalidateQueries(besideList);
            return now;
        },
    });
}
