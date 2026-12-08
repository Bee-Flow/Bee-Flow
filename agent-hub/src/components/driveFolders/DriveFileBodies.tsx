// What the viewer of a connected folder's file shows, read-only, with the pieces of the chat's file panel: the pages
// (pdf.js, FilePages) for a PDF and for the document converter's PDF of a Word, PowerPoint or .xls file, the grid
// (SheetPanel) for a workbook, a picture, or the text. Nothing on the pages or in the grid can be selected here. "No
// preview" is said only when this server makes none of the file; a refusal from the drive says why (DriveProblemNote).

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import useTranslation from '@/hooks/useTranslation';
import FilePages from '@/components/chat/sideFile/FilePages';
import { Preparing } from '@/components/chat/sideFile/SideFileView';
import SheetPanel, { type GridFailure } from '@/components/chat/sideFile/grid/SheetPanel';
import type { OpenPdf } from '@/components/shared/pdf/usePdfDocument';
import { driveGridSource, driveProblemOf, useDriveFile, useDriveOfficePreview, type DriveConnection, type DriveItem } from '@/api/queries/driveFolders';
import DriveProblemNote from './DriveProblemNote';
import { providerName, typeLabel } from './driveLook';

const MESSAGE = 'm-0 py-10 px-4 text-center text-[13.5px] leading-relaxed text-[var(--text-secondary)]';
/** The pages and the grid fill a fixed share of the screen, as they fill the chat's panel. */
const STAGE = 'flex h-[min(70vh,52rem)] max-sm:h-[52dvh] min-h-[16rem] flex-col overflow-hidden rounded-lg border border-[var(--border-default)]';
const NOTHING: readonly never[] = [];
const ignore = () => {};

interface BodyProps { connection: DriveConnection; item: DriveItem; openPdf?: OpenPdf }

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

/** "There is no preview of Word files on this server: open it in OneDrive or download it." */
function NoPreview({ connection, item }: { connection: DriveConnection; item: DriveItem }) {
    const { t } = useTranslation();
    return <p className={MESSAGE}>{t('documents_drives.viewer.office', { type: typeLabel(t, item), provider: providerName(t, connection.provider) })}</p>;
}

function Pages({ blob, item, openPdf, failed }: { blob: Blob; item: DriveItem; openPdf?: OpenPdf; failed: ReactNode }) {
    const { t } = useTranslation();
    const words = item.name.toLowerCase().endsWith('.docx');
    return (
        <div className={STAGE}>
            <FilePages blob={blob} openPdf={openPdf} mode={words ? 'words' : 'pdf'} map={null} selectable={false} selected={NOTHING} flash={NOTHING}
                onSelect={ignore} onAsk={ignore} floatingAsk={false} failedView={failed} label={t('chat_file_panel.pages_label', 'Pages of {name}', { name: item.name })} />
        </div>
    );
}

/** A PDF, a picture or a text file, from the file's own bytes. */
export function OwnBytesBody({ connection, item, openPdf, kind }: BodyProps & { kind: 'pdf' | 'image' | 'text' }) {
    const { t } = useTranslation();
    const file = useDriveFile(connection.id, item, true);
    const url = useObjectUrl(file.data);
    if (file.isPending) return <p role="status" className={MESSAGE}>{t('documents_drives.viewer.loading')}</p>;
    if (file.isError) return <DriveProblemNote error={file.error} provider={connection.provider} at={file.errorUpdatedAt} onRetry={() => void file.refetch()} />;
    if (kind === 'image' && url) return <img src={url} alt={item.name} className="mx-auto block max-h-[65vh] max-w-full rounded-lg border border-[var(--border-default)] object-contain" />;
    if (kind === 'text') return <TextBody blob={file.data} />;
    return <Pages blob={file.data} item={item} openPdf={openPdf} failed={<p className={MESSAGE}>{t('documents_drives.viewer.pdf_fallback')}</p>} />;
}

/** A Word, PowerPoint or .xls file as the converter's pages; without a converter, where it opens instead. */
export function ConvertedBody({ connection, item, openPdf }: BodyProps) {
    const { t } = useTranslation();
    const preview = useDriveOfficePreview(connection.id, item, true);
    const answer = preview.data;
    if (preview.isError) return <DriveProblemNote error={preview.error} provider={connection.provider} at={preview.errorUpdatedAt} onRetry={() => void preview.refetch()} />;
    if (!answer || answer.kind === 'waiting') return <div className={STAGE}><Preparing shownKey={item.ref} /></div>;
    if (answer.kind === 'unavailable') return <NoPreview connection={connection} item={item} />;
    return <Pages blob={answer.blob} item={item} openPdf={openPdf} failed={<p className={MESSAGE}>{t('documents_drives.viewer.pdf_fallback')}</p>} />;
}

/**
 * A workbook in the chat's grid, a window of rows at a time. It needs no converter: a refusal from the drive says why
 * (with a retry), a workbook that cannot be read says where it opens instead.
 */
export function GridBody({ connection, item }: BodyProps) {
    const { t } = useTranslation();
    const [sheet, setSheet] = useState('');
    const source = useMemo(() => driveGridSource(connection.id, item), [connection.id, item]);
    const failed = ({ error, at, retry }: GridFailure) => (driveProblemOf(error).code?.startsWith('drive_')
        ? <DriveProblemNote error={error} provider={connection.provider} at={at} onRetry={retry} />
        : <p className={MESSAGE}>{t('documents_drives.viewer.cannot_open', { provider: providerName(t, connection.provider) })}</p>);
    return (
        <div className={STAGE}>
            <SheetPanel fileKey="" source={source} sheet={sheet} onSheet={setSheet} selected={NOTHING} flash={NOTHING} selectable={false}
                onSelect={ignore} onAsk={ignore} floatingAsk={false}
                loadingView={<Preparing shownKey={item.ref} />}
                unavailableView={<NoPreview connection={connection} item={item} />}
                failedView={failed} />
        </div>
    );
}
