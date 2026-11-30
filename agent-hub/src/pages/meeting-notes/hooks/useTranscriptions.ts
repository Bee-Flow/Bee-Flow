import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { meetingNotesKey, useTranscriptionsQuery } from '@/api/queries/meetingLibrary';
import { studioCountsKeys } from '@/api/queries/studioCounts';
import type { MeetingNote, MeetingRowPatch } from '../detail/meetingDetailTypes';

const NO_NOTES: MeetingNote[] = [];

/**
 * The library's notes. The list re-reads itself while any note is still
 * transcribing (see useTranscriptionsQuery); `reload` is the explicit re-read
 * that shows the spinner, and the *Local functions edit the cached list in
 * place (rename, delete, a note that was just created).
 */
export default function useTranscriptions() {
    const queryClient = useQueryClient();
    const query = useTranscriptionsQuery();
    const { refetch } = query;
    const [reloading, setReloading] = useState(false);

    // The navigation's meeting count is its own query: a note added or removed here must
    // change it too, or the rail says 1 while this list holds 2.
    const recount = useCallback(() => { void queryClient.invalidateQueries({ queryKey: studioCountsKeys.all }); }, [queryClient]);

    const reload = useCallback(async () => {
        setReloading(true);
        try { await refetch(); recount(); } finally { setReloading(false); }
    }, [refetch, recount]);

    const edit = useCallback((update: (prev: MeetingNote[]) => MeetingNote[]) => {
        const before = queryClient.getQueryData<MeetingNote[]>(meetingNotesKey)?.length ?? 0;
        queryClient.setQueryData<MeetingNote[]>(meetingNotesKey, (prev) => update(prev ?? NO_NOTES));
        if ((queryClient.getQueryData<MeetingNote[]>(meetingNotesKey)?.length ?? 0) !== before) recount();
    }, [queryClient, recount]);

    const removeLocal = useCallback((id: string) => {
        edit((prev) => prev.filter((t) => t.id !== id));
    }, [edit]);

    const patchLocal = useCallback((id: string, patch: MeetingRowPatch) => {
        edit((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    }, [edit]);

    const upsertLocal = useCallback((item: MeetingNote | null | undefined) => {
        if (!item || !item.id) return;
        edit((prev) => {
            const idx = prev.findIndex((t) => t.id === item.id);
            if (idx === -1) return [item, ...prev];
            const next = [...prev];
            next[idx] = { ...next[idx], ...item };
            return next;
        });
    }, [edit]);

    return {
        items: query.data ?? NO_NOTES,
        loading: query.isPending || reloading,
        error: query.error,
        reload, removeLocal, patchLocal, upsertLocal,
    };
}
