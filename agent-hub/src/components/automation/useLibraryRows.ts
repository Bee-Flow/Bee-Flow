import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { studioCountsKeys, type StudioCountsPayload } from '@/api/queries/studioCounts';
import type { AutomationListRow } from './useAutomationLibrary';
import { errorMessage, errorStatus } from '@/utils/caughtError';

const sources = { automations: 'fetchAutomations', folders: 'fetchFolders', steps: 'fetchSteps' };

/**
 * Each part of the library loads independently, once on entry (including
 * a direct editor URL) and when its editor closes. Retain the last good
 * response on failure. Only the newest read may change the result or state.
 */
export function useLibraryRows<T extends { id: string }>(
    kind: keyof typeof sources, read: <R>() => Promise<R>, editing = false,
) {
    const [rows, setRows] = useState<T[]>([]);
    const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
    const sequence = useRef(0);

    const refresh = useCallback(async () => {
        const request = ++sequence.current;
        setState('loading');
        try {
            const response = await read<Partial<Record<typeof kind, T[]>>>();
            if (request !== sequence.current) return;
            const list = response?.[kind];
            if (!Array.isArray(list) || list.some(row => !row?.id)) throw new Error(`Invalid ${kind} list`);
            setRows(list);
            setState('ready');
        } catch (error) {
            if (request !== sequence.current) return;
            console.warn(`[AITasksDesigner] ${sources[kind]} failed:`, errorMessage(error));
            // A temporary outage can show the last list. An explicit loss of
            // access must also remove private names from the quick switcher.
            if ([401, 403, 404].includes(errorStatus(error) || 0)) setRows([]);
            setState('error');
        }
    }, [kind, read]);

    useEffect(() => {
        if (editing && sequence.current > 0) return;
        // React may replay a mount before the effect has committed (e.g.
        // Strict Mode). Only the effect still mounted should send a GET.
        let cancelled = false;
        queueMicrotask(() => { if (!cancelled) void refresh(); });
        return () => { cancelled = true; };
    }, [editing, refresh]);

    return { rows, setRows, loading: state === 'loading', failed: state === 'error', refresh };
}

/**
 * /studio/counts can be cached for a minute. A completed, unfiltered list
 * read knows the newer owner count after creating, trashing or restoring.
 * Keep absent keys absent and never count items shared with this user.
 */
export function useLibraryCount(rows: AutomationListRow[], ready: boolean) {
    const client = useQueryClient();
    useEffect(() => {
        if (!ready || rows.some(row => !row.myRole)) return;
        const own = rows.filter(row => row.myRole === 'owner').length;
        client.setQueryData<StudioCountsPayload>(studioCountsKeys.all, data => {
            if (typeof data?.counts?.automations !== 'number' || data.counts.automations === own) return undefined;
            return { ...data, counts: { ...data.counts, automations: own } };
        });
    }, [client, rows, ready]);
}
