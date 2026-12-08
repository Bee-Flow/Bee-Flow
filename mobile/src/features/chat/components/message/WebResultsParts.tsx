/**
 * The pieces the phone's web results card and its sheet share: a source row (compact: title and the quiet line; full:
 * with two lines of the snippet), a photo thumbnail named by its title and site, and the counts. Only the member's own
 * stored pictures load (the mirrored reader drops every other address), from this server with the session's headers.
 */

import { Image } from 'expo-image';
import React from 'react';
import { Linking, Pressable } from 'react-native';

import { authHeaders } from '@/core/api/client';
import { getServerUrl } from '@/core/api/server';
import { formatDay, useTranslation, type TranslateFn } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { photoSite, type MergedSource, type WebSearchPhoto } from '@/features/chat/mirror/webResultsModel';
import { imageSource, type ImageSource } from '@/shared/markdown';
import { Text } from '@/shared/ui';

/** A photo the reader opened full screen, with its own title for the screen reader. */
export interface OpenedPhoto { source: ImageSource; title: string }

export const makeStyles = (theme: Theme) => ({
    card: { marginBottom: theme.spacing.md, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.borderDefault, padding: theme.spacing[2.5], gap: theme.spacing.sm },
    header: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing[1.5] },
    strip: { gap: theme.spacing.sm },
    thumb: { width: 48, height: 48, borderRadius: theme.radii.sm, borderWidth: 1, borderColor: theme.colors.borderDefault },
    photoThumb: { width: 72, height: 54, borderRadius: theme.radii.sm, borderWidth: 1, borderColor: theme.colors.borderDefault },
    row: { paddingVertical: theme.spacing.xs, gap: 2 },
    photoRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.sm, paddingVertical: theme.spacing.xs },
    photoText: { flex: 1, minWidth: 0, gap: 2 },
    chips: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: theme.spacing.xs },
});

export function counted(t: TranslateFn, n: number, kind: 'sources' | 'photos'): string {
    return n === 1
        ? t(`chat_web_results.${kind}_one`, kind === 'sources' ? '1 source' : '1 photo')
        : t(`chat_web_results.${kind}_many`, kind === 'sources' ? '{count} sources' : '{count} photos', { count: n });
}

export function openInBrowser(url: string | undefined): void {
    if (url && (url.startsWith('https://') || url.startsWith('http://'))) void Linking.openURL(url).catch(() => undefined);
}

export function SourceRow({ source, compact = false }: { source: MergedSource; compact?: boolean }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const when = source.date ? formatDay(`${source.date}T12:00:00Z`) : source.dateText ?? '';
    const meta = [source.site || source.host, when, source.kind === 'pdf' ? t('chat_web_results.pdf', 'PDF') : ''].filter(Boolean).join(' · ');
    return (
        <Pressable accessibilityRole="link" onPress={() => openInBrowser(source.url)} style={styles.row}>
            <Text variant="body" weight="medium" numberOfLines={compact ? 1 : 2}>{source.title}</Text>
            {meta ? <Text variant="caption" tone="tertiary" numberOfLines={1}>{meta}</Text> : null}
            {!compact && source.snippet ? <Text variant="caption" tone="secondary" numberOfLines={2}>{source.snippet}</Text> : null}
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
