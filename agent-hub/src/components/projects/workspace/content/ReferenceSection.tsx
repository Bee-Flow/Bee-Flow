// "Reference for Bee", the second part of a project's Library (./LibraryTab.tsx): what Bee looks things up in but
// nobody works on here. The reference files only Bee reads, and the linked knowledge bases, under one heading with
// one Add menu. Editors and owners change it; a viewer reads it. How Bee behaves here (instructions, memory) is not
// content and lives on the Overview.

import { BookOpen, Plus, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useProjectFilesQuery } from '@/api/queries/projectContent';
import useTranslation from '@/hooks/useTranslation';
import { Menu } from '@/ui/Menu';
import { cx, TEXT_MD } from '@/ui/cx';
import { FileContent } from '../ProjectDiscovery';
import { ViewerNote } from '../workspaceUi';
import FilesSection from './FilesSection';
import KnowledgeBasesSection from './KnowledgeBasesSection';
import { canEditContent, type ContentTabProps } from './types';
import { useMemberNames } from './useContentActions';

export default function ReferenceSection({ projectId, project, role, currentUser, intent, sub, onOpenSub }: ContentTabProps) {
    const { t } = useTranslation();
    const canEdit = canEditContent(role);
    const nameOf = useMemberNames(projectId, currentUser?.id);
    // Each "Add" choice asks its section to open what it opens; a new number is a new request.
    const [upload, setUpload] = useState(intent === 'upload' ? 1 : 0);
    const [linkBase, setLinkBase] = useState(intent === 'add' ? 1 : 0);
    // The files base can be created by the first upload after the project
    // was loaded, so the files listing's own answer counts too.
    const files = useProjectFilesQuery(projectId);
    const filesKbIds = useMemo(() => [project?.filesKbId, files.data?.kbId], [project?.filesKbId, files.data?.kbId]);
    const add = [
        { id: 'upload', label: t('documents_library.reference.upload', 'Upload reference files'), icon: Upload, onSelect: () => setUpload(n => n + 1) },
        { id: 'kb', label: t('project_work.knowledge.add_kb', 'Link a knowledge base'), icon: BookOpen, onSelect: () => setLinkBase(n => n + 1) },
    ];
    const title = t('project_work.library.reference_title', 'Reference for Bee');
    return (
        <section aria-label={title} className="flex flex-col gap-6" data-testid="project-reference-section">
            <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1">
                    <h2 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{title}</h2>
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                        {t('project_work.library.reference_desc', 'What Bee looks things up in. Nobody edits these here: a contract, a handbook, a knowledge base of your organisation.')}
                    </p>
                </div>
                {canEdit && <Menu label={t('project_work.library.reference_add', 'Add reference')} icon={Plus} items={add} button={{ variant: 'secondary', size: 'sm' }} />}
            </div>
            {!canEdit && <ViewerNote archived={!!project?.archivedAt}>{t('project_work.library.reference_viewer_note', 'You can see what Bee looks things up in. Editors and owners can change it.')}</ViewerNote>}
            {sub && <FileContent projectId={projectId} fileId={sub} onClose={() => onOpenSub(null)} />}
            <FilesSection onOpen={onOpenSub} projectId={projectId} canEdit={canEdit} uploaderName={nameOf} uploadRequest={upload} />
            <KnowledgeBasesSection projectId={projectId} canEdit={canEdit} organizationId={project?.organizationId} filesKbIds={filesKbIds} pickerRequest={linkBase} />
        </section>
    );
}
