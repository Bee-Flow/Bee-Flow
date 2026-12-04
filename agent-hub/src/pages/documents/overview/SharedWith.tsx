// "Shared with colleagues" on a document the reader shares, read from the share dialog's own answer: one colleague by
// name, more by their count, named in the tooltip with what they may do; a click opens Share, where they are changed.
import useTranslation from '@/hooks/useTranslation';
import { Tooltip } from '@/ui/Tooltip';
import { cx, FOCUS_RING } from '@/ui/cx';
import type { LibraryRow } from '../documentQueries';
import { recipientNames, useDocumentSharing, useSharingDirectory } from '../library/sharingQueries';

type Row = Pick<LibraryRow, 'id' | 'docType' | 'userId' | 'projectId' | 'audience' | 'visibility'>;

/** Whether the reader shares this document of their own (a project's documents are the project's). */
export const sharedByReader = (row: Row, me: string | null): boolean =>
    !!me && row.userId === me && !row.projectId && (row.audience === 'restricted' || row.audience === 'organisation' || row.visibility === 'team');

/** The label and the tooltip: one colleague by name (the tooltip says what they may do), more by their count. */
function useSharedWords(row: Row, label: string): { shown: string; tip: string } {
    const { t } = useTranslation();
    const restricted = row.audience === 'restricted';
    const sharing = useDocumentSharing(row, restricted).data;
    const directory = useSharingDirectory(row, restricted).data;
    if (row.audience === 'organisation') return { shown: label, tip: t('documents_overview.shared_with_office', 'Shared with the whole office. Click to change.') };
    const names = recipientNames(sharing, directory);
    const count = sharing ? sharing.sharedUserIds.length + sharing.sharedGroups.length : 0;
    const shown = names.length === 1 && count === 1
        ? t('documents_overview.where.shared_with_one', 'Shared with {name}', { name: names[0] as string })
        : count > 1 ? t('documents_overview.where.shared_with_count', 'Shared with {count} colleagues', { count }) : label;
    if (!names.length) return { shown, tip: label };
    const who = names.join(', ');
    if (sharing?.access === 'view') return { shown, tip: t('documents_overview.shared_with_read', 'Shared with {names}, to read. Click to change.', { names: who }) };
    if (sharing?.access === 'edit') return { shown, tip: t('documents_overview.shared_with_edit', 'Shared with {names}, to edit. Click to change.', { names: who }) };
    return { shown, tip: t('documents_overview.shared_with_names', 'Shared with {names}. Click to change.', { names: who }) };
}

export default function SharedWith({ row, label, onShare, className, side = 'top' }: {
    row: Row; label: string; onShare: (row: Row) => void; className?: string; side?: 'top' | 'bottom';
}) {
    const words = useSharedWords(row, label);
    return (
        <Tooltip content={words.tip} side={side}>
            <button type="button"
                onClick={(e) => { e.stopPropagation(); onShare(row); }} data-testid="shared-with"
                className={cx('relative z-10 min-w-0 truncate rounded-[var(--ui-radius-sm)] text-left underline decoration-dotted underline-offset-2 hover:text-[var(--ui-text)]', FOCUS_RING, className)}>
                {words.shown}
            </button>
        </Tooltip>
    );
}
