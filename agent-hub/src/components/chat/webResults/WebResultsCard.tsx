/**
 * "Web results": the sources and photos of every web search the answer ran, drawn by the chat itself (not by the
 * model) from the answer's `webSearches` (SSE `web_results`, stored with the answer; ./webResultsModel.ts).
 *
 * Calm and compact by default: a header with the counts that folds the card (the choice is kept per person), the
 * first three sources and one row of photos. "Show all" opens the full list with a text filter, the sites and
 * searches as chips, a period, a sort order, and the photos on their own tab. All of that works on what is on
 * screen: no request, no model. Only the member's own stored pictures load; a source opens in a new tab without a
 * referrer.
 */
import { useId, useMemo, useState } from 'react';
import { ChevronRight, Globe } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { useStoredSwitch } from '@/hooks/useStoredSwitch';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { PhotoGrid, PhotoStrip, STRIP_SIZE } from './WebResultsPhotos';
import { WebResultsFilters } from './WebResultsFilters';
import { QuickAnswer, WebSourceList } from './WebSourceList';
import {
    EMPTY_FILTER, filterSources, mergeSearches, photosOf, readWebSearches, siteCounts, sortSources, summaryOf,
    type MergedSource, type WebResultsFilter, type WebResultsSort, type WebResultsSummary, type WebSearchPhoto,
} from './webResultsModel';

const COMPACT = 3;
const COLLAPSED_KEY = 'chat.webResults.collapsed';

type View = 'sources' | 'photos';

function counted(t: TranslateFn, n: number, kind: 'sources' | 'photos'): string {
    return n === 1
        ? t(`chat_web_results.${kind}_one`, kind === 'sources' ? '1 source' : '1 photo')
        : t(`chat_web_results.${kind}_many`, kind === 'sources' ? '{count} sources' : '{count} photos', { count: n });
}

function Header({ summary, open, onToggle, bodyId, t }: { summary: WebResultsSummary; open: boolean; onToggle: () => void; bodyId: string; t: TranslateFn }) {
    const counts = [summary.sources ? counted(t, summary.sources, 'sources') : '', summary.photos ? counted(t, summary.photos, 'photos') : ''].filter(Boolean);
    return (
        <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}
            className={cx('flex w-full min-w-0 items-center gap-2 rounded-[var(--ui-radius-md)] py-1 text-left text-[var(--ui-text)]', TEXT_SM, FOCUS_RING)}>
            <ChevronRight aria-hidden="true" className={cx('size-4 shrink-0 text-[var(--ui-text-subtle)] transition-transform', open && 'rotate-90')} />
            <Globe aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-text-muted)]" />
            <span className="font-medium">{t('chat_web_results.title', 'Web results')}</span>
            <span className="truncate text-[var(--ui-text-muted)]">{counts.join(' · ')}</span>
            {!open && summary.hosts.length > 0 && <span className={cx('truncate text-[var(--ui-text-subtle)]', TEXT_XS)}>{summary.hosts.join(', ')}</span>}
        </button>
    );
}

function TextButton({ onClick, children }: { onClick: () => void; children: string }) {
    return (
        <button type="button" onClick={onClick} className={cx('mt-1 text-[var(--ui-text-muted)] underline hover:text-[var(--ui-text)]', TEXT_SM, FOCUS_RING)}>
            {children}
        </button>
    );
}

interface ListState { filter: WebResultsFilter; setFilter: (f: WebResultsFilter) => void; sort: WebResultsSort; setSort: (s: WebResultsSort) => void }

/** The full, filterable list of sources. */
function FullSources({ sources, summary, list, newTabHint, t }: { sources: MergedSource[]; summary: WebResultsSummary; list: ListState; newTabHint: string; t: TranslateFn }) {
    // "Past week" counts from when the list was opened.
    const [now] = useState(() => Date.now());
    const shown = useMemo(() => sortSources(filterSources(sources, list.filter, now), list.sort), [sources, list.filter, list.sort, now]);
    const options = useMemo(() => ({ sites: siteCounts(sources), queries: summary.queries, hasDates: summary.hasDates, hasPdf: summary.hasPdf, hasSourcePhotos: summary.hasSourcePhotos }), [sources, summary]);
    return (
        <>
            {sources.length > COMPACT && (
                <WebResultsFilters filter={list.filter} onFilter={list.setFilter} sort={list.sort} onSort={list.setSort} options={options} onClear={() => list.setFilter(EMPTY_FILTER)} />
            )}
            <p role="status" className={cx('m-0 text-[var(--ui-text-subtle)]', TEXT_XS)}>
                {t('chat_web_results.shown', '{shown} of {total} sources', { shown: shown.length, total: sources.length })}
            </p>
            {shown.length > 0
                ? <WebSourceList sources={shown} newTabHint={newTabHint} />
                : <p className={cx('m-0 py-3 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('chat_web_results.no_match', 'No sources match')}</p>}
        </>
    );
}

function Expanded({ sources, photos, summary, newTabHint, t }: { sources: MergedSource[]; photos: WebSearchPhoto[]; summary: WebResultsSummary; newTabHint: string; t: TranslateFn }) {
    const prefix = useId();
    const [view, setView] = useState<View>('sources');
    const [filter, setFilter] = useState<WebResultsFilter>(EMPTY_FILTER);
    const [sort, setSort] = useState<WebResultsSort>('relevance');
    const list = { filter, setFilter, sort, setSort };
    const current: View = photos.length ? view : 'sources';
    const panel = current === 'photos' ? <PhotoGrid photos={photos} /> : <FullSources sources={sources} summary={summary} list={list} newTabHint={newTabHint} t={t} />;
    if (!photos.length) return panel;
    const items = [
        { id: 'sources' as const, label: t('chat_web_results.tab_sources', 'Sources'), count: sources.length },
        { id: 'photos' as const, label: t('chat_web_results.tab_photos', 'Photos'), count: photos.length },
    ];
    return (
        <>
            <Tabs items={items} value={current} onChange={setView} label={t('chat_web_results.tabs_label', 'Web results')} idPrefix={prefix} className="mb-2" />
            <div role="tabpanel" id={tabPanelId(prefix, current)} aria-labelledby={tabId(prefix, current)}>{panel}</div>
        </>
    );
}

function Compact({ sources, photos, onShowAll, newTabHint, t }: { sources: MergedSource[]; photos: WebSearchPhoto[]; onShowAll: () => void; newTabHint: string; t: TranslateFn }) {
    const more = sources.length > COMPACT || photos.length > STRIP_SIZE;
    return (
        <>
            <PhotoStrip photos={photos} />
            <WebSourceList sources={sources.slice(0, COMPACT)} newTabHint={newTabHint} />
            {more && <TextButton onClick={onShowAll}>{t('chat_web_results.show_all', 'Show all {count}', { count: sources.length || photos.length })}</TextButton>}
        </>
    );
}

function Body({ cards, summary, newTabHint, t }: { cards: ReturnType<typeof readWebSearches>; summary: WebResultsSummary; newTabHint: string; t: TranslateFn }) {
    const [all, setAll] = useState(false);
    const sources = useMemo(() => mergeSearches(cards), [cards]);
    const photos = useMemo(() => photosOf(cards), [cards]);
    if (!sources.length) return <PhotoGrid photos={photos} />;
    return (
        <>
            <QuickAnswer answer={summary.answer} newTabHint={newTabHint} />
            {all ? (
                <>
                    <Expanded sources={sources} photos={photos} summary={summary} newTabHint={newTabHint} t={t} />
                    <TextButton onClick={() => setAll(false)}>{t('chat_web_results.show_fewer', 'Show fewer')}</TextButton>
                </>
            ) : <Compact sources={sources} photos={photos} onShowAll={() => setAll(true)} newTabHint={newTabHint} t={t} />}
        </>
    );
}

/** `allowed`: false where sources may not be shown (a public embed); the card is then not drawn at all. */
export default function WebResultsCard({ searches, allowed = true }: { searches: unknown; allowed?: boolean }) {
    const { t } = useTranslation();
    const bodyId = useId();
    const newTabHint = useId();
    const [collapsed, setCollapsed] = useStoredSwitch(COLLAPSED_KEY, false);
    const cards = useMemo(() => readWebSearches(searches), [searches]);
    const summary = useMemo(() => summaryOf(cards), [cards]);
    if (!allowed || (!summary.sources && !summary.photos)) return null;
    return (
        <section aria-label={t('chat_web_results.title', 'Web results')} data-testid="web-results-card"
            className="my-2 w-full rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] px-3 py-2">
            <Header summary={summary} open={!collapsed} onToggle={() => setCollapsed(!collapsed)} bodyId={bodyId} t={t} />
            <span id={newTabHint} hidden>{t('chat_web_results.opens_new_tab', '(opens in a new tab)')}</span>
            <div id={bodyId} hidden={collapsed} className="pt-1">
                {!collapsed && <Body cards={cards} summary={summary} newTabHint={newTabHint} t={t} />}
            </div>
        </section>
    );
}
