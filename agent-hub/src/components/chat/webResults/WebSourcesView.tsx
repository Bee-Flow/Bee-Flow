/**
 * The full view of an answer's web sources, as it opens on the right of the chat (./WebSourcesPanel.tsx; in a
 * drawer where the chat has no place beside it): every source of every search of the answer, and the photos the
 * searches kept on a tab of their own.
 *
 * The sources the answer links to itself are marked "Cited" and lead the list. Above the list: the search engine's
 * short answer when there was one, the searches as a short list (when the answer ran more than one), and the
 * controls that can change this list (./WebResultsFilters.tsx). Filtering and sorting work on what is on screen: no
 * request, no model. A source opens in a new tab without a referrer; only the member's own stored pictures load.
 */
import { useId, useMemo, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import type { WebSourcesTarget } from '../sideFile/sideFileEvents';
import { PhotoGrid } from './WebResultsPhotos';
import { SearchList, WebResultsFilters } from './WebResultsFilters';
import { QuickAnswer, WebSourceList } from './WebSourceList';
import { controlsOf, EMPTY_FILTER, filterSources, isFiltered, mergeSearches, photosOf, sortSources, summaryOf, type MergedSource, type WebResultsFilter, type WebResultsSort, type WebSearchAnswer, type WebSearchCard } from './webResultsModel';
import { citedFirst, citedUrls } from './webSourceFacts';

export type WebSourcesTab = 'sources' | 'photos';

export function countedSources(t: TranslateFn, n: number): string {
    return n === 1 ? t('chat_web_results.sources_one', '1 source') : t('chat_web_results.sources_many', '{count} sources', { count: n });
}

export function countedPhotos(t: TranslateFn, n: number): string {
    return n === 1 ? t('chat_web_results.photos_one', '1 photo') : t('chat_web_results.photos_many', '{count} photos', { count: n });
}

interface PaneProps { sources: MergedSource[]; cited: readonly string[]; answer: WebSearchAnswer | null; newTabHint: string }

/** What the list shows now: narrowed, ordered, and in search order with what the answer cites first. */
function useShownSources(sources: MergedSource[], cited: readonly string[]) {
    // "Past week" counts from when the view was opened.
    const [now] = useState(() => Date.now());
    const [filter, setFilter] = useState<WebResultsFilter>(EMPTY_FILTER);
    const [sort, setSort] = useState<WebResultsSort>('relevance');
    const controls = useMemo(() => controlsOf(sources, now), [sources, now]);
    const shown = useMemo(() => {
        const list = sortSources(filterSources(sources, filter, now), sort);
        return sort === 'relevance' ? citedFirst(list, cited) : list;
    }, [sources, filter, sort, now, cited]);
    return { filter, setFilter, sort, setSort, controls, shown };
}

function SourcesPane({ sources, cited, answer, newTabHint }: PaneProps) {
    const { t } = useTranslation();
    const fieldId = useId();
    const statusRef = useRef<HTMLParagraphElement>(null);
    const { filter, setFilter, sort, setSort, controls, shown } = useShownSources(sources, cited);
    const filtered = isFiltered(filter);
    // "Clear filters" goes away once pressed: the keyboard lands on the text filter, else on the count it changed.
    const clear = () => {
        setFilter(EMPTY_FILTER);
        (document.getElementById(fieldId) ?? statusRef.current)?.focus();
    };
    return (
        <div className="flex flex-col gap-4">
            <QuickAnswer answer={answer} newTabHint={newTabHint} />
            <SearchList queries={controls.queries} total={sources.length} filter={filter} onFilter={setFilter} />
            <WebResultsFilters filter={filter} onFilter={setFilter} sort={sort} onSort={setSort} controls={controls} fieldId={fieldId} />
            <div>
                <div className="flex min-h-6 flex-wrap items-center gap-x-3">
                    <p ref={statusRef} tabIndex={-1} role="status" className={cx('m-0 text-[var(--ui-text-subtle)] outline-none', TEXT_XS)}>
                        {filtered
                            ? t('chat_web_results.shown', '{shown} of {total} sources', { shown: shown.length, total: sources.length })
                            : countedSources(t, sources.length)}
                    </p>
                    {filtered && (
                        <button type="button" onClick={clear} className={cx('rounded-[var(--ui-radius-sm)] text-[var(--ui-text-muted)] underline hover:text-[var(--ui-text)]', TEXT_XS, FOCUS_RING)}>
                            {t('chat_web_results.clear', 'Clear filters')}
                        </button>
                    )}
                </div>
                {shown.length > 0
                    ? <WebSourceList sources={shown} cited={cited} newTabHint={newTabHint} />
                    : <p className={cx('m-0 py-6 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>{t('chat_web_results.no_match', 'No sources match')}</p>}
            </div>
        </div>
    );
}

interface ViewProps {
    cards: readonly WebSearchCard[];
    /** The answer's text, for which sources it cites ('' while it is written). */
    answer: string;
    /** The tab on screen first, when the answer has both sources and photos. */
    initial?: WebSourcesTab;
    /** The panel's own target: a photo opened from here carries the way back to it. */
    from?: WebSourcesTarget;
}

export function WebSourcesView({ cards, answer, initial = 'sources', from }: ViewProps) {
    const { t } = useTranslation();
    const prefix = useId();
    const newTabHint = useId();
    const [view, setView] = useState<WebSourcesTab>(initial);
    const sources = useMemo(() => mergeSearches(cards), [cards]);
    const photos = useMemo(() => photosOf(cards), [cards]);
    const quick = useMemo(() => summaryOf(cards).answer, [cards]);
    const cited = useMemo(() => citedUrls(sources, answer), [sources, answer]);
    const both = sources.length > 0 && photos.length > 0;
    const current: WebSourcesTab = !sources.length ? 'photos' : !photos.length ? 'sources' : view;
    const pane = current === 'photos'
        ? <PhotoGrid photos={photos} from={from} />
        : <SourcesPane sources={sources} cited={cited} answer={quick} newTabHint={newTabHint} />;
    return (
        <div className="@container flex flex-col gap-3" data-testid="web-sources-view">
            <span id={newTabHint} hidden>{t('chat_web_results.opens_new_tab', '(opens in a new tab)')}</span>
            {both && (
                <Tabs label={t('chat_web_results.tabs_label', 'Web results')} idPrefix={prefix} value={current} onChange={setView} items={[
                    { id: 'sources', label: t('chat_web_results.tab_sources', 'Sources'), count: sources.length },
                    { id: 'photos', label: t('chat_web_results.tab_photos', 'Photos'), count: photos.length },
                ]} />
            )}
            {both
                ? <div role="tabpanel" id={tabPanelId(prefix, current)} aria-labelledby={tabId(prefix, current)}>{pane}</div>
                : pane}
        </div>
    );
}
