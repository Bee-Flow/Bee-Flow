// The top bar of the file panel: the file's coloured type glyph and name, ‹ Version N of M › (the label opens every
// version when the chat knows more than one), Download and close; as a layer over the chat also "Back to the chat".
// The name is the panel's heading: the focus goes there when a person opens the panel.
// Every version is said the same way ("Version 1 of 3", the newest and the person's upload too); a file with one
// version has no version control. The file a rebuilt file was made from is "Original: <its name>", one step before
// the first version (fileVersions.ts). The name is the one the file goes by now.
// The arrows never become `disabled`: a disabled control drops the focus, and the person stepping back to the
// first version would land at the top of the page. At an end they say so (aria-disabled), do nothing and leave the
// Tab order. The bar's controls draw their focus ring inside, as the bar sits at the panel's top edge.
import { ArrowLeft, ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { toast } from '@/components/shared/Toast';
import { FOCUS_RING_INSET } from '@/ui/cx';
import type { VersionStep } from './fileVersions';
import PanelVersionLabel from '../sources/PanelVersionLabel';
import { FileKindMark, fileKindOf, type FileKind } from '@/components/files/fileParts';

interface FileVersionBarProps {
    name: string;
    /** The version numbers, oldest first. */
    versions: number[];
    shown: number | null;
    onStep: (version: number) => void;
    downloadUrl: string | null;
    /** Download made on request (a document exported in its format), where there is no URL to link to. */
    onDownload?: (() => void) | null;
    onClose: () => void;
    /** False when there is nothing to show (no preview here): no arrows, only the version. */
    stepping?: boolean;
    /** What each version is (fileVersions.ts fileVersionsOf), oldest first; without it the bar shows numbers only. */
    steps?: readonly VersionStep[];
    /** The panel lies over the chat: a way back to it (the selection stays). */
    onBack?: (() => void) | null;
    headingRef?: Ref<HTMLHeadingElement>;
    headingId?: string;
    /** An older version's banner: drawn under the bar, reached with Tab right after the version arrows. */
    banner?: ReactNode;
    /** The type's glyph where the name does not say it (a Bee Flow document); else read from the name. */
    kind?: FileKind;
}

type T = ReturnType<typeof useTranslation>['t'];

const iconButton = `p-1.5 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] aria-disabled:[&>svg]:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:cursor-default ${FOCUS_RING_INSET}`;

function StepButton({ to, label, onStep, children, testId }: { to: number | undefined; label: string; onStep: (version: number) => void; children: React.ReactNode; testId?: string }) {
    const off = to === undefined;
    return (
        <button type="button" className={iconButton} aria-disabled={off || undefined} tabIndex={off ? -1 : undefined} onClick={() => { if (!off) onStep(to); }} aria-label={label} title={label} data-testid={testId}>
            {children}
        </button>
    );
}


/** The banner's words for an older version: the original by its name, any other version by its number. */
export function olderVersionText(step: VersionStep | null | undefined, version: number, t: T): string {
    if (step?.origin === 'source') return t('chat_file_versions.source_banner', 'You are looking at the original this file was made from. It is another file, so it cannot be restored here.');
    if (step?.origin === 'upload') return t('chat_file_versions.original_banner', 'You are looking at the original.');
    return t('chat_file_viewer.older_banner', 'You are looking at version {version}.', { version });
}

/** "Version 2 of 3" for every numbered version of a whole line, "Version 6" when the line starts later; "Original: Offer.pdf" for a rebuilt file's source; nothing for one version. */
function versionLabel(versions: number[], shown: number | null, step: VersionStep | undefined, t: T): string | null {
    if (shown === null || versions.length < 2) return null;
    if (step?.origin === 'source') return t('chat_file_versions.original_of', 'Original: {name}', { name: step.name });
    // The source of a rebuilt file is version 0: it is not one of the file's own versions.
    const own = versions.filter((v) => v > 0);
    // "of N" only where all N versions are here: a reader's copy of a Documents file goes on from that file's number
    // (4, 5, 6), and "6 of 6" beside a list of three disagreed with the card's "3 versions".
    const whole = own.length > 1 && own[own.length - 1] === own.length;
    return whole
        ? t('chat_file_viewer.version_of', 'Version {version} of {count}', { version: shown, count: own.length })
        : t('chat_file_viewer.version', 'Version {version}', { version: shown });
}

/** What Download says and what confirms a download: the version on screen, or the original by that word. */
function downloadWords(name: string, shown: number | null, step: VersionStep | undefined, t: T) {
    if (shown === null) return { download: t('chat_file_viewer.download', 'Download'), downloading: t('chat_file_panel.downloading', 'Downloading {name}', { name }) };
    if (step?.origin) {
        return {
            download: t('chat_file_panel.download_original', 'Download the original'),
            downloading: t('chat_file_panel.downloading_original', 'Downloading the original: {name}', { name }),
        };
    }
    return {
        download: t('chat_file_panel.download_version', 'Download version {version}', { version: shown }),
        downloading: t('chat_file_panel.downloading_version', 'Downloading version {version} of {name}', { version: shown, name }),
    };
}

/** The bar's words: where the shown version sits, its label, the title, and the download's name and words. */
function useBarWords(p: FileVersionBarProps) {
    const { versions, shown, steps } = p;
    const { t } = useTranslation();
    const at = shown === null ? -1 : versions.indexOf(shown);
    const latest = versions.length > 0 && at === versions.length - 1;
    const step = shown === null ? undefined : steps?.find((s) => s.version === shown);
    // The name the file goes by now (a copy saved under another name continues its line), and the shown version's own for its download.
    const title = steps?.length ? (steps[steps.length - 1] as VersionStep).name : p.name;
    const fileName = step?.name ?? title;
    return { t, at, latest, title, fileName, label: versionLabel(versions, shown, step, t), ...downloadWords(fileName, shown, step, t) };
}

/** Download: a link to the file, or (a document exported in its format) a button that makes it. */
function DownloadControl({ url, onDownload, fileName, label, onDownloaded }: { url: string | null; onDownload: (() => void) | null; fileName: string; label: string; onDownloaded: () => void }) {
    const { t } = useTranslation();
    if (url) {
        return (
            <a href={url} download={fileName} className={`shrink-0 ${iconButton}`} onClick={onDownloaded} aria-label={label} title={label} data-testid="file-panel-download">
                <Download className="h-4 w-4" />
            </a>
        );
    }
    if (!onDownload) return null;
    return (
        <button type="button" className={`shrink-0 ${iconButton}`} onClick={onDownload}
            aria-label={t('chat_file_viewer.download', 'Download')} title={t('chat_file_viewer.download', 'Download')} data-testid="file-panel-download">
            <Download className="h-4 w-4" />
        </button>
    );
}

export default function FileVersionBar(p: FileVersionBarProps) {
    const { versions, onStep, downloadUrl, onDownload = null, onClose, stepping = true, onBack = null, headingRef, headingId, banner = null } = p;
    const { t, at, latest, title, fileName, label, download: downloadLabel, downloading } = useBarWords(p);
    const downloaded = () => toast.info(downloading);
    return (
        // An older version's banner wraps to its own line under the bar (order-last, full width) but sits after the
        // version arrows in the page, so Tab reaches its Restore right after them.
        <div className={`flex min-h-12 shrink-0 flex-wrap items-center gap-x-2 px-4 pt-1.5 ${banner ? '' : 'border-b border-[var(--border-subtle)] pb-1.5'}`} data-testid="file-panel-bar">
            {onBack && (
                <button type="button" onClick={onBack} data-testid="file-panel-back"
                    className={`-ml-2 flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] ${FOCUS_RING_INSET}`}>
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    {t('chat_file_panel.back_to_chat', 'Back to the chat')}
                </button>
            )}
            <FileKindMark kind={p.kind ?? fileKindOf(title)} small inked />
            {/* Where the focus lands when the panel opens; the name is text, not a control, so it draws no ring. */}
            <h2 ref={headingRef} id={headingId} tabIndex={-1} title={title}
                className="min-w-0 flex-1 break-words text-sm font-semibold leading-snug line-clamp-2 outline-none">{title}</h2>
            {label && (
                <div className="flex shrink-0 items-center gap-1.5 text-[13px] text-[var(--text-secondary)]">
                    {stepping && (
                        <StepButton to={at > 0 ? versions[at - 1] : undefined} label={t('chat_file_viewer.previous_version', 'Previous version')} onStep={onStep} testId="file-panel-previous">
                            <ChevronLeft className="h-4 w-4" />
                        </StepButton>
                    )}
                    <PanelVersionLabel name={p.name} label={label} shown={p.shown} onStep={onStep} />
                    {stepping && (
                        <StepButton to={at >= 0 && !latest ? versions[at + 1] : undefined} label={t('chat_file_viewer.next_version', 'Next version')} onStep={onStep}>
                            <ChevronRight className="h-4 w-4" />
                        </StepButton>
                    )}
                </div>
            )}
            {banner && <div className="order-last -mx-4 mt-1.5 basis-[calc(100%+2rem)]">{banner}</div>}
            <DownloadControl url={downloadUrl} onDownload={onDownload} fileName={fileName} label={downloadLabel} onDownloaded={downloaded} />
            <button type="button" className={`shrink-0 ${iconButton}`} onClick={onClose}
                aria-label={t('chat_file_viewer.close', 'Close')} title={t('chat_file_viewer.close', 'Close')}>
                <X className="h-4 w-4" />
            </button>
        </div>
    );
}
