/**
 * The whole of the web results in a sheet (the web's expanded card): the sources with a text filter, the sites and
 * searches as chips, "With photo" and "PDF", a period and the sort order, and every photo with its title and the page
 * it came from. Everything is narrowed on the phone with the mirrored model: no request. A control only shows when it
 * can change something, and "Clear filters" undoes them all at once.
 */

import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useThemedStyles } from '@/core/theme/ThemeProvider';
import {
    EMPTY_FILTER, filterSources, isFiltered, photoSite, siteCounts, sortSources,
    type MergedSource, type WebResultsFilter, type WebResultsPeriod, type WebResultsSort, type WebResultsSummary, type WebSearchPhoto,
} from '@/features/chat/mirror/webResultsModel';
import { ImageLightbox } from '@/shared/markdown';
import { Chip, FilterPills, SearchField, Sheet, Text } from '@/shared/ui';

import { makeStyles, openInBrowser, PhotoThumb, SourceRow, type OpenedPhoto } from './WebResultsParts';

export type WebResultsView = 'sources' | 'photos';

const MAX_SITE_CHIPS = 8;

function toggled(list: readonly string[], value: string): string[] {
    return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

function Chips({ sources, summary, filter, onFilter, t }: { sources: MergedSource[]; summary: WebResultsSummary; filter: WebResultsFilter; onFilter: (f: WebResultsFilter) => void; t: TranslateFn }) {
    const styles = useThemedStyles(makeStyles);
    const all = siteCounts(sources);
    const sites = all.length > 1 ? all.slice(0, MAX_SITE_CHIPS) : [];
    const queries = summary.queries.length > 1 ? summary.queries : [];
    if (!sites.length && !queries.length && !summary.hasSourcePhotos && !summary.hasPdf) return null;
    return (
        <View style={styles.chips}>
            {sites.map(({ host, count }) => (
                <Chip key={host} label={host} count={count} selected={filter.hosts.includes(host)} onPress={() => onFilter({ ...filter, hosts: toggled(filter.hosts, host) })} />
            ))}
            {queries.map((q) => (
                <Chip key={`q:${q}`} label={`“${q}”`} selected={filter.queries.includes(q)} onPress={() => onFilter({ ...filter, queries: toggled(filter.queries, q) })} />
            ))}
            {summary.hasSourcePhotos ? (
                <Chip label={t('chat_web_results.with_photo', 'With photo')} selected={filter.withPhoto} onPress={() => onFilter({ ...filter, withPhoto: !filter.withPhoto })} />
            ) : null}
            {summary.hasPdf ? (
                <Chip label={t('chat_web_results.pdf', 'PDF')} selected={filter.pdfOnly} onPress={() => onFilter({ ...filter, pdfOnly: !filter.pdfOnly })} />
            ) : null}
        </View>
    );
}

function PeriodAndSort({ hasDates, filter, onFilter, sort, onSort, t }: { hasDates: boolean; filter: WebResultsFilter; onFilter: (f: WebResultsFilter) => void; sort: WebResultsSort; onSort: (s: WebResultsSort) => void; t: TranslateFn }) {
    return (
        <>
            {hasDates ? (
                <FilterPills<WebResultsPeriod>
                    scroll
                    value={filter.period}
                    onChange={(period) => onFilter({ ...filter, period })}
                    accessibilityLabel={t('chat_web_results.period_label', 'Period')}
                    options={[
                        { value: 'all', label: t('chat_web_results.period_all', 'Any time') },
                        { value: 'week', label: t('chat_web_results.period_week', 'Past week') },
                        { value: 'month', label: t('chat_web_results.period_month', 'Past month') },
                        { value: 'year', label: t('chat_web_results.period_year', 'Past year') },
                    ]}
                />
            ) : null}
            <FilterPills<WebResultsSort>
                scroll
                value={sort}
                onChange={onSort}
                accessibilityLabel={t('chat_web_results.sort_label', 'Sort')}
                options={[
                    { value: 'relevance', label: t('chat_web_results.sort_relevance', 'Relevance') },
                    ...(hasDates ? [
                        { value: 'newest' as const, label: t('chat_web_results.sort_newest', 'Newest first') },
                        { value: 'oldest' as const, label: t('chat_web_results.sort_oldest', 'Oldest first') },
                    ] : []),
                    { value: 'site', label: t('chat_web_results.sort_site', 'Site A–Z') },
                ]}
            />
        </>
    );
}

function SourcesView({ sources, summary, t }: { sources: MergedSource[]; summary: WebResultsSummary; t: TranslateFn }) {
    const [filter, setFilter] = useState<WebResultsFilter>(EMPTY_FILTER);
    const [sort, setSort] = useState<WebResultsSort>('relevance');
    const [now] = useState(() => Date.now());
    const shown = useMemo(() => sortSources(filterSources(sources, filter, now), sort), [sources, filter, sort, now]);
    return (
        <>
            <SearchField value={filter.text} onChangeText={(text) => setFilter({ ...filter, text })} placeholder={t('chat_web_results.filter_label', 'Filter sources')} />
            <Chips sources={sources} summary={summary} filter={filter} onFilter={setFilter} t={t} />
            <PeriodAndSort hasDates={summary.hasDates} filter={filter} onFilter={setFilter} sort={sort} onSort={setSort} t={t} />
            {isFiltered(filter) ? (
                <Pressable accessibilityRole="button" onPress={() => setFilter(EMPTY_FILTER)}>
                    <Text variant="caption" tone="accent">{t('chat_web_results.clear', 'Clear filters')}</Text>
                </Pressable>
            ) : null}
            <Text variant="caption" tone="tertiary" accessibilityLiveRegion="polite">
                {t('chat_web_results.shown', '{shown} of {total} sources', { shown: shown.length, total: sources.length })}
            </Text>
            {shown.length
                ? shown.map((s) => <SourceRow key={s.url} source={s} />)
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

export function WebResultsSheet({ sources, photos, summary, view, onView, onClose }: {
    sources: MergedSource[]; photos: WebSearchPhoto[]; summary: WebResultsSummary;
    /** The tab on screen; null keeps the sheet closed. */
    view: WebResultsView | null; onView: (view: WebResultsView) => void; onClose: () => void;
}) {
    const t = useTranslation();
    const [opened, setOpened] = useState<OpenedPhoto | null>(null);
    const current: WebResultsView = !sources.length ? 'photos' : !photos.length ? 'sources' : view ?? 'sources';
    return (
        <Sheet visible={view !== null} onClose={onClose} title={t('chat_web_results.title', 'Web results')} tall>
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
            {current === 'sources'
                ? <SourcesView sources={sources} summary={summary} t={t} />
                : photos.map((p) => <PhotoRow key={p.url} photo={p} onOpen={setOpened} />)}
            <ImageLightbox source={opened?.source ?? null} alt={opened?.title} onClose={() => setOpened(null)} />
        </Sheet>
    );
}
