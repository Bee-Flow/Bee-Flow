// The list part of a project's Documents: cards with a picture, or rows, and what it says when there is nothing to list.

import { AlertTriangle, FileText, Pin } from 'lucide-react';
import EmptyState from '@/components/shared/EmptyState';
import useRelativeTime from '@/hooks/useRelativeTime';
import useTranslation from '@/hooks/useTranslation';
import DocumentCard, { CARD_GRID } from '../library/DocumentCard';
import type { LibraryLayout } from '../library/LibraryControls';
import { Menu, type MenuItem } from '@/ui/Menu';
import ProjectItemRows, { type RowItem } from '@/components/projects/frame/ProjectItemRows';
import type { ItemPin } from '@/components/projects/frame/useItemPin';
import { GhostButton, LoadingRow, Notice } from '@/components/projects/workspace/workspaceUi';
import { docTypeLabel } from '@/components/projects/workspace/content/labels';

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

/**
 * The documents and notebooks as cards with a picture of each (pages/documents/library/DocumentCard, as in
 * the library): the kind and when on the first line, the people on the second; who is looking and the
 * folder button on the picture, the pin and the unread dot under the lines.
 */
function DocumentCards({ rows, kindLabel, onOpen, menuOf, pin }: {
    rows: RowItem[]; kindLabel: (r: RowItem) => string; onOpen: (r: RowItem) => void; menuOf: (r: RowItem) => MenuItem[]; pin: ItemPin;
}) {
    const { t } = useTranslation();
    const rel = useRelativeTime();
    return (
        <ul className={CARD_GRID} data-testid="project-documents">
            {rows.map((item) => {
                const pinned = pin.isPinned(item.kind, item.id);
                return (
                    <DocumentCard key={`${item.kind}-${item.id}`} testId={`project-${item.kind}-${item.id}`} title={item.title} wrapTitle
                        row={{ id: item.id, docType: item.kind === 'notebook' ? 'notebook' : item.docType || 'document', name: item.title, updatedAt: item.at || undefined }}
                        lines={[[kindLabel(item), item.at ? rel(item.at) : ''].filter(Boolean).join(' · '), item.details.filter(Boolean).join(' · ')]}
                        onOpen={() => onOpen(item)}
                        overlay={item.trailing ? <span className="absolute left-2 top-2 flex items-center gap-1 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-surface)] px-1 shadow-[0_1px_2px_rgba(16,24,40,.12)]">{item.trailing}</span> : undefined}
                        tags={(pinned || item.unread) ? (
                            <>
                                {pinned && <Pin className="size-3.5 text-[var(--ui-text-muted)]" role="img" aria-label={t('project_home.pinned', 'Pinned for everyone')} data-testid={`project-${item.kind}-pinned-${item.id}`} />}
                                {item.unread && (
                                    <span className="size-2 rounded-full bg-[var(--ui-accent)]" data-testid={`project-${item.kind}-unread-${item.id}`}>
                                        <span className="sr-only">{t('documents.project.unread', 'Changed since you last looked')}</span>
                                    </span>
                                )}
                            </>
                        ) : undefined}
                        menu={<Menu items={menuOf(item)} label={t('project_frame.row.menu', 'Actions for {name}', { name: item.title })} />} />
                );
            })}
        </ul>
    );
}

/** Could not load, loading, nothing yet, nothing matching, or the cards or rows. */
export default function DocumentsBody({ status, total, rows, filtered, onRetry, onCreate, onOpen, menuOf, pin, layout, onClear }: {
    status: 'loading' | 'error' | 'ok'; total: number; rows: RowItem[]; filtered: boolean; onRetry: () => void;
    onCreate: (() => void) | null; onOpen: (r: RowItem) => void; menuOf: (r: RowItem) => MenuItem[]; pin: ItemPin; layout: LibraryLayout; onClear: () => void;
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
    const kindLabel = (r: RowItem) => (r.kind === 'notebook' ? t('project_home.recent.notebook', 'Notebook') : docTypeLabel(t, r.docType));
    if (layout === 'grid') return <DocumentCards rows={rows} kindLabel={kindLabel} onOpen={onOpen} menuOf={menuOf} pin={pin} />;
    return <ProjectItemRows items={rows} testId="project-documents" kindLabel={kindLabel} onOpen={onOpen} menuOf={menuOf} pin={pin} />;
}
