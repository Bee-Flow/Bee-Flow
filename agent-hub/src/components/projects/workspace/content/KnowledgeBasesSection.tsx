// Knowledge bases linked to the project: chats in the project search them for
// every member. Linking needs read access to the base (the server checks);
// unlinking only takes it off the project's list and never touches the base.

import { AlertTriangle, BookOpen } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useProjectSection, type ProjectKnowledgeBase } from '@/api/queries/projectContent';
import useTranslation from '@/hooks/useTranslation';
import { GhostButton, Notice, RemoveButton } from '../workspaceUi';
import { KnowledgeSection } from './KnowledgeSections';
import { KnowledgeBasePicker } from './pickers';
import { useRemoveFromProject } from './useContentActions';

function KbList({ status, bases, emptyText, onRetry, canEdit, removingId, onUnlink }: {
    status: 'loading' | 'error' | 'ok'; bases: ProjectKnowledgeBase[]; emptyText: string; onRetry: () => void;
    canEdit: boolean; removingId: string | null; onUnlink: (kb: ProjectKnowledgeBase) => void;
}) {
    const { t } = useTranslation();
    if (status === 'loading') return <p role="status" className="px-2 py-3 text-sm text-[var(--text-tertiary)]">{t('project_content.kbs_loading', 'Loading knowledge bases…')}</p>;
    if (status === 'error') return <Notice tone="error" role="alert" icon={AlertTriangle} action={onRetry && <GhostButton onClick={onRetry}>{t('project_content.retry', 'Try again')}</GhostButton>}>{t('project_content.kbs_error', 'The knowledge bases of this project could not be loaded.')}</Notice>;
    if (!bases.length) return emptyText ? <p className="m-0 py-1 text-sm text-[var(--text-tertiary)]">{emptyText}</p> : null;
    return (
        <ul data-testid="project-kbs-list">
            {bases.map(kb => (
                <li key={kb.id} className="flex items-center gap-2.5 px-2 py-2 border-b border-[var(--border-subtle)] last:border-b-0" data-testid={`project-kb-${kb.id}`}>
                    <BookOpen className="w-4 h-4 shrink-0 text-[var(--kind-kb)]" aria-hidden="true" />
                    <div className="flex-1 min-w-0">
                        <div className="text-[13px] font-medium text-[var(--text-primary)] truncate">{kb.name}</div>
                        {kb.description && <div className="text-[11px] text-[var(--text-tertiary)] truncate">{kb.description}</div>}
                    </div>
                    {canEdit && (
                        <RemoveButton
                            label={t('project_content.kb_unlink_named', 'Unlink {name}', { name: kb.name })}
                            disabled={removingId === kb.id}
                            onClick={() => onUnlink(kb)}
                        />
                    )}
                </li>
            ))}
        </ul>
    );
}

export default function KnowledgeBasesSection({ projectId, canEdit, organizationId, filesKbIds, pickerRequest = 0 }: {
    projectId: string; canEdit: boolean; organizationId: string | null | undefined;
    /** The project's own files base: listed as its files, never as a linked base. */
    filesKbIds: ReadonlyArray<string | null | undefined>;
    /** "Link a knowledge base" was chosen: every new number opens the picker. */
    pickerRequest?: number;
}) {
    const { t } = useTranslation();
    const [answered, setAnswered] = useState(0);
    const [pickerOpen, setPickerOpen] = useState(false);
    if (pickerRequest !== answered) { setAnswered(pickerRequest); setPickerOpen(canEdit); }
    const section = useProjectSection<ProjectKnowledgeBase>(projectId, 'knowledgeBases');
    const removal = useRemoveFromProject(projectId, 'knowledge_base');
    const hidden = useMemo(() => new Set(filesKbIds.filter(Boolean) as string[]), [filesKbIds]);
    const bases = removal.without(section.items).filter(kb => !hidden.has(kb.id));
    const linked = useMemo(() => new Set(section.items.map(kb => kb.id)), [section.items]);

    const onUnlink = (kb: ProjectKnowledgeBase) => removal.remove(kb.id, {
        message: t('project_home.kb_unlinked', '"{name}" unlinked from the project', { name: kb.name }),
    });

    return (
        <KnowledgeSection testId="project-kbs-section"
            title={section.status === 'ok' ? t('project_work.knowledge.kbs_title_count', 'Knowledge bases ({count})', { count: bases.length }) : t('project_content.kbs_title', 'Knowledge bases')}
            description={t('project_work.knowledge.kbs_desc', 'Collections your organisation maintains. Link one to search it here.')}>
            <KbList
                status={section.status} bases={bases} onRetry={section.refetch} canEdit={canEdit}
                removingId={removal.pendingId} onUnlink={onUnlink} emptyText=""
            />
            {pickerOpen && (
                <KnowledgeBasePicker projectId={projectId} open onClose={() => setPickerOpen(false)} inProject={linked} organizationId={organizationId} />
            )}
        </KnowledgeSection>
    );
}
