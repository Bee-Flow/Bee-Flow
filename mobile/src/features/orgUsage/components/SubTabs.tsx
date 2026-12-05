/** The pills of a tab's views (the web's SubTabs), with the one line about the active view under them. */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { FilterPills, Text, type FilterPillOption } from '@/shared/ui';

export function SubTabs<T extends string>({
    value,
    onChange,
    options,
    description,
    label,
    testID,
}: {
    value: T;
    onChange: (next: T) => void;
    options: readonly FilterPillOption<T>[];
    description?: string;
    label: string;
    testID?: string;
}) {
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.box}>
            <FilterPills value={value} onChange={onChange} options={options} scroll accessibilityLabel={label} testID={testID} />
            {description ? <Text variant="caption" tone="tertiary" style={styles.description}>{description}</Text> : null}
        </View>
    );
}

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        box: { gap: theme.spacing.xs },
        description: { paddingHorizontal: theme.spacing.lg },
    });
