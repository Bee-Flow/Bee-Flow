/** One headline figure (the web's KpiTile): label, value, its change, a line under it and a link to the tab that holds the rest. */

import React, { type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Text } from '@/shared/ui';

export function KpiTile({
    label,
    value,
    delta,
    secondary,
    moreLabel,
    onMore,
    children,
    testID,
}: {
    label: string;
    value: string;
    delta?: ReactNode;
    secondary?: string;
    moreLabel?: string;
    onMore?: () => void;
    children?: ReactNode;
    testID?: string;
}) {
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.tile} testID={testID} accessible accessibilityLabel={`${label}: ${value}${secondary ? `, ${secondary}` : ''}`}>
            <Text variant="label" tone="tertiary" numberOfLines={1}>{label.toUpperCase()}</Text>
            <View style={styles.value}>
                <Text variant="heading" numberOfLines={1}>{value}</Text>
                {delta}
            </View>
            {children}
            {secondary ? <Text variant="caption" tone="tertiary">{secondary}</Text> : null}
            {onMore && moreLabel ? (
                <Pressable onPress={onMore} accessibilityRole="link" accessibilityLabel={moreLabel} hitSlop={8}>
                    <Text variant="caption" tone="accent" weight="semibold">{`${moreLabel} →`}</Text>
                </Pressable>
            ) : null}
        </View>
    );
}

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        tile: { gap: theme.spacing.xs, paddingHorizontal: theme.spacing.lg, paddingVertical: theme.spacing.md },
        value: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
    });
