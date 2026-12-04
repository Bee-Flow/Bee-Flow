/** One bar split by share (the web's SegmentBar): a segment with nothing in it is left out. */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';

export interface Segment {
    value: number;
    color: string;
    label: string;
}

const segmentStyle = (base: object, s: Segment) => [base, { flexGrow: s.value, backgroundColor: s.color }];

export function SegmentBar({ segments, height = 8 }: { segments: readonly Segment[]; height?: number }) {
    const styles = useThemedStyles(makeStyles);
    const shown = segments.filter((s) => s.value > 0);
    const trackStyle = [styles.track, { height }];
    return (
        <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={segments.map((s) => `${s.label} ${s.value}`).join(', ')}
            style={trackStyle}
        >
            {shown.map((s) => (
                <View key={s.label} style={segmentStyle(styles.segment, s)} />
            ))}
        </View>
    );
}

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        track: { flexDirection: 'row', gap: 2, borderRadius: theme.radii.pill, overflow: 'hidden', backgroundColor: theme.colors.bgTertiary },
        segment: { minWidth: 3, height: '100%' },
    });
