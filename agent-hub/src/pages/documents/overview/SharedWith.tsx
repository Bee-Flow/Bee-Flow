// "Shared with colleagues" on a document the reader shares: it names them (a tooltip, read once the pointer or the
// focus reaches it, from the share dialog's own answer) and a click opens Share, where they are changed.
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Tooltip } from '@/ui/Tooltip';
import { cx, FOCUS_RING } from '@/ui/cx';
import type { LibraryRow } from '../documentQueries';
import { recipientNames, useDocumentSharing, useSharingDirectory } from '../library/sharingQueries';

type Row = Pick<LibraryRow, 'id' | 'docType' | 'userId' | 'projectId' | 'audience' | 'visibility'>;

/** Whether the reader shares this document of their own (a project's documents are the project's). */
export const sharedByReader = (row: Row, me: string | null): boolean =>
    !!me && row.userId === me && !row.projectId && (row.audience === 'restricted' || row.audience === 'organisation' || row.visibility === 'team');

/** The tooltip's words: the names once known, the office for an office-wide share, else the label itself. */
function useSharedWords(row: Row, label: string, wanted: boolean): string {
    const { t } = useTranslation();
    const restricted = row.audience === 'restricted';
    const sharing = useDocumentSharing(row, wanted && restricted);
    const directory = useSharingDirectory(row, wanted && restricted);
    if (row.audience === 'organisation') return t('documents_overview.shared_with_office', 'Shared with the whole office. Click to change.');
    const names = recipientNames(sharing.data, directory.data);
    return names.length ? t('documents_overview.shared_with_names', 'Shared with {names}. Click to change.', { names: names.join(', ') }) : label;
}

export default function SharedWith({ row, label, onShare, className, side = 'top' }: {
    row: Row; label: string; onShare: (row: Row) => void; className?: string; side?: 'top' | 'bottom';
}) {
    const [wanted, setWanted] = useState(false);
    const words = useSharedWords(row, label, wanted);
    return (
        <Tooltip content={words} side={side}>
            <button type="button" onPointerEnter={() => setWanted(true)} onFocus={() => setWanted(true)}
                onClick={(e) => { e.stopPropagation(); onShare(row); }} data-testid="shared-with"
                className={cx('relative z-10 min-w-0 truncate rounded-[var(--ui-radius-sm)] text-left underline decoration-dotted underline-offset-2 hover:text-[var(--ui-text)]', FOCUS_RING, className)}>
                {label}
            </button>
        </Tooltip>
    );
}
