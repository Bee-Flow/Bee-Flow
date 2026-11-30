// The Knowledge tab of a project (redesign 5.7.11) answers one question: what
// does Bee know in this project? One column of plain sections: the
// instructions (edited only here), the rule that Bee can read what is in the
// project, the reference files only Bee reads, the linked knowledge bases, and
// the project memory with its switch. "Add knowledge" adds to the last three.
// Editors and owners change it; a viewer reads it.

import { BookOpen, Brain, Plus, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useProjectFilesQuery } from '@/api/queries/projectContent';
import useTranslation from '@/hooks/useTranslation';
import { Menu } from '@/ui/Menu';
import { FileContent } from '../ProjectDiscovery';
import { ViewerNote } from '../workspaceUi';
import FilesSection from './FilesSection';
import KnowledgeBasesSection from './KnowledgeBasesSection';
import { EverythingSection, InstructionsSection, MemorySection } from './KnowledgeSections';
import { canEditContent, type ContentTabProps } from './types';
import { useMemberNames } from './useContentActions';

type Memories = 'closed' | 'manage' | 'add';

export default function KnowledgeTab({ projectId, project, role, currentUser, intent, sub, onOpenSub }: ContentTabProps) {
    const { t } = useTranslation();
    const canEdit = canEditContent(role);
    const nameOf = useMemberNames(projectId, currentUser?.id);
    // Each "Add knowledge" choice asks its section to open what it opens; a new number is a new request.
    const [upload, setUpload] = useState(intent === 'upload' ? 1 : 0);
    const [linkBase, setLinkBase] = useState(intent === 'add' ? 1 : 0);
    const [memories, setMemories] = useState<Memories>('closed');
    // The files base can be created by the first upload after the project
    // was loaded, so the files listing's own answer counts too.
    const files = useProjectFilesQuery(projectId);
    const filesKbIds = useMemo(() => [project?.filesKbId, files.data?.kbId], [project?.filesKbId, files.data?.kbId]);
    const add = [
        { id: 'upload', label: t('project_work.knowledge.add_files', 'Upload reference files'), icon: Upload, onSelect: () => setUpload(n => n + 1) },
        { id: 'kb', label: t('project_work.knowledge.add_kb', 'Link a knowledge base'), icon: BookOpen, onSelect: () => setLinkBase(n => n + 1) },
        { id: 'memory', label: t('project_work.knowledge.add_memory', 'Add a memory'), icon: Brain, onSelect: () => setMemories('add') },
    ];
    return (
        <div className="flex flex-col gap-8" data-testid="project-knowledge-tab">
            <div className="flex flex-wrap items-center gap-2">
                <p className="m-0 flex-1 text-[length:var(--ui-text-xl)] font-semibold leading-[var(--ui-leading-xl)] text-[var(--ui-text)]">
                    {t('project_work.knowledge.title', 'What Bee knows in this project')}
                </p>
                {canEdit && <Menu label={t('project_frame.add.knowledge', 'Add knowledge')} icon={Plus} items={add} button={{ variant: 'primary', size: 'sm' }} />}
            </div>
            {!canEdit && <ViewerNote archived={!!project?.archivedAt}>{t('project_work.knowledge.viewer_note', 'You can see what Bee knows in this project. Editors and owners can change it.')}</ViewerNote>}
            {sub && <FileContent projectId={projectId} fileId={sub} onClose={() => onOpenSub(null)} />}
            <InstructionsSection project={project} canEdit={canEdit} />
            <EverythingSection projectId={projectId} />
            <FilesSection onOpen={onOpenSub} projectId={projectId} canEdit={canEdit} uploaderName={nameOf} uploadRequest={upload} />
            <KnowledgeBasesSection projectId={projectId} canEdit={canEdit} organizationId={project?.organizationId} filesKbIds={filesKbIds} pickerRequest={linkBase} />
            <MemorySection project={project} canEdit={canEdit} managing={memories !== 'closed'} adding={memories === 'add'} onManage={() => setMemories('manage')} onClose={() => setMemories('closed')} />
        </div>
    );
}
