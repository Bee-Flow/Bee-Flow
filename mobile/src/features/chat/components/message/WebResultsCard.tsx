/**
 * "Web results" (the web's components/chat/webResults): the sources and kept photos of every web search the answer
 * ran, drawn by the app from the answer's `webSearches`, never by the model. Short under the steps: a header that
 * folds the card (the choice is kept on this phone, ../../model/webResultsPrefs.ts), one small row of photos and the
 * first three sources as one line each. "Show all" opens the sheet (./WebResultsSheet.tsx) on what it hides: the
 * sources with every filter, or the photos with their titles and pages. All of it is worked out on the phone (the
 * web's own model, mirrored), with no request.
 *
 * Only the member's own stored pictures load (the reader drops every other address), from this server with the
 * session's headers; a photo opens full screen, a source in the browser.
 */

import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useTheme, useThemedStyles } from '@/core/theme/ThemeProvider';
import { mergeSearches, photosOf, summaryOf, type WebResultsSummary, type WebSearchPhoto } from '@/features/chat/mirror/webResultsModel';
import type { ChatMessage } from '@/features/chat/model/types';
import { useWebResultsCollapsed } from '@/features/chat/model/webResultsPrefs';
import { ImageLightbox } from '@/shared/markdown';
import { Icon, Text } from '@/shared/ui';

import { counted, makeStyles, PhotoThumb, SourceRow, type OpenedPhoto } from './WebResultsParts';
import { WebResultsSheet, type WebResultsView } from './WebResultsSheet';

const COMPACT = 3;
const STRIP = 6;

function Header({ summary, collapsed, onToggle, t }: { summary: WebResultsSummary; collapsed: boolean; onToggle: () => void; t: TranslateFn }) {
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const counts = [summary.sources ? counted(t, summary.sources, 'sources') : '', summary.photos ? counted(t, summary.photos, 'photos') : ''].filter(Boolean).join(' · ');
    return (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: !collapsed }} onPress={onToggle} style={styles.header}>
            <Icon name={collapsed ? 'ChevronRight' : 'ChevronDown'} size={13} color={theme.colors.textTertiary} />
            <Icon name="Globe" size={13} color={theme.colors.textSecondary} />
            <Text variant="caption" weight="medium">{t('chat_web_results.title', 'Web results')}</Text>
            <Text variant="caption" tone="tertiary" numberOfLines={1}>{counts}</Text>
            {collapsed && summary.hosts.length ? <Text variant="caption" tone="tertiary" numberOfLines={1}>{summary.hosts.join(', ')}</Text> : null}
        </Pressable>
    );
}

function PhotoStrip({ photos, onOpen }: { photos: WebSearchPhoto[]; onOpen: (photo: OpenedPhoto) => void }) {
    const styles = useThemedStyles(makeStyles);
    if (!photos.length) return null;
    return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
            {photos.slice(0, STRIP).map((photo) => <PhotoThumb key={photo.url} photo={photo} onOpen={onOpen} testID="web-results-photo" />)}
        </ScrollView>
    );
}

/** What "Show all" reveals: the sources when some are hidden, else the photos past the strip. */
function showAllLabel(t: TranslateFn, sources: number, photos: number): string {
    return sources > COMPACT
        ? t('chat_web_results.show_all', 'Show all {count}', { count: sources })
        : t('chat_web_results.show_all_photos', 'Show all {count} photos', { count: photos });
}

export function WebResultsCard({ message }: { message: ChatMessage }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const [collapsed, setCollapsed] = useWebResultsCollapsed();
    const [sheet, setSheet] = useState<WebResultsView | null>(null);
    const [opened, setOpened] = useState<OpenedPhoto | null>(null);
    const cards = message.webSearches;
    const summary = useMemo(() => summaryOf(cards ?? []), [cards]);
    const sources = useMemo(() => mergeSearches(cards ?? []), [cards]);
    const photos = useMemo(() => photosOf(cards ?? []), [cards]);
    if (!summary.sources && !summary.photos) return null;
    const hiddenSources = sources.length > COMPACT;
    return (
        <View style={styles.card}>
            <Header summary={summary} collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)} t={t} />
            {collapsed ? null : (
                <>
                    <PhotoStrip photos={photos} onOpen={setOpened} />
                    {sources.slice(0, COMPACT).map((s) => <SourceRow key={s.url} source={s} compact />)}
                    {hiddenSources || photos.length > STRIP ? (
                        <Pressable accessibilityRole="button" onPress={() => setSheet(hiddenSources ? 'sources' : 'photos')}>
                            <Text variant="caption" tone="accent">{showAllLabel(t, sources.length, photos.length)}</Text>
                        </Pressable>
                    ) : null}
                </>
            )}
            <WebResultsSheet sources={sources} photos={photos} summary={summary} view={sheet} onView={setSheet} onClose={() => setSheet(null)} />
            <ImageLightbox source={opened?.source ?? null} alt={opened?.title} onClose={() => setOpened(null)} />
        </View>
    );
}
