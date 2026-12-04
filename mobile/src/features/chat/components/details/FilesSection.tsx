/**
 * The files of this chat (the web's Files menu): the ones the person attached
 * and the ones Bee made, each with its versions. A file that can be shown opens
 * in the chat's file screen; the rest only say what they are.
 */

import { useRouter } from 'expo-router';
import React, { useMemo } from 'react';
import { View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { chatFileRows, type ChatFileRow } from '@/features/chat/model/chatFiles';
import type { Conversation } from '@/features/chat/model/types';
import { Card, Divider, Icon, ListRow, Section, Text } from '@/shared/ui';

export function FilesSection({ conversation }: { conversation: Conversation }) {
    const t = useTranslation();
    const theme = useTheme();
    const router = useRouter();
    const rows = useMemo(() => chatFileRows(conversation.messages), [conversation.messages]);
    if (rows.length === 0) return null;

    const said = (row: ChatFileRow): string =>
        [
            row.group === 'yours' ? t('chat_sources.added_by_you', 'Added by you') : t('chat_sources.made_by_bee', 'Made by Bee'),
            row.versions.length > 1 ? t('chat_sources.versions', '{count} versions', { count: row.versions.length }) : null,
            row.madeFrom ? t('chat_sources.made_from', 'Made from {name}', { name: row.madeFrom }) : null,
        ].filter(Boolean).join(' · ');
    const open = (row: ChatFileRow) =>
        router.push({ pathname: '/chat/[id]/file', params: { id: conversation.id, name: row.name } });

    return (
        <Section title={t('chat_sources.title', 'Files in this chat')}>
            <Card padded={false}>
                {rows.map((row, index) => (
                    <View key={row.id}>
                        {index > 0 ? <Divider inset={theme.spacing.lg} /> : null}
                        <ListRow
                            title={row.name}
                            subtitle={said(row)}
                            wrapTitle
                            leading={<Icon name="FileText" size={18} color={theme.colors.textSecondary} />}
                            onPress={row.previewable ? () => open(row) : undefined}
                            chevron={row.previewable}
                            testID={`chat-file-${row.id}`}
                        />
                    </View>
                ))}
            </Card>
            <Text variant="caption" tone="tertiary">
                {t('mobile.chat.files_note', 'Open a file to see its versions or to bring an older one back.')}
            </Text>
        </Section>
    );
}
