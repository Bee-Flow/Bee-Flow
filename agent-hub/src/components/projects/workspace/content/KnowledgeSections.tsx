// The plain sections of the Knowledge tab (redesign 5.7.11): Instructions,
// "Everything in this project" and Memory. One column, a heading and a line of
// explanation each, no card around them. The files and knowledge-base sections
// use the same frame (KnowledgeSection).

import { useMemo, useState } from 'react';
import { useMemoryFirstPageQuery } from '@/api/queries/memoryList';
import { ProjectConflictError, useProjectResourcesQuery, useUpdateProject, type Project } from '@/api/queries/projects';
import MemoryPanel from '@/components/knowledge/memory/MemoryPanel';
import type { Memory } from '@/components/knowledge/memory/memoryTypes';
import Toggle from '@/components/shared/Toggle';
import { toast } from '@/components/shared/Toast';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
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

/** Instructions live only here: what they say, or that they are not set, and one Edit. */
export function InstructionsSection({ project, canEdit }: { project: Project; canEdit: boolean }) {
    const { t } = useTranslation();
    const [editing, setEditing] = useState(false);
    const text = (project.customInstructions || '').trim();
    return (
        <KnowledgeSection title={t('project_home.overview.instructions', 'Instructions')} testId="knowledge-instructions"
            action={canEdit ? <Button size="sm" onClick={() => setEditing(true)} data-testid="knowledge-instructions-edit">{t('project_home.overview.edit', 'Edit')}</Button> : undefined}>
            {text
                ? <p className={cx('m-0 line-clamp-6 whitespace-pre-wrap text-[var(--ui-text)]', TEXT_MD)}>{text}</p>
                : <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>{t('project_work.knowledge.instructions_unset', 'Not set. Tell Bee how to work here: tone, audience, what to keep in mind.')}</p>}
            {editing && <InstructionsDialog project={project} onClose={() => setEditing(false)} />}
        </KnowledgeSection>
    );
}

/** "the 2 documents and 1 meeting": the same numbers the Documents and Meetings tabs list. */
function projectItemsSentence(t: TranslateFn, documents: number, meetings: number): string {
    const docs = documents === 1 ? t('project_work.knowledge.documents_one', '1 document') : t('project_work.knowledge.documents_other', '{count} documents', { count: documents });
    const meets = meetings === 1 ? t('project_work.knowledge.meetings_one', '1 meeting') : t('project_work.knowledge.meetings_other', '{count} meetings', { count: meetings });
    if (!documents && !meetings) return t('project_work.knowledge.everything_none', 'This project has no documents or meetings yet. Bee can read each one as soon as it is here.');
    return t('project_work.knowledge.everything', 'Bee can read the {documents} and {meetings} of this project.', { documents: docs, meetings: meets });
}

/** The rule of a project in one sentence: what is in it, Bee can read. */
export function EverythingSection({ projectId }: { projectId: string }) {
    const { t } = useTranslation();
    const resources = useProjectResourcesQuery(projectId);
    const data = resources.data;
    // A notebook is a document here: the Documents tab lists both.
    const documents = (data?.documents?.length || 0) + (data?.notebooks?.length || 0);
    return (
        <KnowledgeSection title={t('project_work.knowledge.everything_title', 'Everything in this project')} testId="knowledge-everything"
            description={data ? projectItemsSentence(t, documents, data.meetings?.length || 0) : t('project_work.knowledge.everything_loading', 'Counting what is in this project…')} />
    );
}

const MEMORY_FILTER = { view: 'active', scope: 'project', search: '', type: 'all', sort: 'recent' } as const;

/** The switch, how many facts Bee keeps, the five latest, and the way to all of them. */
export function MemorySection({ project, canEdit, managing, adding, onManage, onClose }: {
    project: Project; canEdit: boolean;
    /** The "Manage memories" drawer is open (`adding`: on its add form). */
    managing: boolean; adding: boolean; onManage: () => void; onClose: () => void;
}) {
    const { t } = useTranslation();
    const on = project.extractMemories === true;
    const { save, saving } = useSaveProjectField(project);
    const filter = useMemo(() => ({ ...MEMORY_FILTER, projectId: project.id }), [project.id]);
    const latest = useMemoryFirstPageQuery<Memory>(filter);
    const total = latest.data?.total ?? 0;
    const label = t('project_work.knowledge.memory_switch', 'Remember facts');
    return (
        <KnowledgeSection title={t('project_work.knowledge.memory_title', 'Memory')} testId="project-memory-section"
            action={(
                <label className={cx('inline-flex items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {label}
                    <Toggle checked={on} onChange={value => save({ extractMemories: value })} disabled={!canEdit || saving} ariaLabel={label} />
                </label>
            )}
            description={on
                ? t('project_work.knowledge.memory_on', 'On. Bee keeps useful facts from this project\'s chats, for every member.')
                : t('project_work.knowledge.memory_off', 'Off. When on, Bee keeps useful facts from this project\'s chats.')}>
            {total > 0 && (
                <>
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="project-memory-count">
                        {total === 1 ? t('project_work.knowledge.memory_count_one', '1 fact remembered. The latest:') : t('project_work.knowledge.memory_count_other', '{count} facts remembered. The latest:', { count: total })}
                    </p>
                    <ul className={cx('m-0 list-disc space-y-1 pl-5 text-[var(--ui-text)]', TEXT_MD)} data-testid="project-memory-latest">
                        {(latest.data?.items || []).slice(0, 5).map(memory => <li key={memory.id} className="line-clamp-2">{memory.summary || memory.content}</li>)}
                    </ul>
                </>
            )}
            <Button variant="ghost" size="sm" className="-ml-3" onClick={onManage} data-testid="project-memory-manage">{t('project_work.knowledge.memory_manage', 'Manage memories')}</Button>
            <Drawer open={managing} onClose={onClose} title={t('project_work.knowledge.memory_manage', 'Manage memories')}>
                {managing && (
                    <div className="-m-4">
                        <MemoryPanel projectId={project.id} canEdit={canEdit} embedded projectOnly startAdding={adding} extractMemories={on} onChanged={() => { void latest.refetch(); }} />
                    </div>
                )}
            </Drawer>
        </KnowledgeSection>
    );
}
