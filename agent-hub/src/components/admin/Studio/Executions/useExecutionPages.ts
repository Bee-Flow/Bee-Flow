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
    const [paging, setPaging] = useState<{ source: ReadPage; cursor: string; state: 'loading' | 'failed' } | null>(null);
    const generation = useRef<symbol | null>(null);
    const pendingPage = useRef<symbol | null>(null);

    const reload = useCallback(async () => {
        if (!enabled) return;
        const request = Symbol();
        generation.current = request;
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
        queueMicrotask(() => {
            if (!active) return;
            setPaging(null);
            void reload();
        });
        return () => {
            active = false;
            generation.current = null;
            pendingPage.current = null;
        };
    }, [enabled, reload]);

    const current = list?.source === read ? list : null;
    const cursor = current?.cursor;
    // A background sync of the newest runs can overlap a slower page.
    // Accept that page only while its query AND cursor are still current.
    const pageState = paging?.source === read && paging.cursor === cursor ? paging.state : null;
    const loadMore = useCallback(async () => {
        if (!enabled || !cursor || pendingPage.current) return;
        const request = Symbol();
        pendingPage.current = request;
        setPaging({ source: read, cursor, state: 'loading' });
        try {
            const page = await read(cursor) as Page;
            if (request !== pendingPage.current) return;
            setList(prev => !prev || prev.source !== read || prev.cursor !== cursor ? prev : {
                source: read, rows: append(prev.rows, page.runs || []), cursor: page.nextCursor || null,
            });
            setPaging(null);
        } catch (err) {
            if (request !== pendingPage.current) return;
            logger.debug('keep current page on a paging error', err);
            setPaging({ source: read, cursor, state: 'failed' });
        } finally {
            if (request === pendingPage.current) pendingPage.current = null;
        }
    }, [read, enabled, cursor]);

    const setRows = useCallback((update: (rows: RunLogRow[]) => RunLogRow[]) => {
        setList(prev => prev?.source === read ? { ...prev, rows: update(prev.rows) } : prev);
    }, [read]);

    return {
        rows: current?.rows || [], setRows, loading: !current && !error,
        loadingMore: pageState === 'loading', loadMoreFailed: pageState === 'failed',
        error, hasMore: !!cursor, reload, loadMore,
    };
}
