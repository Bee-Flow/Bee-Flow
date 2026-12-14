import { useMemo, useSyncExternalStore } from 'react';
import type { QueryAnswer } from './index';

type Params = Record<string, string | number | boolean | null>;
type Read = (name: string, params: Params) => Promise<QueryAnswer>;

interface Page extends QueryAnswer {
    loading: boolean;
    loadingMore: boolean;
    error: { code: string } | null;
}

function firstPage(loading: boolean): Page {
    return { rows: [], loading, loadingMore: false, error: null };
}

function errorCode(e: unknown): string {
    return e && typeof e === 'object' && 'code' in e && typeof e.code === 'string' ? e.code : 'failed';
}

/**
 * A single mounted query owns its pages. No cache across instances, screens, or visits.
 * An obsolete reply (changed search, unmount or a later refresh) cannot repopulate the list.
 */
function pages(read: Read, name: string | null, params: Params, cursorParam: string) {
    let current = firstPage(!!name);
    let version = 0;
    const observers = new Set<() => void>();
    const publish = (next: Page) => {
        current = next;
        for (const listener of observers) listener();
    };
    const load = async (more: boolean) => {
        if (!name || !observers.size) return;
        const cursor = more ? current.cursor : undefined;
        if (more && (!cursor || current.loadingMore || current.loading)) return;
        const request = ++version;
        publish(cursor ? { ...current, loadingMore: true, error: null } : firstPage(true));
        try {
            const answer = await read(name, cursor ? { ...params, [cursorParam]: cursor } : params);
            if (request !== version) return;
            const rows = cursor ? [...current.rows, ...answer.rows] : answer.rows;
            publish({ ...answer, rows, loading: false, loadingMore: false, error: null });
        } catch (e) {
            if (request !== version) return;
            publish({ ...current, loading: false, loadingMore: false, error: { code: errorCode(e) } });
        }
    };
    const subscribe = (listener: () => void) => {
        observers.add(listener);
        if (observers.size === 1) void load(false);
        return () => {
            observers.delete(listener);
            if (!observers.size) version++;
        };
    };
    return { subscribe, snapshot: () => current, refresh: () => load(false), loadMore: () => load(true) };
}

/** A fresh params object in each render is normal. Flat, typed parameters give it a stable identity. */
export function useBoundQuery(read: Read, name: string | null, params: Params = {}, cursorParam = 'cursor') {
    const key = JSON.stringify(params, Object.keys(params).sort());
    const store = useMemo(() => pages(read, name, JSON.parse(key) as Params, cursorParam), [read, name, key, cursorParam]);
    const page = useSyncExternalStore(store.subscribe, store.snapshot);
    return { ...page, hasMore: !!page.cursor, refresh: store.refresh, loadMore: store.loadMore };
}
