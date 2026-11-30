/**
 * "Use a project" (redesign 5.7.2): a private chat that needs what a project
 * knows. The chat stays private; Bee uses the project's instructions,
 * knowledge and memory, and the source bar shows the project as a source so
 * that is visible before the next message goes out.
 */
import { useState } from 'react';
import { useProjectsQuery, type Project } from '@/api/queries/projects';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { Dialog } from '@/ui/Dialog';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import type { ChatSourceItem } from './chatSources';

/** The project a chat draws on, as a chip of its source bar; null without one. */
export function projectSourceOf(project: { id: string; name?: string } | null | undefined, t: TranslateFn): ChatSourceItem | null {
    if (!project) return null;
    return { key: `project:${project.id}`, name: project.name || t('sidebar.projects', 'Projects'), status: 'ready', word: t('project_work.use_project.chip', 'Project') };
}

/** Which of my projects this chat should use. */
export function UseProjectDialog({ onPick, onClose }: { onPick: (project: Project) => void; onClose: () => void }) {
    const { t } = useTranslation();
    const projects = useProjectsQuery('workspace');
    const mine = (projects.data || []).filter(project => !project.archivedAt);
    const [picked, setPicked] = useState<string | null>(null);
    const choice = mine.find(project => project.id === picked) || null;
    return (
        <Dialog open onClose={onClose} title={t('project_work.use_project.title', 'Use a project')}
            description={t('project_work.use_project.desc', 'Bee uses what the project knows: its instructions, knowledge and memory. This chat stays private to you.')}
            primary={{ label: t('project_work.use_project.confirm', 'Use this project'), disabled: !choice, onClick: () => { if (choice) { onPick(choice); onClose(); } } }}>
            {projects.isPending && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('project_home.loading', 'Loading…')}</p>}
            {!projects.isPending && mine.length === 0 && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('project_work.use_project.none', 'You are not in a project yet.')}</p>}
            {mine.length > 0 && (
                <fieldset className="m-0 flex max-h-64 flex-col overflow-y-auto border-0 p-0" data-testid="use-project-choices">
                    <legend className="sr-only">{t('project_frame.move.to_legend', 'Projects')}</legend>
                    {mine.map(project => (
                        <label key={project.id} className={cx('flex cursor-pointer items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1.5 hover:bg-[var(--ui-bg-subtle)]', TEXT_SM)}>
                            <input type="radio" name="use-project" checked={picked === project.id} onChange={() => setPicked(project.id)} className={cx('accent-[var(--ui-primary)]', FOCUS_RING)} />
                            <span className="truncate">{project.name}</span>
                        </label>
                    ))}
                </fieldset>
            )}
        </Dialog>
    );
}
