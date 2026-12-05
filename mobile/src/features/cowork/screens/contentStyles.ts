import { StyleSheet } from 'react-native';

import type { Theme } from '@/core/theme/ThemeProvider';

/** The scrolling body of a Cowork detail screen. */
export const makeContentStyles = (theme: Theme) =>
    StyleSheet.create({
        content: { paddingHorizontal: theme.spacing.lg, paddingBottom: theme.spacing.xxxl, gap: theme.spacing.xl },
    });
