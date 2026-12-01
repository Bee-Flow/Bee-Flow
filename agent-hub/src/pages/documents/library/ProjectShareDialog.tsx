// Share on a document that lives in a project: the project's members are who can open it, and its owner can move it
// out. The same dialog as the home chip's (ui/ShareDialog); a document of one's own has DocumentSharingDialog.

import { useProjectMembersQuery, useProjectQuery } from '@/api/queries/projects';
import { memberCountOf, peopleOf } from '@/components/projects/frame/useProjectShare';
import useTranslation from '@/hooks/useTranslation';
import { ShareDialog } from '@/ui/ShareDialog';
import type { DocumentRef } from './documentMenu';

export default function ProjectShareDialog({ doc, projectId, me, onMove, onClose }: {
    doc: DocumentRef; projectId: string; me: string | null; onMove: () => void; onClose: () => void;
}) {
    const { t } = useTranslation();
    const project = useProjectQuery(projectId);
    const members = useProjectMembersQuery(projectId);
    return (
        <ShareDialog open onClose={onClose} itemName={doc.name} canManage={false}
            home={{ kind: 'project', projectName: project.data?.name || t('doc_redesign.home.project', 'In a project'), memberCount: memberCountOf(members.data) }}
            people={peopleOf(members.data, me, t)}
            onMoveHome={!!me && doc.userId === me ? onMove : undefined} />
    );
}
