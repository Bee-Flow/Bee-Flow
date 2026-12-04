/**
 * Under an answer that was cut off: that it stopped, and, when it is the
 * latest answer and nothing is streaming, "Continue", which asks Bee to carry
 * on where it left off.
 */

import React from 'react';
import { Pressable, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { useTranscriptActions } from '@/features/chat/hooks/transcriptActions';
import type { ChatMessage } from '@/features/chat/model/types';
import { Icon, Text } from '@/shared/ui';

const makeStyles = (theme: Theme) => ({
    row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.md, marginTop: theme.spacing.sm },
    action: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, minHeight: 32 },
});

export function StoppedNote({ message }: { message: ChatMessage }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const { onContinue, conversation } = useTranscriptActions();
    if (!message.interrupted || message.streaming || message.error) return null;
    // Only the newest answer can be carried on: an older one has the rest of the chat after it.
    const latest = conversation?.().at(-1)?.id === message.id;
    return (
        <View style={styles.row}>
            <Text variant="label" tone="warning">
                {t('chat_flow.stopped', 'Stopped')}
            </Text>
            {onContinue && latest ? (
                <Pressable onPress={onContinue} accessibilityRole="button" style={styles.action}>
                    <Icon name="Play" size={14} color={theme.colors.accentText} />
                    <Text variant="label" tone="accent">
                        {t('chat_flow.continue', 'Continue')}
                    </Text>
                </Pressable>
            ) : null}
        </View>
    );
}
