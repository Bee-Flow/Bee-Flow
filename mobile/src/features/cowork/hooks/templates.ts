/** Templates: the organisation's list, starting a task from one, and saving one's own task as one. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { coworkKeys } from '../api/keys';
import { listTemplates, saveAsTemplate, startFromTemplate } from '../api/templates';

interface Handlers {
    onSuccess?: () => void;
    onError?: (error: Error) => void;
}

export function useTemplates(enabled: boolean) {
    return useQuery({ queryKey: coworkKeys.templates, queryFn: ({ signal }) => listTemplates(signal), enabled, staleTime: 60_000, retry: 1 });
}

export function useStartFromTemplate(onStarted: (itemId: string) => void, handlers: Handlers = {}) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: startFromTemplate,
        onSuccess: ({ itemId }) => {
            void queryClient.invalidateQueries({ queryKey: coworkKeys.schedules });
            if (itemId) onStarted(itemId);
        },
        onError: handlers.onError,
    });
}

export function useSaveAsTemplate(id: string, handlers: Handlers = {}) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: () => saveAsTemplate(id),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: coworkKeys.templates });
            handlers.onSuccess?.();
        },
        onError: handlers.onError,
    });
}
