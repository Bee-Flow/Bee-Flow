// The versions of one file as a short timeline, newest first: a dot line at the left, "Version N", the neutral tags
// "Newest" and "Original", when it was made and what it is in a few words. The shown version (or, without one, the
// newest) has the filled dot. A line opens its version; Download appears on hover and focus (always on touch).
// Driven by plain props, so the chat, its file panel and the Documents page draw versions the same way.
import { useEffect, useRef, type ReactNode } from 'react';
import { Download } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_XS } from '@/ui/cx';
import { NeutralTag } from './fileParts';
import { rowTarget, useRowKeys } from './rowKeys';

export interface TimelineVersion {
    version: number;
    /** When it was made, already in words ("today 10:42"). */
    when?: string;
    /** What it is ("Made by Bee", "Restored from version 1", "Added by you"). */
    what?: string;
    newest?: boolean;
    original?: boolean;
    /** The name this version was saved under, when it differs from the file's name now. */
    otherName?: string;
    download?: { href: string; fileName: string } | null;
}

export interface VersionTimelineProps {
    /** The file's name now, for the labels. */
    name: string;
    /** Newest first. */
    versions: readonly TimelineVersion[];
    /** The version on screen in the file panel; it gets the filled dot. */
    shown?: number | null;
    onOpen: (version: TimelineVersion) => void;
    /** Quiet lines under the versions ("Made from this: …"). */
    footer?: ReactNode;
    /** On its own (a popover): the arrow keys move between the lines and the shown one takes the focus. */
    standalone?: boolean;
}

function TimelineLine({ v, name, marked, onOpen }: { v: TimelineVersion; name: string; marked: boolean; onOpen: () => void }) {
    const { t } = useTranslation();
    const details = [v.when, v.what, v.otherName].filter(Boolean).join(' · ');
    const downloadLabel = t('chat_sources.download_version', 'Download version {version} of {name}', { version: v.version, name });
    return (
        <li className="group relative flex items-center gap-1" data-testid="timeline-version" data-version={v.version}>
            <span aria-hidden="true" className={cx('absolute -left-[5px] size-[9px] rounded-full border',
                marked ? 'border-[var(--ui-text)] bg-[var(--ui-text)]' : 'border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)]')} />
            <button type="button" {...rowTarget} onClick={onOpen} aria-current={marked || undefined}
                aria-label={[t('chat_sources.open_version', 'Open version {version} of {name}', { version: v.version, name }), details].filter(Boolean).join(', ')}
                className={cx('flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-[var(--ui-radius-sm)] py-1 pl-3 pr-2 text-left hover:bg-[var(--ui-bg-subtle)]',
                    'min-h-9 pointer-coarse:min-h-[var(--ui-height-control-touch)]', TEXT_XS, FOCUS_RING)}>
                <span className="shrink-0 font-medium text-[var(--ui-text)]">{t('chat_file_viewer.version', 'Version {version}', { version: v.version })}</span>
                {v.newest && <NeutralTag label={t('chat_sources.newest', 'Newest')} />}
                {v.original && <NeutralTag label={t('chat_file_versions.original', 'Original')} />}
                {details && <span className="min-w-0 break-words text-[var(--ui-text-muted)]">{details}</span>}
            </button>
            {v.download && (
                <a href={v.download.href} download={v.download.fileName} aria-label={downloadLabel} title={downloadLabel}
                    className={cx('inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-sm)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]',
                        'opacity-0 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100', FOCUS_RING)}>
                    <Download aria-hidden="true" className="size-4" />
                </a>
            )}
        </li>
    );
}

export default function VersionTimeline({ name, versions, shown = null, onOpen, footer = null, standalone = false }: VersionTimelineProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    useRowKeys(rootRef, standalone && versions.length > 0);
    const marked = shown ?? versions.find((v) => v.newest)?.version ?? versions[0]?.version ?? null;
    useEffect(() => {
        if (!standalone) return;
        const root = rootRef.current;
        (root?.querySelector<HTMLElement>('[aria-current="true"]') ?? root?.querySelector<HTMLElement>('[data-file-open]'))?.focus();
    }, [standalone]);
    return (
        <div ref={rootRef} data-testid="version-timeline">
            <ol className="ml-2 flex flex-col border-l border-[var(--ui-border)]">
                {versions.map((v) => <TimelineLine key={v.version} v={v} name={name} marked={v.version === marked} onOpen={() => onOpen(v)} />)}
            </ol>
            {footer && <div className={cx('mt-1 flex flex-col gap-0.5 pl-5 text-[var(--ui-text-muted)]', TEXT_XS)}>{footer}</div>}
        </div>
    );
}
