import { useCallback, useEffect, useRef, useState } from 'react';
import { logger } from '@/utils/logger';
import type { RunLogRow } from './runLogSentence';

type ReadPage = (cursor: string | null) => Promise<unknown>;
interface Page {
    runs?: RunLogRow[];
    nextCursor?: string | null;
}

interface List {
    source: ReadPage;
    rows: RunLogRow[];
    cursor: string | null;
}

function append(rows: RunLogRow[], page: RunLogRow[]) {
    const seen = new Set(rows.map(row => row.id));
    return [...rows, ...page.filter(row => !seen.has(row.id))];
}

/**
 * On returning from a run, reconcile the newest page without losing the
 * pages below it. Only keep an older tail when the two pages overlap.
 */
function replaceHead(source: ReadPage, prior: List | null, page: Page): List {
    const rows = page.runs || [];
    const cursor = page.nextCursor || null;
    if (source === prior?.source && cursor && rows.length) {
        const last = rows[rows.length - 1].id;
        const through = prior.rows.findIndex(row => row.id === last);
        if (through >= 0 && through + 1 < prior.rows.length) {
            return { source, rows: append(rows, prior.rows.slice(through + 1)), cursor: prior.cursor };
        }
    }
    return { source, rows, cursor };
}

/**
 * A query is the identity of the list. Never render rows or cursors under
 * a different filter or scope, even for one frame. A stale page cannot
 * leave the new list stuck loading more.
 */
export function useExecutionPages(read: ReadPage, enabled: boolean) {
    const [list, setList] = useState<List | null>(null);
    const [error, setError] = useState<Error | null>(null);
    const [loadingMore, setLoadingMore] = useState(false);
    const generation = useRef<symbol | null>(null);
    const paging = useRef(false);

    const reload = useCallback(async () => {
        if (!enabled) return;
        const request = Symbol();
        generation.current = request;
        paging.current = false;
        setLoadingMore(false);
        setError(null);
        try {
            const page = await read(null) as Page;
            if (request === generation.current) setList(prev => replaceHead(read, prev, page));
        } catch (reason) {
            if (request !== generation.current) return;
            setList(null);
            setError(reason as Error);
        }
    }, [read, enabled]);

    useEffect(() => {
        if (!enabled) return;
        let active = true;
        queueMicrotask(() => { if (active) void reload(); });
        return () => {
            active = false;
            generation.current = null;
        };
    }, [enabled, reload]);

    const current = list?.source === read ? list : null;
    const cursor = current?.cursor;
    const loadMore = useCallback(async () => {
        if (!enabled || !cursor || paging.current) return;
        const request = generation.current;
        paging.current = true;
        setLoadingMore(true);
        try {
            const page = await read(cursor) as Page;
            if (request !== generation.current) return;
            setList(prev => !prev || prev.source !== read || prev.cursor !== cursor ? prev : {
                source: read, rows: append(prev.rows, page.runs || []), cursor: page.nextCursor || null,
            });
        } catch (err) {
            logger.debug('keep current page on a paging error', err);
        } finally {
            if (request === generation.current) {
                paging.current = false;
                setLoadingMore(false);
            }
        }
    }, [read, enabled, cursor]);

    const setRows = useCallback((update: (rows: RunLogRow[]) => RunLogRow[]) => {
        setList(prev => prev?.source === read ? { ...prev, rows: update(prev.rows) } : prev);
    }, [read]);

    return {
        rows: current?.rows || [], setRows, loading: !current && !error, loadingMore,
        error, hasMore: !!cursor, reload, loadMore,
    };
}
