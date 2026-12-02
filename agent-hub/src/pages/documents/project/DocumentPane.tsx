// One document of a project, opened in place.

import { useQueryClient } from '@tanstack/react-query';
import { Suspense } from 'react';
import { projectKeys } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { lazy } from '@/utils/lazyWithReload';
import { useMarkSeenWhenOpen, useProjectUnread } from '@/components/projects/workspace/useProjectUnread';
import { LoadingRow } from '@/components/projects/workspace/workspaceUi';
import { useMovedAway } from './useMovedAway';
import { useDocumentView } from '../documentQueries';
import { DocumentPlaceProvider } from '../editor/documentPlace';
import type { ContentTabProps } from '@/components/projects/workspace/content/types';

const DocumentEditor = lazy(() => import('../DocumentEditor'));

/** One document, full width, with its own Back; marked seen once it has been open a moment. */
export default function DocumentPane({ projectId, documentId, onBack, currentUser }: { projectId: string; documentId: string; onBack: () => void; currentUser: ContentTabProps['currentUser'] }) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const unread = useProjectUnread(projectId);
    useMarkSeenWhenOpen(unread, { type: 'document', id: documentId });
    const view = useDocumentView(documentId);
    useMovedAway('document', documentId, projectId, view.isFetchedAfterMount ? view.data?.document?.projectId : undefined);
    const refresh = () => { qc.invalidateQueries({ queryKey: projectKeys.resources(projectId) }); };
    return (
        <div className="h-full min-h-0" data-testid="project-document-pane">
            <Suspense fallback={<LoadingRow centered label={t('project_content.document_loading', 'Opening the document…')} />}>
                <DocumentPlaceProvider value="project"><DocumentEditor
                    key={documentId}
                    documentId={documentId}
                    variant="page"
                    onBack={() => { refresh(); onBack(); }}
                    onRenamed={refresh}
                    currentUser={currentUser ? { id: currentUser.id, name: currentUser.name } : null}
                /></DocumentPlaceProvider>
            </Suspense>
        </div>
    );
}
