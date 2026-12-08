/**
 * The web sources of an answer on the phone (the web's components/chat/webResults/WebSourcesStrip): one row under the
 * answer's text, drawn by the app from the answer's `webSearches`, never by the model. A few small tiles (site,
 * title, the picture the search kept of the page) that open the page in the browser, and one tile that opens
 * everything in a sheet (./WebResultsSheet.tsx): all sources with their filters, and the photos. Under the answer,
 * so the answer starts at the top; once it is finished and links to sources itself, the row shows only those, marked
 * "Cited" (the sheet keeps every source). An answer that cites nothing keeps the row in search order.
 *
 * An answer with photos only shows them as thumbnails that open full screen. All of it is worked out on the phone
 * (the web's own model, mirrored), with no request. A site shows the stored copy of its icon, or a mark drawn from
 * its name, and only the member's own stored files load, from this server with the session's headers: nothing is
 * fetched from a third party.
 */

import { Image } from 'expo-image';
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useTheme, useThemedStyles } from '@/core/theme/ThemeProvider';
import { mergeSearches, photosOf, type MergedSource } from '@/features/chat/mirror/webResultsModel';
import { citedFirst, citedUrls, rowSources, siteName } from '@/features/chat/mirror/webSourceFacts';
import { answerText } from '@/features/chat/model/answer';
import type { ChatMessage } from '@/features/chat/model/types';
import { ImageLightbox } from '@/shared/markdown';
import { Icon, Text } from '@/shared/ui';

import { counted, keptPicture, makeStyles, openInBrowser, PhotoThumb, SiteMark, type OpenedPhoto } from './WebResultsParts';
import { WebResultsSheet, type WebResultsView } from './WebResultsSheet';

/** Sources in the row before the rest is behind "All sources". */
const TILES = 5;
/** Photos in the row of an answer that has photos only. */
const THUMBS = 6;

function SourceTile({ source, cited, t }: { source: MergedSource; cited: boolean; t: TranslateFn }) {
    const styles = useThemedStyles(makeStyles);
    const picture = keptPicture(source);
    const site = cited ? `${siteName(source)} · ${t('chat_web_results.cited', 'Cited')}` : siteName(source);
    return (
        <Pressable accessibilityRole="link" accessibilityLabel={`${site}, ${source.title}`} onPress={() => openInBrowser(source.url)} style={styles.tile} testID="web-source-tile">
            {picture
                ? <Image source={picture} style={styles.tileThumb} contentFit="cover" testID="web-source-tile-photo" />
                : <SiteMark host={source.host} icon={source.icon} large />}
            <View style={styles.tileText}>
                <Text variant="caption" tone="tertiary" numberOfLines={1}>{site}</Text>
                <Text variant="caption" weight="medium" numberOfLines={1}>{source.title}</Text>
            </View>
        </Pressable>
    );
}

/**
 * The tile that opens the sheet: "All sources" over the counts, or "All photos" for photos alone. It stands after
 * the row, not in it, so it stays in sight however far the row scrolls.
 */
function AllTile({ sources, photos, onOpen, t }: { sources: number; photos: number; onOpen: () => void; t: TranslateFn }) {
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const counts = [sources ? counted(t, sources, 'sources') : '', photos ? counted(t, photos, 'photos') : ''].filter(Boolean).join(' · ');
    return (
        <Pressable accessibilityRole="button" onPress={onOpen} style={[styles.tile, styles.allTile]} testID="web-sources-all">
            <View style={styles.tileIcon}><Icon name={sources ? 'Globe' : 'Images'} size={16} color={theme.colors.textSecondary} /></View>
            <View style={styles.allText}>
                <Text variant="caption" weight="medium" numberOfLines={1}>{sources ? t('chat_web_results.all_sources', 'All sources') : t('chat_web_results.all_photos', 'All photos')}</Text>
                <Text variant="caption" tone="tertiary" numberOfLines={1}>{counts}</Text>
            </View>
        </Pressable>
    );
}

/** Whether the sheet has more than the row: hidden sources, snippets worth a look, or photos. */
function hasMore(sources: number, photos: number): boolean {
    return sources > 1 || (sources === 0 ? photos > 1 : photos > 0);
}

export function WebSourcesStrip({ message }: { message: ChatMessage }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const [sheet, setSheet] = useState<WebResultsView | null>(null);
    const [opened, setOpened] = useState<OpenedPhoto | null>(null);
    const cards = message.webSearches;
    // What the answer cites is settled once it is written: until then the row keeps the search order.
    const answer = message.streaming ? '' : answerText(message);
    const merged = useMemo(() => mergeSearches(cards ?? []), [cards]);
    const photos = useMemo(() => photosOf(cards ?? []), [cards]);
    const cited = useMemo(() => citedUrls(merged, answer), [merged, answer]);
    const sources = useMemo(() => citedFirst(merged, cited), [merged, cited]);
    const row = useMemo(() => rowSources(sources, cited, TILES), [sources, cited]);
    if (!sources.length && !photos.length) return null;
    return (
        <View testID="web-sources-strip">
            <View style={styles.strip}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.stripRow} contentContainerStyle={styles.stripTiles}
                    accessibilityLabel={sources.length ? t('chat_web_results.tab_sources', 'Sources') : t('chat_web_results.tab_photos', 'Photos')}>
                    {row.map((s) => <SourceTile key={s.url} source={s} cited={cited.includes(s.url)} t={t} />)}
                    {sources.length ? null : photos.slice(0, THUMBS).map((photo) => <PhotoThumb key={photo.url} photo={photo} onOpen={setOpened} testID="web-results-photo" />)}
                </ScrollView>
                {hasMore(sources.length, photos.length) ? (
                    <AllTile sources={sources.length} photos={photos.length} onOpen={() => setSheet(sources.length ? 'sources' : 'photos')} t={t} />
                ) : null}
            </View>
            <WebResultsSheet sources={sources} cited={cited} photos={photos} cards={cards ?? []} view={sheet} onView={setSheet} onClose={() => setSheet(null)} />
            <ImageLightbox source={opened?.source ?? null} alt={opened?.title} onClose={() => setOpened(null)} />
        </View>
    );
}
