// What a project does with its documents and notebooks: the menu of each (the same as in the library), and importing a
// file straight into the project.

import { useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { ProjectDocument, ProjectNotebook } from '@/api/queries/projectContent';
import { ProjectRequestError } from '@/api/queries/projectErrors';
import { projectKeys, useAttachResource } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { useDocumentMenu, type DocumentRef } from '../library/documentMenu';
import useDocumentDialogs from '../library/useDocumentDialogs';
import { useAddFiles } from '../overview/useAddFiles';
import type { MenuItem } from '@/ui/Menu';
import type { RowItem } from '@/components/projects/frame/ProjectItemRows';
import type { ItemPin } from '@/components/projects/frame/useItemPin';
import { canEditContent, canRemoveItem, type ContentTabProps } from '@/components/projects/workspace/content/types';
import { useMemberNames } from '@/components/projects/workspace/content/useContentActions';

/** The menu of each card and row: the one document menu, with the project's own entries (Open, Pin for everyone) in it. */
export function useProjectDocumentMenu({ projectId, projectName, role, me, documents, notebooks, pin, onOpen, onOpenSub }: {
    projectId: string; projectName: string; role: ContentTabProps['role']; me: string | null; documents: ProjectDocument[]; notebooks: ProjectNotebook[];
    pin: ItemPin; onOpen: (r: RowItem) => void; onOpenSub: ContentTabProps['onOpenSub'];
}) {
    const menu = useDocumentMenu();
    const nameOf = useMemberNames(projectId, me);
    const qc = useQueryClient();
    const refresh = () => { qc.invalidateQueries({ queryKey: projectKeys.resources(projectId) }); };
    const actions = useDocumentDialogs({ me, projectName, nameOf, onChanged: refresh, onGone: refresh, onCopied: (copy, doc) => { if (!doc.projectId) onOpenSub(copy.id); } });
    const refs = useMemo(() => new Map<string, DocumentRef>([
        ...documents.map((d): [string, DocumentRef] => [d.id, { ...d, docType: d.docType || 'document', projectId }]),
        ...notebooks.map((n): [string, DocumentRef] => [n.id, { id: n.id, name: n.name, docType: 'notebook', userId: n.userId, projectId }]),
    ]), [documents, notebooks, projectId]);
    const canEdit = canEditContent(role);
    const menuOf = (item: RowItem): MenuItem[] => {
        const doc = refs.get(item.id);
        if (!doc) return [];
        const open = () => onOpen(item);
        const items = menu(doc, canEdit ? { open, ...actions.acts } : { open, share: actions.acts.share, copy: actions.acts.copy }, {
            me, projectEditor: canEdit, mayMoveOut: canRemoveItem(role, doc.userId, me), spreadsheets: true, busy: actions.busy,
        });
        const [first, ...rest] = items;
        return [first, ...pin.menuItems(item.kind, item.id, item.title), ...rest];
    };
    return { menuOf, dialogs: actions.dialogs };
}

/** A file of the project with this name (a new file of that name is offered as its next version). */
function projectFileNamed(documents: readonly ProjectDocument[], name: string): ProjectDocument | undefined {
    const wanted = name.trim().toLowerCase();
    return documents.find((d) => d.docType === 'file' && (d.name || '').trim().toLowerCase() === wanted);
}

/**
 * Files straight into the project, kept as the files they are, then filed here; a file with the name of one the
 * project has asks first: a new version of that file, or a separate file (the page draws `question`).
 */
export function useProjectFiles(projectId: string, documents: readonly ProjectDocument[] = []) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const attach = useAttachResource(projectId);
    return useAddFiles({
        sameName: (name) => projectFileNamed(documents, name),
        // A new version is no new resource of the project, but its row (version, when it changed) is read again.
        onChanged: () => qc.invalidateQueries({ queryKey: projectKeys.resources(projectId) }),
        onAdded: (doc) => attach.mutateAsync({ kind: 'document', id: doc.id, attach: true }).catch(() => {
            const text = t('documents_overview.project.not_filed', '"{name}" was added, but could not be put in this project. It is in your own Documents.', { name: doc.name });
            throw new ProjectRequestError(text, { serverMessage: text });
        }),
    });
}
