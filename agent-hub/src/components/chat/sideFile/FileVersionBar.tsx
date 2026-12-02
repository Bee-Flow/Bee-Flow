// The top bar of the file panel: the file's name, ‹ Version N ›, Download and close; as a layer over the chat also
// "Back to the chat". The name is the panel's heading: the focus goes there when a person opens the panel.
// The arrows never become `disabled`: a disabled control drops the focus, and the person stepping back to the
// first version would land at the top of the page. At an end they say so (aria-disabled) and do nothing.
import { ArrowLeft, ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import type { Ref } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { toast } from '@/components/shared/Toast';
import { FOCUS_RING } from '@/ui/cx';

interface FileVersionBarProps {
    name: string;
    /** The version numbers, oldest first. */
    versions: number[];
    shown: number | null;
    onStep: (version: number) => void;
    downloadUrl: string | null;
    onClose: () => void;
    /** False when there is nothing to show (no preview here): no arrows, only the version. */
    stepping?: boolean;
    /** The panel lies over the chat: a way back to it (the selection stays). */
    onBack?: (() => void) | null;
    headingRef?: Ref<HTMLHeadingElement>;
    headingId?: string;
}

const iconButton = `p-1.5 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:cursor-default ${FOCUS_RING}`;

function StepButton({ to, label, onStep, children }: { to: number | undefined; label: string; onStep: (version: number) => void; children: React.ReactNode }) {
    const off = to === undefined;
    return (
        <button type="button" className={iconButton} aria-disabled={off || undefined} onClick={() => { if (!off) onStep(to); }} aria-label={label} title={label}>
            {children}
        </button>
    );
}

/** "Version 2" / "Version 1 of 3", what Download says, and what confirms a download. */
function useBarWords(name: string, versions: number[], shown: number | null) {
    const { t } = useTranslation();
    const at = shown === null ? -1 : versions.indexOf(shown);
    const latest = versions.length > 0 && at === versions.length - 1;
    const label = shown === null ? null : latest
        ? t('chat_file_viewer.version', 'Version {version}', { version: shown })
        : t('chat_file_viewer.version_of', 'Version {version} of {count}', { version: shown, count: versions[versions.length - 1] });
    // Download is the version on screen, and says which one.
    const download = shown === null ? t('chat_file_viewer.download', 'Download') : t('chat_file_panel.download_version', 'Download version {version}', { version: shown });
    const downloading = shown === null
        ? t('chat_file_panel.downloading', 'Downloading {name}', { name })
        : t('chat_file_panel.downloading_version', 'Downloading version {version} of {name}', { version: shown, name });
    return { at, latest, label, download, downloading };
}

export default function FileVersionBar({ name, versions, shown, onStep, downloadUrl, onClose, stepping = true, onBack = null, headingRef, headingId }: FileVersionBarProps) {
    const { t } = useTranslation();
    const { at, latest, label, download: downloadLabel, downloading } = useBarWords(name, versions, shown);
    const downloaded = () => toast.info(downloading);
    return (
        <div className="flex min-h-12 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-1.5" data-testid="file-panel-bar">
            {onBack && (
                <button type="button" onClick={onBack} data-testid="file-panel-back"
                    className={`-ml-2 flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] ${FOCUS_RING}`}>
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    {t('chat_file_panel.back_to_chat', 'Back to the chat')}
                </button>
            )}
            <h2 ref={headingRef} id={headingId} tabIndex={-1} title={name}
                className={`min-w-0 flex-1 break-words text-sm font-semibold leading-snug line-clamp-2 rounded-sm ${FOCUS_RING}`}>{name}</h2>
            {label && (
                <div className="flex shrink-0 items-center text-[13px] text-[var(--text-secondary)]">
                    {stepping && (
                        <StepButton to={at > 0 ? versions[at - 1] : undefined} label={t('chat_file_viewer.previous_version', 'Previous version')} onStep={onStep}>
                            <ChevronLeft className="h-4 w-4" />
                        </StepButton>
                    )}
                    <span data-testid="file-panel-version" className="whitespace-nowrap">{label}</span>
                    {stepping && (
                        <StepButton to={at >= 0 && !latest ? versions[at + 1] : undefined} label={t('chat_file_viewer.next_version', 'Next version')} onStep={onStep}>
                            <ChevronRight className="h-4 w-4" />
                        </StepButton>
                    )}
                </div>
            )}
            {downloadUrl && (
                <a href={downloadUrl} download={name} className={`shrink-0 ${iconButton}`} onClick={downloaded}
                    aria-label={downloadLabel} title={downloadLabel} data-testid="file-panel-download">
                    <Download className="h-4 w-4" />
                </a>
            )}
            <button type="button" className={`shrink-0 ${iconButton}`} onClick={onClose}
                aria-label={t('chat_file_viewer.close', 'Close')} title={t('chat_file_viewer.close', 'Close')}>
                <X className="h-4 w-4" />
            </button>
        </div>
    );
}
