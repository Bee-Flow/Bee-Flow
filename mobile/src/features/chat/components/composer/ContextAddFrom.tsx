/**
 * "Add from Bee Flow" in the ＋ sheet (the web's Add group): a document Bee
 * reads for this chat, and the notes of a meeting as a file. Each opens its
 * own picker; the sheet closes first.
 */

import React from 'react';
import { View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Icon, ListRow } from '@/shared/ui';

import { ContextSectionLabel } from './ContextSectionLabel';

const makeStyles = (theme: Theme) => ({
    list: { gap: theme.spacing.xs },
});

export function ContextAddFrom({
    onClose,
    onDocuments,
    onMeetings,
}: {
    onClose: () => void;
    onDocuments?: () => void;
    onMeetings?: () => void;
}) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const then = (open: () => void) => () => {
        onClose();
        open();
    };
    return (
        <View style={styles.list}>
            <ContextSectionLabel>{t('chat_state.menu_add_from', 'Add from Bee Flow')}</ContextSectionLabel>
            {onDocuments ? (
                <ListRow
                    title={t('chat_state.add_document', 'From Documents')}
                    subtitle={t('chat.documents_picker_hint', 'Bee only reads the document you open here.')}
                    leading={<Icon name="FileText" size={18} color={theme.colors.textSecondary} />}
                    chevron
                    onPress={then(onDocuments)}
                />
            ) : null}
            {onMeetings ? (
                <ListRow
                    title={t('chat_state.add_meeting', 'From Meetings')}
                    subtitle={t('chat_state.add_meeting_hint', 'Add the notes of a meeting to this chat')}
                    leading={<Icon name="Mic" size={18} color={theme.colors.textSecondary} />}
                    chevron
                    onPress={then(onMeetings)}
                />
            ) : null}
        </View>
    );
}
