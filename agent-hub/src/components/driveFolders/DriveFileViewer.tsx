// A file of a connected folder, opened read-only with the chat's file viewer (DriveFileBodies.tsx): a PDF, a picture
// or a text file from its own bytes, a Word, PowerPoint or .xls file as the document converter's pages, a workbook as
// its grid. The bytes come from the drive at the moment it opens. Without a converter a Word or PowerPoint file says
// where it opens instead. Every file offers "Open in …" (the drive's own page) when the drive gave one, and Download.

import { useState } from 'react';
import { Download, ExternalLink } from 'lucide-react';
import Modal from '@/components/shared/Modal';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import type { OpenPdf } from '@/components/shared/pdf/usePdfDocument';
import { downloadDriveFile, type DriveConnection, type DriveItem } from '@/api/queries/driveFolders';
import { ConvertedBody, GridBody, OwnBytesBody } from './DriveFileBodies';
import { providerName, viewerKindOf } from './driveLook';
import { SECONDARY_ACTION } from './driveUi';
import { driveErrorText } from './driveProblemText';

const MESSAGE = 'm-0 py-10 px-4 text-center text-[13.5px] leading-relaxed text-[var(--text-secondary)]';

function ViewerActions({ connection, item }: { connection: DriveConnection; item: DriveItem }) {
    const { t, locale } = useTranslation();
    const [busy, setBusy] = useState(false);
    const download = async () => {
        setBusy(true);
        try { await downloadDriveFile(connection.id, item); } catch (err) { toast.error(driveErrorText(t, err, connection.provider, locale)); } finally { setBusy(false); }
    };
    return (
        <div className="flex flex-wrap items-stretch gap-2">
            {item.webUrl && (
                <a href={item.webUrl} target="_blank" rel="noopener noreferrer" className={SECONDARY_ACTION}>
                    <ExternalLink size={15} aria-hidden="true" />{t('documents_drives.viewer.open_in', { provider: providerName(t, connection.provider) })}
                </a>
            )}
            {item.canOpen && (
                <button type="button" className={SECONDARY_ACTION} disabled={busy} onClick={() => void download()}>
                    <Download size={15} aria-hidden="true" />{t('documents_drives.viewer.download')}
                </button>
            )}
        </div>
    );
}

interface Props {
    connection: DriveConnection;
    item: DriveItem;
    onClose: () => void;
    /** The PDF engine (tests pass a stand-in). */
    openPdf?: OpenPdf;
}

/** The file's own view: its pages, its grid or its bytes, or where it opens instead. */
export function DriveFileBody({ connection, item, openPdf }: Omit<Props, 'onClose'>) {
    const { t } = useTranslation();
    const kind = item.canOpen ? viewerKindOf(item) : null;
    if (kind === 'pages') return <ConvertedBody connection={connection} item={item} openPdf={openPdf} />;
    if (kind === 'grid') return <GridBody connection={connection} item={item} />;
    if (kind) return <OwnBytesBody connection={connection} item={item} openPdf={openPdf} kind={kind} />;
    return <p className={MESSAGE}>{t('documents_drives.viewer.cannot_open', { provider: providerName(t, connection.provider) })}</p>;
}

export default function DriveFileViewer({ connection, item, onClose, openPdf }: Props) {
    const { t } = useTranslation();
    const footer = (
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <ViewerActions connection={connection} item={item} />
            <button type="button" className={SECONDARY_ACTION} onClick={onClose}>{t('documents_drives.close')}</button>
        </div>
    );
    return (
        <Modal open onClose={onClose} size="xl" title={<span className="block break-words">{item.name}</span>} footer={footer}>
            <DriveFileBody connection={connection} item={item} openPdf={openPdf} />
        </Modal>
    );
}
