// The top bar of the file panel: the file's name, ‹ Version N ›, Download and close. Nothing else.
// The person's upload is "Original"; the file a rebuilt file was made from is "Original: <its name>",
// one step before the first version (fileVersions.ts). The name is the one the file goes by now.
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { VersionStep } from './fileVersions';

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
    /** What each version is (fileVersions.ts fileVersionsOf), oldest first; without it the bar shows numbers only. */
    steps?: readonly VersionStep[];
}

type T = ReturnType<typeof useTranslation>['t'];

const iconButton = 'p-1.5 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-30 disabled:hover:bg-transparent';

/** "Original" or "Original: Offer.pdf" for the person's upload or a rebuilt file's source; null for any other version. */
function originLabel(step: VersionStep | null | undefined, t: T): string | null {
    if (step?.origin === 'source') return t('chat_file_versions.original_of', 'Original: {name}', { name: step.name });
    if (step?.origin === 'upload') return t('chat_file_versions.original', 'Original');
    return null;
}

/** The banner's words for an older version: the original by its name, any other version by its number. */
export function olderVersionText(step: VersionStep | null | undefined, version: number, t: T): string {
    if (step?.origin === 'source') return t('chat_file_versions.source_banner', 'You are looking at the original this file was made from. It is another file, so it cannot be restored here.');
    if (step?.origin === 'upload') return t('chat_file_versions.original_banner', 'You are looking at the original.');
    return t('chat_file_viewer.older_banner', 'You are looking at version {version}.', { version });
}

function versionLabel(p: FileVersionBarProps, step: VersionStep | undefined, t: T): string | null {
    const { versions, shown } = p;
    if (shown === null) return null;
    const origin = originLabel(step, t);
    if (origin) return origin;
    const latest = versions.length > 0 && versions.indexOf(shown) === versions.length - 1;
    return latest
        ? t('chat_file_viewer.version', 'Version {version}', { version: shown })
        : t('chat_file_viewer.version_of', 'Version {version} of {count}', { version: shown, count: versions[versions.length - 1] });
}

export default function FileVersionBar(p: FileVersionBarProps) {
    const { versions, shown, onStep, downloadUrl, onClose, stepping = true, steps } = p;
    const { t } = useTranslation();
    const at = shown === null ? -1 : versions.indexOf(shown);
    const latest = versions.length > 0 && at === versions.length - 1;
    const step = shown === null ? undefined : steps?.find((s) => s.version === shown);
    const label = versionLabel(p, step, t);
    // The name the file goes by now (a copy saved under another name continues its line), and the shown version's own for its download.
    const name = steps?.length ? (steps[steps.length - 1] as VersionStep).name : p.name;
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
                    <span className="max-w-[16rem] truncate" title={label} data-testid="file-panel-version">{label}</span>
                    {stepping && (
                        <button type="button" className={iconButton} disabled={at < 0 || latest} onClick={() => onStep(versions[at + 1] as number)}
                            aria-label={t('chat_file_viewer.next_version', 'Next version')} title={t('chat_file_viewer.next_version', 'Next version')}>
                            <ChevronRight className="h-4 w-4" />
                        </button>
                    )}
                </div>
            )}
            {downloadUrl && (
                <a href={downloadUrl} download={step?.name ?? name} className={iconButton}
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
