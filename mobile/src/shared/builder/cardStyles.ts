/**
 * The look the assistant's review cards share (questions, plan, proposal): a
 * bordered card in the conversation, a heading row with the AI's tinted tile,
 * and a footer of buttons — the web's rounded-2xl cards over --bg-card.
 */

import type { TextStyle, ViewStyle } from 'react-native';

import type { Theme } from '@/core/theme/ThemeProvider';
import { tint } from '@/shared/ui';

export const makeReviewCardStyles = (theme: Theme) => ({
    card: {
        marginHorizontal: theme.spacing.lg, marginVertical: theme.spacing.sm, borderRadius: theme.radii.lg,
        borderWidth: 1, borderColor: theme.colors.borderDefault, backgroundColor: theme.colors.bgCard, overflow: 'hidden',
    } satisfies ViewStyle,
    head: {
        flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md, padding: theme.spacing.md,
        borderBottomWidth: 1, borderBottomColor: theme.colors.borderDefault,
    } satisfies ViewStyle,
    tile: {
        width: 32, height: 32, borderRadius: theme.radii.md, alignItems: 'center', justifyContent: 'center',
        backgroundColor: tint(theme.colors.typeAi, 10),
    } satisfies ViewStyle,
    headText: { flex: 1, gap: 2 } satisfies ViewStyle,
    body: { gap: theme.spacing.sm, padding: theme.spacing.md } satisfies ViewStyle,
    foot: {
        flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: theme.spacing.sm,
        padding: theme.spacing.md, borderTopWidth: 1, borderTopColor: theme.colors.borderDefault,
    } satisfies ViewStyle,
    row: {
        flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing.sm, padding: theme.spacing.sm,
        borderRadius: theme.radii.md, borderWidth: 1, borderColor: 'transparent', backgroundColor: theme.colors.bgSecondary,
    } satisfies ViewStyle,
    rowOn: { borderColor: tint(theme.colors.typeAi, 45), backgroundColor: tint(theme.colors.typeAi, 6) } satisfies ViewStyle,
    rowText: { flex: 1, gap: 2 } satisfies ViewStyle,
    badge: {
        width: 22, height: 22, borderRadius: theme.radii.sm, alignItems: 'center', justifyContent: 'center',
        backgroundColor: theme.colors.bgCard,
    } satisfies ViewStyle,
    badgeOn: { backgroundColor: theme.colors.typeAi } satisfies ViewStyle,
    badgeText: { color: theme.colors.textTertiary } satisfies TextStyle,
    ai: { color: theme.colors.typeAi },
    onAi: { color: theme.colors.bgCard },
    glyph: { color: theme.colors.textSecondary },
});
