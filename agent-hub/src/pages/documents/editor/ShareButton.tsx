// "Share" in the header of an open document, as in any office suite: the
// owner opens the same sharing dialog the library row has. Its tooltip says
// who can open the document now.

import { Share2 } from 'lucide-react';
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { StudioDocument } from '../documentQueries';
import DocumentSharingDialog from '../library/DocumentSharingDialog';
import { TOOL_BUTTON } from './ui';

export interface ShareButtonProps {
    doc: Pick<StudioDocument, 'id' | 'name' | 'docType' | 'userId' | 'sharing'>;
    /** Only the owner changes who has access (as in the library). */
    currentUserId: string | null;
}

export default function ShareButton({ doc, currentUserId }: ShareButtonProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    if (!currentUserId || doc.userId !== currentUserId) return null;
    const audience = doc.sharing?.audience || 'private';
    const now = audience === 'organisation' ? t('doc_members.share_state_organisation', 'Everyone in your organisation can open it')
        : audience === 'restricted' ? t('doc_members.share_state_restricted', 'Shared with some people')
            : t('doc_members.share_state_private', 'Private: only you can open it');
    return (
        <>
            <button type="button" className={TOOL_BUTTON} onClick={() => setOpen(true)} title={now} data-testid="document-share">
                <Share2 size={14} aria-hidden="true" />{t('doc_members.share', 'Share')}
            </button>
            {open && <DocumentSharingDialog row={{ id: doc.id, name: doc.name, docType: doc.docType, userId: doc.userId }} onClose={() => setOpen(false)} />}
        </>
    );
}
