/** Cowork preferences: each switch saves at once, and the screen shows what the server answered. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { coworkKeys } from '../api/keys';
import { getDailyMail, getHabits, setDailyMail, setHabits, type Habits } from '../api/preferences';

interface Handlers {
    onError?: (error: Error) => void;
}

export function useDailyMail() {
    return useQuery({ queryKey: coworkKeys.dailyMail, queryFn: ({ signal }) => getDailyMail(signal), staleTime: 60_000, retry: 1 });
}

export function useHabits() {
    return useQuery({ queryKey: coworkKeys.habits, queryFn: ({ signal }) => getHabits(signal), staleTime: 60_000, retry: 1 });
}

export function useSetDailyMail(handlers: Handlers = {}) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: setDailyMail,
        onSuccess: (mail) => queryClient.setQueryData(coworkKeys.dailyMail, mail),
        onError: handlers.onError,
    });
}

export function useSetHabits(handlers: Handlers = {}) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: setHabits,
        onSuccess: (on) => queryClient.setQueryData<Habits>(coworkKeys.habits, (was) => (was ? { ...was, on } : was)),
        onError: handlers.onError,
    });
}
