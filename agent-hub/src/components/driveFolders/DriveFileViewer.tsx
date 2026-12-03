// A file of a connected folder, opened read-only. PDF, pictures and text show here (the bytes come from the drive at
// the moment it opens, through Bee Flow's own file route); Word, Excel and PowerPoint open in OneDrive or Nextcloud,
// or download. Every file offers "Open in …" (the drive's own page) when the drive gave one.

import { Suspense, useEffect, useMemo, useState } from 'react';
import { Download, ExternalLink } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import Modal from '@/components/shared/Modal';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { lazy } from '@/utils/lazyWithReload';
import { downloadDriveFile, useDriveFile, type DriveConnection, type DriveItem } from '@/api/queries/driveFolders';
import DriveProblemNote from './DriveProblemNote';
import { familyOf, providerName, typeLabel, viewerKindOf } from './driveLook';
import { SECONDARY_ACTION } from './driveUi';

const PdfViewer = lazy(() => import('@/components/admin/Studio/AppStudio/runtime/components/pdfViewer/PdfViewer'));

const MESSAGE = 'm-0 py-10 px-4 text-center text-[13.5px] leading-relaxed text-[var(--text-secondary)]';

/** An object URL for a blob, revoked when the blob changes or the viewer closes. */
function useObjectUrl(blob: Blob | undefined): string | null {
    const url = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
    useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
    return url;
}

function TextBody({ blob }: { blob: Blob }) {
    const text = useQuery({ queryKey: ['drive-folders', 'text', blob], queryFn: () => blob.text(), staleTime: Infinity, gcTime: 0 });
    return <pre className="m-0 max-h-[65vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] p-3 text-[12.5px] leading-relaxed text-[var(--text-primary)]">{text.data ?? ''}</pre>;
}

function ShownBody({ connection, item }: { connection: DriveConnection; item: DriveItem }) {
    const { t } = useTranslation();
    const kind = viewerKindOf(item);
    const file = useDriveFile(connection.id, item, true);
    const url = useObjectUrl(file.data);
    if (file.isPending) return <p role="status" className={MESSAGE}>{t('documents_drives.viewer.loading')}</p>;
    if (file.isError) return <DriveProblemNote error={file.error} provider={connection.provider} at={file.errorUpdatedAt} onRetry={() => void file.refetch()} />;
    if (kind === 'image' && url) return <img src={url} alt={item.name} className="mx-auto block max-h-[65vh] max-w-full rounded-lg border border-[var(--border-default)] object-contain" />;
    if (kind === 'text') return <TextBody blob={file.data} />;
    return (
        <Suspense fallback={<p role="status" className={MESSAGE}>{t('documents_drives.viewer.loading')}</p>}>
            <PdfViewer blob={file.data} name={item.name} downloadUrl={null} textLayer={false} boxed={false}
                fallback={<p className={MESSAGE}>{t('documents_drives.viewer.pdf_fallback')}</p>} />
        </Suspense>
    );
}

function NotShownBody({ connection, item }: { connection: DriveConnection; item: DriveItem }) {
    const { t } = useTranslation();
    const provider = providerName(t, connection.provider);
    const office = ['word', 'excel', 'ppt'].includes(familyOf(item));
    return <p className={MESSAGE}>{office && item.canOpen ? t('documents_drives.viewer.office', { type: typeLabel(t, item), provider }) : t('documents_drives.viewer.cannot_open', { provider })}</p>;
}

function ViewerActions({ connection, item }: { connection: DriveConnection; item: DriveItem }) {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const download = async () => {
        setBusy(true);
        try { await downloadDriveFile(connection.id, item); } catch (err) { toast.error(err instanceof Error ? err.message : undefined); } finally { setBusy(false); }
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

export default function DriveFileViewer({ connection, item, onClose }: { connection: DriveConnection; item: DriveItem; onClose: () => void }) {
    const { t } = useTranslation();
    const shows = item.canOpen && viewerKindOf(item) !== null;
    const footer = (
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <ViewerActions connection={connection} item={item} />
            <button type="button" className={SECONDARY_ACTION} onClick={onClose}>{t('documents_drives.close')}</button>
        </div>
    );
    return (
        <Modal open onClose={onClose} size="xl" title={<span className="block break-words">{item.name}</span>} footer={footer}>
            {shows ? <ShownBody connection={connection} item={item} /> : <NotShownBody connection={connection} item={item} />}
        </Modal>
    );
}
