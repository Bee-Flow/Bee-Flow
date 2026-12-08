/**
 * The pieces the phone's sources row and its sheet share: a site's mark (the copy of its icon the search kept on
 * this server, else two letters of its own name: the phone fetches no icon from the site or from anyone else), a
 * source row for the sheet (a quiet line with the mark, the site, the
 * date and "Cited", the title, two lines of the snippet without that date), a photo thumbnail named by its title
 * and site, and the counts. Only the member's own stored pictures load (the mirrored reader drops every other
 * address), from this server with the session's headers.
 */

import { Image } from 'expo-image';
import React, { useState } from 'react';
import { Linking, Pressable, View } from 'react-native';

import { authHeaders } from '@/core/api/client';
import { getServerUrl } from '@/core/api/server';
import { formatDay, useTranslation, type TranslateFn } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { photoSite, type MergedSource, type WebSearchPhoto } from '@/features/chat/mirror/webResultsModel';
import { siteMark, siteName, snippetOf } from '@/features/chat/mirror/webSourceFacts';
import { imageSource, type ImageSource } from '@/shared/markdown';
import { Text } from '@/shared/ui';

/** A photo the reader opened full screen, with its own title for the screen reader. */
export interface OpenedPhoto { source: ImageSource; title: string }

export const makeStyles = (theme: Theme) => ({
    strip: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.sm, paddingTop: theme.spacing.sm },
    stripRow: { flexShrink: 1, flexGrow: 0 },
    stripTiles: { gap: theme.spacing.sm },
    tile: {
        flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.sm, height: 48, width: 184,
        paddingHorizontal: theme.spacing.sm, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.borderDefault,
    },
    allTile: { width: undefined, flexShrink: 0, paddingRight: theme.spacing.md },
    tileText: { flex: 1, minWidth: 0 },
    allText: { minWidth: 0 },
    tileSite: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.xs },
    siteText: { flexShrink: 1 },
    mark: {
        width: 20, height: 20, borderRadius: 5, borderWidth: 1, borderColor: theme.colors.borderDefault, backgroundColor: theme.colors.bgSecondary,
        alignItems: 'center' as const, justifyContent: 'center' as const,
    },
    markLarge: { width: 32, height: 32, borderRadius: theme.radii.sm },
    icon: { width: 20, height: 20, borderRadius: 5 },
    iconLarge: { width: 32, height: 32, borderRadius: theme.radii.sm },
    tileIcon: { width: 32, height: 32, alignItems: 'center' as const, justifyContent: 'center' as const },
    tileThumb: { width: 32, height: 32, borderRadius: theme.radii.sm, borderWidth: 1, borderColor: theme.colors.borderDefault },
    thumb: { width: 48, height: 48, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.borderDefault },
    photoThumb: { width: 72, height: 54, borderRadius: theme.radii.sm, borderWidth: 1, borderColor: theme.colors.borderDefault },
    row: { flexDirection: 'row' as const, gap: theme.spacing.md, paddingVertical: theme.spacing.sm },
    rowText: { flex: 1, minWidth: 0, gap: 3 },
    rowMeta: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing[1.5] },
    rowThumb: { width: 56, height: 56, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.borderDefault },
    photoRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.sm, paddingVertical: theme.spacing.xs },
    photoText: { flex: 1, minWidth: 0, gap: 2 },
    chips: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: theme.spacing.xs },
    group: { gap: theme.spacing.xs },
    status: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.md },
});

export function counted(t: TranslateFn, n: number, kind: 'sources' | 'photos'): string {
    return n === 1
        ? t(`chat_web_results.${kind}_one`, kind === 'sources' ? '1 source' : '1 photo')
        : t(`chat_web_results.${kind}_many`, kind === 'sources' ? '{count} sources' : '{count} photos', { count: n });
}

export function openInBrowser(url: string | undefined): void {
    if (url && (url.startsWith('https://') || url.startsWith('http://'))) void Linking.openURL(url).catch(() => undefined);
}

const OWN_FILE = '/api/storage/file/';

/** The stored copy of a site's icon, for this server with the session's headers; null for any other address. */
function keptIcon(icon: string | undefined): ImageSource | null {
    return icon?.startsWith(OWN_FILE) ? imageSource({ url: icon, mimeType: 'image/png' }, getServerUrl(), authHeaders()) ?? null : null;
}

/**
 * The site's mark: the stored copy of its icon when the search kept one, else two letters of its domain on the
 * surface; the letters too when the icon does not load. The site's name stands next to it.
 */
export function SiteMark({ host, icon, large = false }: { host: string; icon?: string; large?: boolean }) {
    const styles = useThemedStyles(makeStyles);
    const [failed, setFailed] = useState('');
    const kept = failed === icon ? null : keptIcon(icon);
    if (kept) {
        const box = large ? styles.iconLarge : styles.icon;
        return <Image source={kept} style={box} contentFit="contain" onError={() => setFailed(icon ?? '')} accessibilityElementsHidden importantForAccessibility="no" testID="web-source-icon" />;
    }
    return (
        <View style={[styles.mark, large ? styles.markLarge : null]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="web-source-mark">
            <Text variant="caption" tone="secondary" weight="semibold" maxFontSizeMultiplier={1}>{siteMark(host) || '·'}</Text>
        </View>
    );
}

/** The stored picture the search kept of a source's page, for this server with the session's headers; null without one. */
export function keptPicture(source: MergedSource): ImageSource | null {
    return source.image ? imageSource({ url: source.image.url, mimeType: 'image/png' }, getServerUrl(), authHeaders()) ?? null : null;
}

/** The date of a source as the phone's language writes it; the engine's own words when it is no date. */
export function sourceDate(source: MergedSource): string {
    return source.date ? formatDay(`${source.date}T12:00:00Z`) : source.dateText ?? '';
}

/** A source in the sheet: opens in the browser. */
export function SourceRow({ source, cited = false }: { source: MergedSource; cited?: boolean }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const meta = [siteName(source), sourceDate(source), source.kind === 'pdf' ? t('chat_web_results.pdf', 'PDF') : '', cited ? t('chat_web_results.cited', 'Cited') : '']
        .filter(Boolean).join(' · ');
    const snippet = snippetOf(source);
    const picture = keptPicture(source);
    return (
        <Pressable accessibilityRole="link" onPress={() => openInBrowser(source.url)} style={styles.row} testID="web-source-row">
            <View style={styles.rowText}>
                <View style={styles.rowMeta}>
                    <SiteMark host={source.host} icon={source.icon} />
                    <Text variant="caption" tone="tertiary" numberOfLines={1} style={styles.siteText}>{meta}</Text>
                </View>
                <Text variant="body" weight="medium" numberOfLines={2}>{source.title}</Text>
                {snippet ? <Text variant="caption" tone="secondary" numberOfLines={2}>{snippet}</Text> : null}
            </View>
            {picture ? <Image source={picture} style={styles.rowThumb} contentFit="cover" accessibilityElementsHidden importantForAccessibility="no" /> : null}
        </Pressable>
    );
}

export function photoLabel(t: TranslateFn, photo: WebSearchPhoto): string {
    const site = photoSite(photo);
    return site
        ? t('chat_web_results.open_photo', 'Open photo: {title} ({site})', { title: photo.title, site })
        : t('chat_web_results.open_photo_plain', 'Open photo: {title}', { title: photo.title });
}

/** A photo's thumbnail that opens it full screen; nothing when its address is not this server's stored copy. */
export function PhotoThumb({ photo, onOpen, large = false, testID }: { photo: WebSearchPhoto; onOpen: (photo: OpenedPhoto) => void; large?: boolean; testID?: string }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const source = imageSource({ url: photo.url, mimeType: 'image/png' }, getServerUrl(), authHeaders());
    if (!source) return null;
    return (
        <Pressable accessibilityRole="imagebutton" accessibilityLabel={photoLabel(t, photo)} onPress={() => onOpen({ source, title: photo.title })}>
            <Image source={source} style={large ? styles.photoThumb : styles.thumb} contentFit="cover" testID={testID} />
        </Pressable>
    );
}
