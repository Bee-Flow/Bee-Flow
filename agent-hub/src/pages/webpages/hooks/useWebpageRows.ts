import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/webpagesApi';
import { useWebpagesListQuery } from '@/api/queries/webpagesShell';
import type { WebpageRow } from '@/api/webpageEditorTypes';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { BuildSource } from '../SourcePicker';

const LIST_KEY = ['webpages', 'list'];
const NO_ROWS: WebpageRow[] = [];

/** What a build hands the editor: the new row and the brief to send to Bee. */
export interface BuiltPage {
    webpage: WebpageRow;
    prompt: string;
}

/**
 * The Webpages tab's list: the rows as read, then edited here (build,
 * duplicate, rename, delete) in the query cache without reading it again. The
 * sidebar's Toolbox row reads the same query, so it follows every change.
 *
 * A page is only ever MADE by describing it (`build`): POST /api/webpages with
 * the brief and the picked sources. The server names the page from the brief
 * and stores the brief as its instructions; the editor then sends the brief to
 * Bee as the first message of the page's chat.
 */
export function useWebpageRows({ enabled, t }: { enabled: boolean; t: TranslateFn }) {
    const queryClient = useQueryClient();
    const listQuery = useWebpagesListQuery<WebpageRow>(enabled);
    const webpages = listQuery.data ?? NO_ROWS;
    const [error, setError] = useState<string | null>(null);
    const [building, setBuilding] = useState(false);
    useAdjustOnChange([listQuery.errorUpdatedAt], () => { if (listQuery.error) setError(listQuery.error.message); });
    // The cached list IS the list: one write, and the sidebar's flyout reads it too.
    const setWebpages = useCallback((update: (rows: WebpageRow[]) => WebpageRow[]) => {
        queryClient.setQueryData<WebpageRow[]>(LIST_KEY, (prev) => update(prev ?? []));
    }, [queryClient]);

    /** Rejects on failure: the describe box keeps the brief, the only copy of what was asked. */
    const build = useCallback(async ({ prompt, sources }: { prompt: string; sources: BuildSource[] }): Promise<BuiltPage> => {
        setBuilding(true);
        try {
            const body = { prompt, sources: sources.map(({ kind, id }) => ({ kind, id })) };
            const { webpage, prompt: brief } = await api('/', { method: 'POST', body: JSON.stringify(body) });
            setWebpages(prev => [webpage, ...prev]);
            return { webpage, prompt: typeof brief === 'string' && brief ? brief : prompt };
        } catch (err) {
            setError((err as Error).message);
            throw err;
        } finally {
            setBuilding(false);
        }
    }, [setWebpages]);

    const clone = useCallback(async (id: string) => {
        const source = webpages.find(w => w.id === id);
        // DATA, not a label: the name goes into the row, so it is written in the reader's language once.
        const name = source ? t('webpages.copy_of', 'Copy of {name}', { name: source.name || '' }) : undefined;
        try {
            const { webpage } = await api(`/${id}/clone`, { method: 'POST', body: JSON.stringify({ name }) });
            setWebpages(prev => [webpage, ...prev]);
        } catch (err) { setError((err as Error).message); }
    }, [webpages, t, setWebpages]);

    const rename = useCallback(async (id: string, name: string) => {
        try {
            await api(`/${id}`, { method: 'PUT', body: JSON.stringify({ name }) });
            setWebpages(prev => prev.map(w => (w.id === id ? { ...w, name } : w)));
        } catch (err) { setError((err as Error).message); }
    }, [setWebpages]);

    const patchRow = useCallback((id: string, patch: Partial<WebpageRow>) => {
        setWebpages(prev => prev.map(w => (w.id === id ? { ...w, ...patch } : w)));
    }, [setWebpages]);
    const removeRow = useCallback((id: string) => {
        setWebpages(prev => prev.filter(w => w.id !== id));
    }, [setWebpages]);

    return {
        webpages, loading: listQuery.isPending && enabled, error, setError, building,
        build, clone, rename, patchRow, removeRow,
    };
}
