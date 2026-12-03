import { MiddleName } from '@/components/files/fileParts';
import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, FileText } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import useNearScreen from '@/hooks/useNearScreen';
import { useChatFilePdf, type ChatFilePdfTarget, type LoadChatFilePdf } from '@/api/queries/chatFilePdf';
import ViewerPage from '../../shared/pdf/ViewerPage';
import { usePdfDocument, type OpenPdf } from '../../shared/pdf/usePdfDocument';
import { useElementSize } from '../../shared/pdf/useElementSize';
import { storageKeyOfUrl } from '../sideFile/fileVersions';
import { openFileBeside, useShownFile } from '../sideFile/sideFileEvents';
import { chatFileDownloadPath } from './chatFileDownload';
import { CARD_ACTION, fileSize, pageCountOf, type GeneratedFile } from './FileCard';
import { resolveUrl } from './messageItemHelpers';
import PdfCheckLine from './PdfCheckLine';
import { useReached, useSlideKeys } from './useCardSteps';

/**
 * The card of a PDF the chat made (document_download format "pdf"): the first page on top, previous/next and
 * "1 / 2" over it, the name, the pages and what it was made from under it, Open (the panel beside the chat) and
 * Download, and the check against the original. The PDF is what the card's Download gives (api/queries/chatFilePdf.ts),
 * asked for only once the card comes near the screen or someone reaches for it, and drawn with the lazy pdf.js
 * engine. A PDF that cannot be shown keeps its card: the actions and the check still work.
 */
interface PdfPagesCardProps {
    file: GeneratedFile;
    /** Where the bytes come from, and what opens them: replaceable for a test. */
    loadPdf?: LoadChatFilePdf;
    openPdf?: OpenPdf;
}

const ARROW = 'flex size-8 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition hover:bg-black/75 disabled:opacity-0 focus-visible:outline-2 focus-visible:outline-white';

function PageControls({ index, count, onStep, t }: { index: number; count: number; onStep: (to: number) => void; t: TranslateFn }) {
    if (count < 1) return null;
    return (
        <>
            {count > 1 && (
                <>
                    <button type="button" onClick={() => onStep(index - 1)} disabled={index === 0} aria-label={t('chat_pdf_card.previous_page', 'Previous page')}
                        className={`${ARROW} absolute left-2 top-1/2 -translate-y-1/2`}>
                        <ChevronLeft size={16} aria-hidden="true" />
                    </button>
                    <button type="button" onClick={() => onStep(index + 1)} disabled={index === count - 1} aria-label={t('chat_pdf_card.next_page', 'Next page')}
                        className={`${ARROW} absolute right-2 top-1/2 -translate-y-1/2`}>
                        <ChevronRight size={16} aria-hidden="true" />
                    </button>
                </>
            )}
            <span className="absolute bottom-2 right-2 rounded-md bg-black/55 px-1.5 py-0.5 text-[11px] tabular-nums text-white" aria-live="polite">
                {t('chat_pdf_card.page_of', '{page} / {count}', { page: index + 1, count })}
            </span>
        </>
    );
}

/** "2 pages · 84 KB · Made from Offerte.pdf". */
function pdfMeta(file: GeneratedFile, pages: number, t: TranslateFn): string {
    return [
        pages > 1 ? t('chat_pdf_card.pages', '{count} pages', { count: pages }) : pages === 1 ? t('chat_pdf_card.one_page', '1 page') : null,
        fileSize(file.size as number) || null,
        file.basedOn?.name ? t('chat_pdf_card.made_from', 'Made from {name}', { name: file.basedOn.name }) : null,
    ].filter(Boolean).join(' · ');
}

/** The name the panel beside the chat knows the PDF by, and the version this card is. */
const besideOf = (file: GeneratedFile) => ({ name: file.officeOf?.name || file.name || '', version: file.officeOf?.version ?? null });

/** What the card's Open does: the PDF beside the chat, or in a new tab when there is no panel to take it. */
function openPdfFile(file: GeneratedFile): void {
    const url = resolveUrl(chatFileDownloadPath(file));
    if (!openFileBeside(besideOf(file)) && url) window.open(url, '_blank', 'noopener');
}

function PdfActions({ file, t }: { file: GeneratedFile; t: TranslateFn }) {
    const shown = useShownFile();
    const beside = besideOf(file);
    const url = resolveUrl(chatFileDownloadPath(file));
    const isShown = !!shown && !!beside.name && shown.toLowerCase() === beside.name.toLowerCase();
    const open = () => openPdfFile(file);
    return (
        <div className="flex items-center gap-1.5 shrink-0">
            {isShown
                ? <span className="text-xs text-[var(--text-secondary)]" data-testid="pdf-card-shown">{t('chat_file_steps.shown_right', 'Open on the right')}</span>
                : (
                    <button type="button" onClick={open} aria-label={t('chat_pdf_card.open_label', 'Open {name} beside the chat', { name: beside.name })}
                        className={CARD_ACTION} data-testid="pdf-card-open">
                        {t('chat_pdf_card.open', 'Open')}
                    </button>
                )}
            {url && (
                <a href={url} download={file.name || true} className={CARD_ACTION} data-testid="pdf-card-download">
                    {t('chat_pdf_card.download', 'Download')}
                </a>
            )}
        </div>
    );
}

/**
 * Where a card's PDF comes from: a version of a library file (a PDF from Documents put into the chat), or the stored
 * PDF the chat made; null when the card names neither.
 */
function pdfTarget(file: GeneratedFile): ChatFilePdfTarget | null {
    const library = file.officeOf?.library?.documentId;
    const version = file.officeOf?.version;
    if (library && typeof version === 'number') return { documentId: library, libraryVersion: version };
    const key = storageKeyOfUrl(file.url);
    return file.documentId && key ? { documentId: file.documentId, key, name: file.name, built: file.builtVersion } : null;
}

/** The PDF of a card, once wanted, opened with pdf.js; `broken` when it cannot be shown. */
function usePdfPages(file: GeneratedFile, wanted: boolean, loadPdf?: LoadChatFilePdf, openPdf?: OpenPdf) {
    const target = wanted ? pdfTarget(file) : null;
    const pdf = useChatFilePdf(target, loadPdf);
    const doc = usePdfDocument(pdf.data ?? null, openPdf);
    const [failed, setFailed] = useState(false);
    return { doc: doc.doc, count: doc.doc?.numPages ?? 0, broken: failed || pdf.isError || doc.status === 'error', onRenderError: () => setFailed(true) };
}

/**
 * The page area: the page with its controls, a quiet placeholder while it loads, or a line when it cannot be shown.
 * Over the page lies a button that does what the card's Open does; the arrows and the counter come after it, on top,
 * so they only page.
 */
function PageArea({ file, pages, index, onStep, t }: { file: GeneratedFile; pages: ReturnType<typeof usePdfPages>; index: number; onStep: (to: number) => void; t: TranslateFn }) {
    const [aspect, setAspect] = useState(Math.SQRT2);
    const [box, setBox] = useElementSize();
    let page;
    if (pages.broken) page = <p className="p-4 text-xs text-[var(--text-secondary)]" data-testid="pdf-card-no-preview">{t('chat_pdf_card.no_preview', 'The pages cannot be shown here. You can still open or download the PDF.')}</p>;
    else if (pages.doc) {
        page = (
            <>
                {box.w > 0 && (
                    <ViewerPage doc={pages.doc} pageNumber={index + 1} width={box.w} height={box.w * aspect} rotation={0} textLayer={false} root={null}
                        onAspect={(_n, a) => setAspect(a)} onError={pages.onRenderError} />
                )}
                <button type="button" onClick={() => openPdfFile(file)} className="absolute inset-0 cursor-pointer" data-testid="pdf-card-preview"
                    aria-label={t('chat_pdf_card.open_label', 'Open {name} beside the chat', { name: besideOf(file).name })} />
                <PageControls index={index} count={pages.count} onStep={onStep} t={t} />
            </>
        );
    } else page = <div data-testid="pdf-skeleton" aria-label={t('chat_pdf_card.loading', 'Loading the pages…')} className="aspect-[210/297] w-full animate-pulse bg-[var(--bg-secondary)] motion-reduce:animate-none" />;
    return <div ref={setBox} className="relative w-full overflow-hidden bg-[var(--bg-secondary)]">{page}</div>;
}

export default function PdfPagesCard({ file, loadPdf, openPdf }: PdfPagesCardProps) {
    const { t } = useTranslation();
    const ref = useRef<HTMLDivElement | null>(null);
    const near = useNearScreen(ref);
    const reached = useReached(ref);
    const pages = usePdfPages(file, near || reached, loadPdf, openPdf);
    const [index, setIndex] = useState(0);
    const step = (to: number) => setIndex(Math.max(0, Math.min(pages.count - 1, to)));
    useSlideKeys(ref, pages.count > 1, index, pages.count, step);
    const name = file.name || t('chat.files.file', 'File');
    return (
        <div ref={ref} role="group" aria-label={name} data-testid="pdf-card"
            className="max-w-sm overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-tertiary)]">
            <PageArea file={file} pages={pages} index={index} onStep={step} t={t} />
            <div className="flex items-center gap-3 px-3 py-2.5">
                <FileText size={18} aria-hidden="true" className="shrink-0 text-[var(--text-secondary)]" />
                <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium" title={file.name}><MiddleName name={name} /></div>
                    <div className="truncate text-[11px] text-[var(--text-secondary)]">{pdfMeta(file, pages.count || pageCountOf(file.pages), t)}</div>
                </div>
                <PdfActions file={file} t={t} />
            </div>
            <PdfCheckLine check={file.check} />
        </div>
    );
}
