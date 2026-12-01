// The frame of the sections of a project's "Reference for Bee" (the files and knowledge-base sections), the
// instructions dialog and the memory switch the Overview's "Bee in this project" uses.

import { useState } from 'react';
import { ProjectConflictError, useUpdateProject, type Project } from '@/api/queries/projects';
import MemoryPanel from '@/components/knowledge/memory/MemoryPanel';
import Toggle from '@/components/shared/Toggle';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { Drawer } from '@/ui/Drawer';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { InstructionsField } from '../ProjectIdentityFields';
import { projectErrorText } from '../projectErrorText';

export function KnowledgeSection({ title, description, action, children, testId }: {
    title: string; description?: React.ReactNode; action?: React.ReactNode; children?: React.ReactNode; testId?: string;
}) {
    return (
        <section aria-label={title} data-testid={testId} className="space-y-1.5">
            <div className="flex min-h-8 flex-wrap items-center gap-2">
                <h2 className="m-0 flex-1 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{title}</h2>
                {action}
            </div>
            {description && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>{description}</p>}
            {children}
        </section>
    );
}

/** One field of the project saved from here, on the version this page holds; a colleague's save in between is said, not overwritten. */
function useSaveProjectField(project: Project) {
    const { t } = useTranslation();
    const update = useUpdateProject(project.id);
    const save = (patch: { customInstructions?: string; extractMemories?: boolean }, onSaved?: () => void) => {
        update.mutate({ ...patch, ...(typeof project.version === 'number' ? { version: project.version } : {}) }, {
            onSuccess: onSaved,
            onError: (failure) => toast.error(failure instanceof ProjectConflictError
                ? t('project_work.knowledge.changed_meanwhile', 'Someone else changed this project just now. Look at their version and try again.')
                : projectErrorText(t, failure)),
        });
    };
    return { save, saving: update.isPending };
}

export function InstructionsDialog({ project, onClose }: { project: Project; onClose: () => void }) {
    const { t } = useTranslation();
    const [text, setText] = useState(project.customInstructions || '');
    const { save, saving } = useSaveProjectField(project);
    return (
        <Dialog open onClose={onClose} title={t('project_work.knowledge.instructions_edit_title', 'Instructions for Bee')}
            description={t('project_work.knowledge.instructions_edit_desc', 'Bee follows these in every chat of this project.')}
            primary={{ label: t('ui_kit.save', 'Save'), busy: saving, onClick: () => save({ customInstructions: text.trim() }, onClose) }}>
            <InstructionsField value={text} onChange={setText} disabled={saving} rows={8} />
            <p className={cx('m-0 mt-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('project_work.knowledge.instructions_example', 'For example: "We are moving the office on 12 December. Write in Dutch, short and practical. The budget was approved by Ilse; ask her before anything that costs money."')}
            </p>
        </Dialog>
    );
}

/**
 * Memory in a line of the Overview: the switch, and "Manage" for the facts Bee keeps (the memory panel of this
 * project, in a drawer). A viewer sees the switch, inert, and can read the facts.
 */
export function MemoryControls({ project, canEdit }: { project: Project; canEdit: boolean }) {
    const { t } = useTranslation();
    const [managing, setManaging] = useState(false);
    const on = project.extractMemories === true;
    const { save, saving } = useSaveProjectField(project);
    const label = t('project_work.knowledge.memory_switch', 'Remember facts');
    return (
        <span className="inline-flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={() => setManaging(true)} data-testid="project-memory-manage">{t('project_work.library.memory_manage_short', 'Manage')}</Button>
            <Toggle checked={on} onChange={value => save({ extractMemories: value })} disabled={!canEdit || saving} ariaLabel={label} />
            <Drawer open={managing} onClose={() => setManaging(false)} title={t('project_work.knowledge.memory_manage', 'Manage memories')}>
                {managing && (
                    <div className="-m-4">
                        <MemoryPanel projectId={project.id} canEdit={canEdit} embedded projectOnly extractMemories={on} />
                    </div>
                )}
            </Drawer>
        </span>
    );
}
