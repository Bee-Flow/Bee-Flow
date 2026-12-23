import { createContext, createElement, Suspense, useContext, useEffect } from 'react';
import { preloadableLazy } from '@/utils/lazyWithReload';
import type { useSearch } from './useSearch';
import type { TranslateFn } from '../../hooks/useTranslation';
import type { SearchModel } from './SearchViews';

// Keep Vue and its icons off the startup path, including in the Nextcloud build.
export const SearchHostContext = createContext(preloadableLazy<SearchModel>(() => import('./SearchHost')));

export function usePreloadSearchContent(isOpen: boolean) {
    const host = useContext(SearchHostContext);
    useEffect(() => { if (isOpen) void host.preload(); }, [host, isOpen]);
}

export function SearchContent(props: SearchModel) {
    const SearchHost = useContext(SearchHostContext);
    return (
        <Suspense fallback={<div role="status">{props.t('search.loading', 'Searching…')}</div>}>
            {createElement(SearchHost, props)}
        </Suspense>
    );
}

export function ChatWindowNote({ t, search }: { t: TranslateFn; search: ReturnType<typeof useSearch> }) {
    const { failed, chatScope, olderLoading, olderFailed, loadOlder } = search;
    if (failed || !chatScope?.encrypted || !chatScope.truncated) return null;
    return <SearchContent mode="older" t={t} scope={chatScope} loading={olderLoading} failed={olderFailed} onOlder={loadOlder} />;
}
