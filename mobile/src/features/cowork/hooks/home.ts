/** Cowork's home: today, the month's AI cost, the budget, and how each task's last run ended. One query for every reader. */

import { useQuery } from '@tanstack/react-query';

import { getHome } from '../api/home';
import { coworkKeys } from '../api/keys';

export function useCoworkHome() {
    return useQuery({
        queryKey: coworkKeys.home,
        queryFn: ({ signal }) => getHome(signal),
        staleTime: 15_000,
        refetchInterval: 60_000,
        retry: false,
    });
}
