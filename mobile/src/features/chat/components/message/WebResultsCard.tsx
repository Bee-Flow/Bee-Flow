/**
 * "Web results" (the web's components/chat/webResults): the sources and kept photos of every web search the answer
 * ran, drawn by the app from the answer's `webSearches`, never by the model. Under the steps: the first three
 * sources and a row of photos; "Show all" opens the whole list in a sheet with a text filter, the sites as chips and
 * the sort order. All of it is worked out on the phone (the web's own model, mirrored), with no request.
 *
 * Only the member's own stored pictures load (the reader drops every other address), from this server with the
 * session's headers; a photo opens full screen, a source in the browser.
 */

import { Image } from 'expo-image';
import React, { useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, View } from 'react-native';

import { authHeaders } from '@/core/api/client';
import { getServerUrl } from '@/core/api/server';
import { formatDay, useTranslation, type TranslateFn } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import {
    EMPTY_FILTER, filterSources, mergeSearches, photosOf, siteCounts, sortSources, summaryOf,
    type MergedSource, type WebResultsFilter, type WebResultsSort, type WebSearchPhoto,
} from '@/features/chat/mirror/webResultsModel';
import type { ChatMessage } from '@/features/chat/model/types';
import { ImageLightbox, imageSource, type ImageSource } from '@/shared/markdown';
import { Chip, FilterPills, Icon, SearchField, Sheet, Text } from '@/shared/ui';

const COMPACT = 3;
const STRIP = 6;

const makeStyles = (theme: Theme) => ({
    card: { marginBottom: theme.spacing.md, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.borderDefault, padding: theme.spacing[2.5], gap: theme.spacing.sm },
    header: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing[1.5] },
    strip: { gap: theme.spacing.sm },
    thumb: { width: 64, height: 64, borderRadius: theme.radii.sm, borderWidth: 1, borderColor: theme.colors.borderDefault },
    row: { paddingVertical: theme.spacing.xs, gap: 2 },
    chips: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: theme.spacing.xs },
});

function counted(t: TranslateFn, n: number, kind: 'sources' | 'photos'): string {
    return n === 1
        ? t(`chat_web_results.${kind}_one`, kind === 'sources' ? '1 source' : '1 photo')
        : t(`chat_web_results.${kind}_many`, kind === 'sources' ? '{count} sources' : '{count} photos', { count: n });
}

function SourceRow({ source }: { source: MergedSource }) {
    const styles = useThemedStyles(makeStyles);
    const when = source.date ? formatDay(`${source.date}T12:00:00Z`) : source.dateText ?? '';
    const meta = [source.site || source.host, when, source.kind === 'pdf' ? 'PDF' : ''].filter(Boolean).join(' · ');
    return (
        <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(source.url).catch(() => undefined)} style={styles.row}>
            <Text variant="body" weight="medium" numberOfLines={2}>{source.title}</Text>
            {meta ? <Text variant="caption" tone="tertiary" numberOfLines={1}>{meta}</Text> : null}
            {source.snippet ? <Text variant="caption" tone="secondary" numberOfLines={2}>{source.snippet}</Text> : null}
        </Pressable>
    );
}

function PhotoStrip({ photos, onOpen }: { photos: WebSearchPhoto[]; onOpen: (source: ImageSource) => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    if (!photos.length) return null;
    return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
            {photos.slice(0, STRIP).map((photo) => {
                const source = imageSource({ url: photo.url, mimeType: 'image/png' }, getServerUrl(), authHeaders());
                if (!source) return null;
                const label = t('chat_web_results.open_photo', 'Open photo: {title} ({site})', { title: photo.title, site: photo.host ?? '' });
                return (
                    <Pressable key={photo.url} accessibilityRole="imagebutton" accessibilityLabel={label} onPress={() => onOpen(source)}>
                        <Image source={source} style={styles.thumb} contentFit="cover" testID="web-results-photo" />
                    </Pressable>
                );
            })}
        </ScrollView>
    );
}

function AllSources({ sources, hasDates, visible, onClose }: { sources: MergedSource[]; hasDates: boolean; visible: boolean; onClose: () => void }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const [filter, setFilter] = useState<WebResultsFilter>(EMPTY_FILTER);
    const [sort, setSort] = useState<WebResultsSort>('relevance');
    const [now] = useState(() => Date.now());
    const shown = useMemo(() => sortSources(filterSources(sources, filter, now), sort), [sources, filter, sort, now]);
    const sites = siteCounts(sources);
    const toggle = (host: string) => setFilter({ ...filter, hosts: filter.hosts.includes(host) ? filter.hosts.filter((h) => h !== host) : [...filter.hosts, host] });
    return (
        <Sheet visible={visible} onClose={onClose} title={t('chat_web_results.title', 'Web results')} tall>
            <SearchField value={filter.text} onChangeText={(text) => setFilter({ ...filter, text })} placeholder={t('chat_web_results.filter_label', 'Filter sources')} />
            {sites.length > 1 ? (
                <View style={styles.chips}>
                    {sites.map(({ host, count }) => <Chip key={host} label={host} count={count} selected={filter.hosts.includes(host)} onPress={() => toggle(host)} />)}
                </View>
            ) : null}
            <FilterPills
                value={sort}
                onChange={setSort}
                accessibilityLabel={t('chat_web_results.sort_label', 'Sort')}
                options={[
                    { value: 'relevance' as const, label: t('chat_web_results.sort_relevance', 'Relevance') },
                    ...(hasDates ? [{ value: 'newest' as const, label: t('chat_web_results.sort_newest', 'Newest first') }] : []),
                    { value: 'site' as const, label: t('chat_web_results.sort_site', 'Site A–Z') },
                ]}
            />
            <Text variant="caption" tone="tertiary" accessibilityLiveRegion="polite">
                {t('chat_web_results.shown', '{shown} of {total} sources', { shown: shown.length, total: sources.length })}
            </Text>
            {shown.length
                ? shown.map((s) => <SourceRow key={s.url} source={s} />)
                : <Text variant="body" tone="tertiary">{t('chat_web_results.no_match', 'No sources match')}</Text>}
        </Sheet>
    );
}

export function WebResultsCard({ message }: { message: ChatMessage }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const [all, setAll] = useState(false);
    const [open, setOpen] = useState<ImageSource | null>(null);
    const cards = message.webSearches;
    const summary = useMemo(() => summaryOf(cards ?? []), [cards]);
    const sources = useMemo(() => mergeSearches(cards ?? []), [cards]);
    const photos = useMemo(() => photosOf(cards ?? []), [cards]);
    if (!summary.sources && !summary.photos) return null;
    const counts = [summary.sources ? counted(t, summary.sources, 'sources') : '', summary.photos ? counted(t, summary.photos, 'photos') : ''].filter(Boolean).join(' · ');
    return (
        <View style={styles.card}>
            <View style={styles.header}>
                <Icon name="Globe" size={13} color={theme.colors.textSecondary} />
                <Text variant="caption" weight="medium">{t('chat_web_results.title', 'Web results')}</Text>
                <Text variant="caption" tone="tertiary">{counts}</Text>
            </View>
            <PhotoStrip photos={photos} onOpen={setOpen} />
            {sources.slice(0, COMPACT).map((s) => <SourceRow key={s.url} source={s} />)}
            {sources.length > COMPACT ? (
                <Pressable accessibilityRole="button" onPress={() => setAll(true)}>
                    <Text variant="caption" tone="accent">{t('chat_web_results.show_all', 'Show all {count}', { count: sources.length })}</Text>
                </Pressable>
            ) : null}
            <AllSources sources={sources} hasDates={summary.hasDates} visible={all} onClose={() => setAll(false)} />
            <ImageLightbox source={open} alt={t('chat_web_results.tab_photos', 'Photos')} onClose={() => setOpen(null)} />
        </View>
    );
}
