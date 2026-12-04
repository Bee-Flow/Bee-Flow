/**
 * "Use a project" in the ＋ sheet: Bee uses what the project knows while the
 * chat stays private. With a project on, the row names it and stops it; with
 * none, it opens the list of projects.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import type { ChatProject } from '@/features/chat/model/composerExtras';
import { Icon, ListRow } from '@/shared/ui';

export function ContextProject({
    project,
    onClose,
    onPick,
    onStop,
}: {
    project: ChatProject | null;
    onClose: () => void;
    onPick: () => void;
    onStop: () => void;
}) {
    const t = useTranslation();
    const theme = useTheme();
    return (
        <ListRow
            title={
                project
                    ? t('project_work.use_project.on', 'Use a project: {name}', { name: project.name })
                    : t('project_work.use_project.off', 'Use a project')
            }
            subtitle={
                project
                    ? t('mobile.chat.project_stop_hint', 'Bee uses what this project knows. Tap to stop.')
                    : t('project_work.use_project.off_hint', 'Let Bee use what one of your projects knows. The chat stays private.')
            }
            leading={<Icon name="FolderOpen" size={18} color={theme.colors.textSecondary} />}
            chevron={!project}
            onPress={() => {
                onClose();
                if (project) onStop();
                else onPick();
            }}
        />
    );
}
