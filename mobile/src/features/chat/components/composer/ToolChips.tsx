/**
 * The chips for what a chat is about besides knowledge and skills: the
 * document Bee reads, the project it draws on, and the Image switch.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import type { ComposerExtras } from '@/features/chat/model/composerExtras';
import { Chip, Icon } from '@/shared/ui';

export function ToolChips({
    document,
    project,
    imageMode,
    onImageOff,
}: {
    document?: ComposerExtras['document'];
    project?: ComposerExtras['project'];
    imageMode: boolean;
    onImageOff?: () => void;
}) {
    const t = useTranslation();
    const theme = useTheme();
    const doc = document?.selected ?? null;
    const proj = project?.selected ?? null;
    const remove = <Icon name="X" size={12} color={theme.colors.accentText} />;
    return (
        <>
            {doc ? (
                <Chip
                    label={doc.name || t('chat.documents_button', 'Documents')}
                    selected
                    accessibilityHint={t('mobile.chat.document_remove_hint', 'Stops Bee reading this document')}
                    onPress={() => document?.onChange(null)}
                    icon={remove}
                />
            ) : null}
            {proj ? (
                <Chip
                    label={proj.name || t('project_work.use_project.chip', 'Project')}
                    selected
                    accessibilityHint={t('mobile.chat.project_remove_hint', 'Stops using this project in the chat')}
                    onPress={() => project?.onChange(null)}
                    icon={remove}
                />
            ) : null}
            {imageMode ? (
                <Chip
                    label={t('chat_state.create_image', 'Image')}
                    selected
                    accessibilityHint={t('mobile.chat.image_remove_hint', 'Switches the Image switch off')}
                    onPress={onImageOff}
                    icon={remove}
                />
            ) : null}
        </>
    );
}
