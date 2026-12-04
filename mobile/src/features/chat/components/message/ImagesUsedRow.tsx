/**
 * The images an answer put into the file it built: material, not the result. Folded to one line after the file
 * card ("Images used (10)"); opened, the same pictures and viewer as every other generated image.
 */

import React, { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import type { ChatImage } from '@/features/chat/model/types';
import { Icon, Text } from '@/shared/ui';

import { GeneratedImages } from './GeneratedImages';

const makeStyles = (theme: Theme) => ({
    row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.sm, minHeight: 36 },
    wrap: { marginTop: theme.spacing.sm },
});

export function ImagesUsedRow({ images }: { images: readonly ChatImage[] }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const [open, setOpen] = useState(false);
    if (images.length === 0) return null;
    return (
        <View style={styles.wrap}>
            <Pressable onPress={() => setOpen((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={styles.row}>
                <Icon name={open ? 'ChevronDown' : 'ChevronRight'} size={13} color={theme.colors.textMuted} />
                <Icon name="Images" size={14} color={theme.colors.textSecondary} />
                <Text variant="caption" tone="secondary" weight="medium">
                    {t('chat_gallery.images_used', 'Images used ({count})', { count: images.length })}
                </Text>
            </Pressable>
            {open ? <GeneratedImages images={[...images]} /> : null}
        </View>
    );
}
