/**
 * "Use a project": pick the project this private chat draws on. Bee uses its
 * instructions, knowledge and memory; the chat stays private to the person.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import type { ChatProject } from '@/features/chat/model/composerExtras';
import { useProjects } from '@/features/projects';
import { EmptyState, ErrorState, ListRow, ListSkeleton, Sheet } from '@/shared/ui';

export function ProjectPickerSheet({
    visible,
    onClose,
    onPick,
}: {
    visible: boolean;
    onClose: () => void;
    onPick: (project: ChatProject) => void;
}) {
    const t = useTranslation();
    const projects = useProjects();
    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={t('project_work.use_project.title', 'Use a project')}
            subtitle={t(
                'project_work.use_project.desc',
                'Bee uses what the project knows: its instructions, knowledge and memory. This chat stays private to you.',
            )}
            tall
        >
            {projects.isLoading ? (
                <ListSkeleton rows={3} />
            ) : projects.isError ? (
                <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
            ) : (projects.data ?? []).length === 0 ? (
                <EmptyState title={t('project_work.use_project.none', 'You are not in a project yet.')} />
            ) : (
                (projects.data ?? []).map((project) => (
                    <ListRow
                        key={project.id}
                        title={project.name}
                        subtitle={project.description || undefined}
                        onPress={() => {
                            onClose();
                            onPick({ id: project.id, name: project.name });
                        }}
                    />
                ))
            )}
        </Sheet>
    );
}
