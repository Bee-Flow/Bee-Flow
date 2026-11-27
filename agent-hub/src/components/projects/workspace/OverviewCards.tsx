// The Instructions card: what Bee is told about this project, shown at the
// top of the Knowledge tab. "Add"/"Edit" opens Project settings, where the
// text is edited.

import {
    type Project, type ProjectRole,
} from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { canEditProject, type WorkspaceIntent, type WorkspaceTabId } from './types';
import { Card, GhostButton } from './workspaceUi';

export type OpenTab = (tab: WorkspaceTabId, sub?: string | null, intent?: WorkspaceIntent | null) => void;

export function InstructionsCard({ project, role, onOpenTab }: { project: Project; role: ProjectRole; onOpenTab: OpenTab }) {
    const { t } = useTranslation();
    const text = (project.customInstructions || '').trim();
    const canEdit = canEditProject(role);
    return (
        <Card
            title={t('project_home.overview.instructions', 'Instructions')}
            testId="overview-instructions"
            action={canEdit ? (
                <GhostButton onClick={() => onOpenTab('settings')}>
                    {text ? t('project_home.overview.edit', 'Edit') : t('project_home.overview.add', 'Add')}
                </GhostButton>
            ) : undefined}
        >
            {text ? (
                <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap line-clamp-6 m-0">{text}</p>
            ) : (
                <p className="text-[12.5px] text-[var(--text-tertiary)] m-0">
                    {t('project_home.overview.no_instructions', 'No instructions yet. Tell the AI how to work in this project: tone, audience, what to keep in mind.')}
                </p>
            )}
        </Card>
    );
}
