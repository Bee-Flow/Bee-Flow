// Over a notebook that is in the archive: it is only read there, and this is the way back.

import useTranslation from '@/hooks/useTranslation';
import useDocumentDialogs from '../../library/useDocumentDialogs';
import type { NotebookDetailData } from '../notebookQueries';
import NotebookNotice from './NotebookNotice';

export default function ArchivedNotice({ notebook, me, onRestored }: { notebook: NotebookDetailData['notebook']; me: string | null; onRestored: () => void }) {
    const { t } = useTranslation();
    const { acts, busy } = useDocumentDialogs({ me, onChanged: onRestored });
    return (
        <NotebookNotice notice={{
            kind: 'info',
            message: t('documents_editor.notebook.archived', 'This notebook is in the archive. You can read it; restore it to change it.'),
            action: { label: t('doc_redesign.row.restore', 'Restore'), onClick: () => { if (!busy) acts.restore({ id: notebook.id, name: notebook.name, docType: 'notebook', projectId: notebook.projectId }); } },
        }} />
    );
}
