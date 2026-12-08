/**
 * Everything of an answer's web sources in a sheet (the web's panel beside the chat): the sources, with what the
 * answer cites marked and first, and every photo with its title and the page it came from. Above the list: the
 * searches of the answer as one row of their own (one of them, or all), and the controls that can change this list:
 * a text filter, the sites, "With photo" and "PDF", a period, the order. A control that would change nothing is not
 * drawn (the mirrored model's controlsOf). Everything is narrowed on the phone: no request. "Clear filters" undoes
 * them all at once.
 */

import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useThemedStyles } from '@/core/theme/ThemeProvider';
import { controlsOf, EMPTY_FILTER, filterSources, isFiltered, photoSite, sortSources, summaryOf, type MergedSource, type WebResultsControls, type WebResultsFilter, type WebResultsPeriod, type WebResultsSort, type WebSearchCard, type WebSearchPhoto } from '@/features/chat/mirror/webResultsModel';
import { citedFirst } from '@/features/chat/mirror/webSourceFacts';
import { ImageLightbox } from '@/shared/markdown';
import { Chip, FilterPills, SearchField, Sheet, Text } from '@/shared/ui';

import { counted, makeStyles, openInBrowser, PhotoThumb, SourceRow, type OpenedPhoto } from './WebResultsParts';

export type WebResultsView = 'sources' | 'photos';

interface FilterState { filter: WebResultsFilter; onFilter: (f: WebResultsFilter) => void; controls: WebResultsControls; t: TranslateFn }

/** The searches of the answer: one of them, or all. */
function Searches({ filter, onFilter, controls, total, t }: FilterState & { total: number }) {
    const styles = useThemedStyles(makeStyles);
    if (!controls.queries.length) return null;
    return (
        <View style={styles.group}>
            <Text variant="caption" tone="tertiary" weight="medium">{t('chat_web_results.queries_label', 'Searches')}</Text>
            <FilterPills<string>
                scroll
                value={filter.queries[0] ?? ''}
                onChange={(query) => onFilter({ ...filter, queries: query ? [query] : [] })}
                accessibilityLabel={t('chat_web_results.queries_label', 'Searches')}
                options={[
                    { value: '', label: t('chat_web_results.all_searches', 'All searches'), count: total },
                    ...controls.queries.map((q) => ({ value: q.query, label: `“${q.query}”`, count: q.count })),
                ]}
            />
        </View>
    );
}

/** The sites as one row (only when some site has more than one source), then "With photo" and "PDF". */
function SitesAndKinds({ filter, onFilter, controls, t }: FilterState) {
    const styles = useThemedStyles(makeStyles);
    return (
        <>
            {controls.sites.length ? (
                <FilterPills<string>
                    scroll
                    value={filter.hosts[0] ?? ''}
                    onChange={(host) => onFilter({ ...filter, hosts: host ? [host] : [] })}
                    accessibilityLabel={t('chat_web_results.sites_label', 'Sites')}
                    options={[{ value: '', label: t('chat_web_results.all_sites', 'All sites') }, ...controls.sites.map((s) => ({ value: s.host, label: s.host, count: s.count }))]}
                />
            ) : null}
            {controls.withPhoto || controls.pdf ? (
                <View style={styles.chips}>
                    {controls.withPhoto ? (
                        <Chip label={t('chat_web_results.with_photo', 'With photo')} selected={filter.withPhoto} onPress={() => onFilter({ ...filter, withPhoto: !filter.withPhoto })} />
                    ) : null}
                    {controls.pdf ? (
                        <Chip label={t('chat_web_results.pdf', 'PDF')} selected={filter.pdfOnly} onPress={() => onFilter({ ...filter, pdfOnly: !filter.pdfOnly })} />
                    ) : null}
                </View>
            ) : null}
        </>
    );
}

function periodLabel(t: TranslateFn, period: WebResultsPeriod): string {
    if (period === 'week') return t('chat_web_results.period_week', 'Past week');
    if (period === 'month') return t('chat_web_results.period_month', 'Past month');
    if (period === 'year') return t('chat_web_results.period_year', 'Past year');
    return t('chat_web_results.period_all', 'Any time');
}

function sortLabel(t: TranslateFn, sort: WebResultsSort): string {
    if (sort === 'newest') return t('chat_web_results.sort_newest', 'Newest first');
    if (sort === 'oldest') return t('chat_web_results.sort_oldest', 'Oldest first');
    if (sort === 'site') return t('chat_web_results.sort_site', 'Site A–Z');
    return t('chat_web_results.sort_relevance', 'Relevance');
}

function PeriodAndSort({ filter, onFilter, controls, sort, onSort, t }: FilterState & { sort: WebResultsSort; onSort: (s: WebResultsSort) => void }) {
    return (
        <>
            {controls.periods.length ? (
                <FilterPills<WebResultsPeriod>
                    scroll
                    value={filter.period}
                    onChange={(period) => onFilter({ ...filter, period })}
                    accessibilityLabel={t('chat_web_results.period_label', 'Period')}
                    options={controls.periods.map((period) => ({ value: period, label: periodLabel(t, period) }))}
                />
            ) : null}
            {controls.sorts.length ? (
                <FilterPills<WebResultsSort>
                    scroll
                    value={sort}
                    onChange={onSort}
                    accessibilityLabel={t('chat_web_results.sort_label', 'Sort')}
                    options={controls.sorts.map((order) => ({ value: order, label: sortLabel(t, order) }))}
                />
            ) : null}
        </>
    );
}

function SourcesView({ sources, cited, t }: { sources: MergedSource[]; cited: readonly string[]; t: TranslateFn }) {
    const styles = useThemedStyles(makeStyles);
    const [filter, setFilter] = useState<WebResultsFilter>(EMPTY_FILTER);
    const [sort, setSort] = useState<WebResultsSort>('relevance');
    const [now] = useState(() => Date.now());
    const controls = useMemo(() => controlsOf(sources, now), [sources, now]);
    const shown = useMemo(() => {
        const list = sortSources(filterSources(sources, filter, now), sort);
        return sort === 'relevance' ? citedFirst(list, cited) : list;
    }, [sources, filter, sort, now, cited]);
    const filtered = isFiltered(filter);
    const state = { filter, onFilter: setFilter, controls, t };
    return (
        <>
            <Searches {...state} total={sources.length} />
            {controls.text ? (
                <SearchField value={filter.text} onChangeText={(text) => setFilter({ ...filter, text })} placeholder={t('chat_web_results.filter_label', 'Filter sources')} />
            ) : null}
            <SitesAndKinds {...state} />
            <PeriodAndSort {...state} sort={sort} onSort={setSort} />
            <View style={styles.status}>
                <Text variant="caption" tone="tertiary" accessibilityLiveRegion="polite">
                    {filtered
                        ? t('chat_web_results.shown', '{shown} of {total} sources', { shown: shown.length, total: sources.length })
                        : counted(t, sources.length, 'sources')}
                </Text>
                {filtered ? (
                    <Pressable accessibilityRole="button" onPress={() => setFilter(EMPTY_FILTER)} hitSlop={8}>
                        <Text variant="caption" tone="accent">{t('chat_web_results.clear', 'Clear filters')}</Text>
                    </Pressable>
                ) : null}
            </View>
            {shown.length
                ? shown.map((s) => <SourceRow key={s.url} source={s} cited={cited.includes(s.url)} />)
                : <Text variant="body" tone="tertiary">{t('chat_web_results.no_match', 'No sources match')}</Text>}
        </>
    );
}

function PhotoRow({ photo, onOpen }: { photo: WebSearchPhoto; onOpen: (photo: OpenedPhoto) => void }) {
    const styles = useThemedStyles(makeStyles);
    const site = photoSite(photo);
    return (
        <View style={styles.photoRow}>
            <PhotoThumb photo={photo} onOpen={onOpen} large testID="web-results-sheet-photo" />
            <View style={styles.photoText}>
                <Text variant="body" numberOfLines={2}>{photo.title}</Text>
                {photo.pageUrl ? (
                    <Pressable accessibilityRole="link" onPress={() => openInBrowser(photo.pageUrl)}>
                        <Text variant="caption" tone="tertiary" numberOfLines={1}>{site || photo.pageUrl}</Text>
                    </Pressable>
                ) : site ? <Text variant="caption" tone="tertiary" numberOfLines={1}>{site}</Text> : null}
            </View>
        </View>
    );
}

/** The search engine's own short answer, when a search had one. */
function QuickAnswer({ cards, t }: { cards: readonly WebSearchCard[]; t: TranslateFn }) {
    const styles = useThemedStyles(makeStyles);
    const answer = useMemo(() => summaryOf(cards).answer, [cards]);
    if (!answer) return null;
    return (
        <View style={styles.group}>
            <Text variant="caption" weight="medium">{answer.title || t('chat_web_results.quick_answer', 'Quick answer')}</Text>
            <Text variant="caption" tone="secondary">{answer.text}</Text>
        </View>
    );
}

export function WebResultsSheet({ sources, cited, photos, cards, view, onView, onClose }: {
    sources: MergedSource[]; cited: readonly string[]; photos: WebSearchPhoto[]; cards: readonly WebSearchCard[];
    /** The tab on screen; null keeps the sheet closed. */
    view: WebResultsView | null; onView: (view: WebResultsView) => void; onClose: () => void;
}) {
    const t = useTranslation();
    const [opened, setOpened] = useState<OpenedPhoto | null>(null);
    const current: WebResultsView = !sources.length ? 'photos' : !photos.length ? 'sources' : view ?? 'sources';
    const title = sources.length ? t('chat_web_results.tab_sources', 'Sources') : t('chat_web_results.tab_photos', 'Photos');
    return (
        <Sheet visible={view !== null} onClose={onClose} title={title} tall>
            {sources.length && photos.length ? (
                <FilterPills<WebResultsView>
                    value={current}
                    onChange={onView}
                    accessibilityLabel={t('chat_web_results.tabs_label', 'Web results')}
                    options={[
                        { value: 'sources', label: t('chat_web_results.tab_sources', 'Sources'), count: sources.length },
                        { value: 'photos', label: t('chat_web_results.tab_photos', 'Photos'), count: photos.length },
                    ]}
                />
            ) : null}
            {current === 'sources' ? (
                <>
                    <QuickAnswer cards={cards} t={t} />
                    <SourcesView sources={sources} cited={cited} t={t} />
                </>
            ) : photos.map((p) => <PhotoRow key={p.url} photo={p} onOpen={setOpened} />)}
            <ImageLightbox source={opened?.source ?? null} alt={opened?.title} onClose={() => setOpened(null)} />
        </Sheet>
    );
}
