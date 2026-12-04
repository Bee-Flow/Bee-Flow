// The list part of a project's Documents: the Documents overview's own rows or cards (ProjectLibraryList), and what it
// says when there is nothing to list.

import { AlertTriangle, FileText } from 'lucide-react';
import EmptyState from '@/components/shared/EmptyState';
import useTranslation from '@/hooks/useTranslation';
import type { OverviewLayout } from '../overview/useOverviewFilters';
import type { MenuItem } from '@/ui/Menu';
import type { RowItem } from '@/components/projects/frame/ProjectItemRows';
import type { ItemPin } from '@/components/projects/frame/useItemPin';
import { GhostButton, LoadingRow, Notice } from '@/components/projects/workspace/workspaceUi';
import ProjectLibraryList, { type ProjectLibraryListProps } from './ProjectLibraryList';

function DocumentsEmpty({ onCreate }: { onCreate: (() => void) | null }) {
    const { t } = useTranslation();
    return (
        <EmptyState
            icon={<FileText className="w-10 h-10" />}
            title={t('project_content.documents_empty_title', 'No documents yet')}
            description={t('project_frame.documents.empty', 'Write proposals, reports and calculations together. Everyone in the project can read them; editors can change them.')}
            action={onCreate ? { label: t('project_content.documents_new', 'New document'), onClick: onCreate } : undefined}
        />
    );
}

/** Could not load, loading, nothing yet, nothing matching, or the cards or rows. */
export default function DocumentsBody({ status, total, rows, filtered, onRetry, onCreate, onOpen, menuOf, pin, layout, onClear, list }: {
    status: 'loading' | 'error' | 'ok'; total: number; rows: RowItem[]; filtered: boolean; onRetry: () => void;
    onCreate: (() => void) | null; onOpen: (r: RowItem) => void; menuOf: (r: RowItem) => MenuItem[]; pin: ItemPin; layout: OverviewLayout; onClear: () => void;
    /** The project, its items and the reader, for the rows (ProjectLibraryList). */
    list: Pick<ProjectLibraryListProps, 'projectId' | 'me' | 'documents' | 'notebooks' | 'onOpenSub'>;
}) {
    const { t } = useTranslation();
    if (status === 'error') return <Notice tone="error" role="alert" icon={AlertTriangle} action={<GhostButton onClick={onRetry}>{t('project_content.retry', 'Try again')}</GhostButton>}>{t('project_content.documents_error', 'The documents of this project could not be loaded.')}</Notice>;
    if (status === 'loading') return <LoadingRow label={t('project_home.loading', 'Loading…')} />;
    if (total === 0) return <DocumentsEmpty onCreate={onCreate} />;
    if (rows.length === 0 && filtered) {
        return (
            <p className="m-0 flex flex-wrap items-center gap-3 text-sm text-[var(--text-tertiary)]">
                {t('documents.library.no_matches', 'Nothing matches these filters.')}
                <GhostButton onClick={onClear}>{t('documents_library.filter.clear', 'Show everything')}</GhostButton>
            </p>
        );
    }
    if (rows.length === 0) return <p className="m-0 text-sm text-[var(--text-tertiary)]">{t('documents.folder_empty', 'This folder has no documents yet.')}</p>;
    return <ProjectLibraryList {...list} rows={rows} menuOf={menuOf} onOpen={onOpen} layout={layout} pin={pin} />;
}
