// The top bar of the file panel: the file's name, ‹ Version N ›, Download and close. Nothing else.
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';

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
}

const iconButton = 'p-1.5 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-30 disabled:hover:bg-transparent';

export default function FileVersionBar({ name, versions, shown, onStep, downloadUrl, onClose, stepping = true }: FileVersionBarProps) {
    const { t } = useTranslation();
    const at = shown === null ? -1 : versions.indexOf(shown);
    const latest = versions.length > 0 && at === versions.length - 1;
    const label = shown === null ? null : latest
        ? t('chat_file_viewer.version', 'Version {version}', { version: shown })
        : t('chat_file_viewer.version_of', 'Version {version} of {count}', { version: shown, count: versions[versions.length - 1] });
    return (
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-4" data-testid="file-panel-bar">
            <div className="min-w-0 flex-1 truncate text-sm font-semibold" title={name}>{name}</div>
            {label && (
                <div className="flex items-center text-[13px] text-[var(--text-secondary)]">
                    {stepping && (
                        <button type="button" className={iconButton} disabled={at <= 0} onClick={() => onStep(versions[at - 1] as number)}
                            aria-label={t('chat_file_viewer.previous_version', 'Previous version')} title={t('chat_file_viewer.previous_version', 'Previous version')}>
                            <ChevronLeft className="h-4 w-4" />
                        </button>
                    )}
                    <span data-testid="file-panel-version">{label}</span>
                    {stepping && (
                        <button type="button" className={iconButton} disabled={at < 0 || latest} onClick={() => onStep(versions[at + 1] as number)}
                            aria-label={t('chat_file_viewer.next_version', 'Next version')} title={t('chat_file_viewer.next_version', 'Next version')}>
                            <ChevronRight className="h-4 w-4" />
                        </button>
                    )}
                </div>
            )}
            {downloadUrl && (
                <a href={downloadUrl} download={name} className={iconButton}
                    aria-label={t('chat_file_viewer.download', 'Download')} title={t('chat_file_viewer.download', 'Download')}>
                    <Download className="h-4 w-4" />
                </a>
            )}
            <button type="button" className={iconButton} onClick={onClose}
                aria-label={t('chat_file_viewer.close', 'Close')} title={t('chat_file_viewer.close', 'Close')}>
                <X className="h-4 w-4" />
            </button>
        </div>
    );
}
