/** A run of the same image step as one line ("Cropped 9 images") that opens to its steps. */

import React, { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { runTitle } from '@/features/chat/model/activityGroups';
import type { ToolRow } from '@/features/chat/model/toolDisplay';
import { Icon, Text } from '@/shared/ui';

import { ActivityRow } from './ActivityRow';

const makeStyles = (theme: Theme) => ({
    row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.sm, minHeight: 36 },
    title: { flex: 1 },
    steps: { marginLeft: theme.spacing.lg },
});

export function ActivityRun({
    name,
    indices,
    rows,
    onOpen,
}: {
    name: string;
    indices: readonly number[];
    rows: readonly ToolRow[];
    onOpen: (index: number) => void;
}) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const [open, setOpen] = useState(false);
    const title = runTitle(name, indices.length, t);
    return (
        <View>
            <Pressable
                onPress={() => setOpen((v) => !v)}
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                accessibilityLabel={title}
                style={styles.row}
            >
                <Text variant="caption" weight="medium" numberOfLines={1} style={styles.title}>
                    {title}
                </Text>
                <Icon name="Check" size={13} color={theme.colors.success} />
                <Icon name={open ? 'ChevronDown' : 'ChevronRight'} size={13} color={theme.colors.textMuted} />
            </Pressable>
            {open ? (
                <View style={styles.steps}>
                    {indices.map((i) => {
                        const row = rows[i];
                        return row ? <ActivityRow key={i} n={i + 1} row={row} onOpen={() => onOpen(i)} /> : null;
                    })}
                </View>
            ) : null}
        </View>
    );
}
