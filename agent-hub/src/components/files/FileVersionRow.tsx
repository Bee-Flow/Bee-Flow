// One file in a list of files: its type glyph, its name (two lines at most), a quiet line saying where it came from,
// the "N versions" badge that unfolds the version timeline, and Download of the newest. The row opens the newest
// version. Plain props only, so the chat's Files overview and the Documents page use the same row.
import { useState, type ReactNode } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { FileKindMark, NameMatch, type FileKind } from './fileParts';
import { rowTarget } from './rowKeys';
import VersionTimeline, { type TimelineVersion } from './VersionTimeline';
import { VERSION_BADGE } from './VersionPopover';

export interface FileVersionRowProps {
    id: string;
    name: string;
    kind: FileKind;
    /** The quiet line under the name (where it came from, its state). */
    origin: ReactNode;
    /** More quiet lines under it ("Made from this: …", what a state means). */
    details?: ReactNode;
    /** Newest first; the badge appears from two. */
    versions: readonly TimelineVersion[];
    /** Under the unfolded versions ("Made from this: …"). */
    footer?: ReactNode;
    query?: string;
    selected?: boolean;
    download?: { href: string; fileName: string; label: string } | null;
    /** The row opens with `null` (the newest), a version line with that version. */
    onOpen: (version: TimelineVersion | null) => void;
}

const STRETCH = cx(
    "w-full min-w-0 break-words line-clamp-2 text-left font-medium text-[var(--ui-text)] after:absolute after:inset-0 after:rounded-[var(--ui-radius-md)] after:content-['']",
    'focus-visible:outline-none focus-visible:after:outline-[length:var(--ui-focus-width)] focus-visible:after:outline-solid focus-visible:after:outline-[color:var(--ui-focus)]',
    TEXT_SM,
);

export default function FileVersionRow({ id, name, kind, origin, details = null, versions, footer = null, query = '', selected = false, download = null, onOpen }: FileVersionRowProps) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const many = versions.length > 1;
    return (
        <li data-testid="file-row" data-focused={selected || undefined} data-row-id={id}>
            <div className={cx('group relative flex items-center gap-2.5 rounded-[var(--ui-radius-md)] px-2 py-1.5',
                'min-h-11 pointer-coarse:min-h-[var(--ui-height-control-touch)]', selected ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-subtle)]')}>
                <FileKindMark kind={kind} />
                <div className="min-w-0 flex-1">
                    <button type="button" {...rowTarget} onClick={() => onOpen(null)} title={name} className={STRETCH}>
                        <NameMatch name={name} query={query} />
                    </button>
                    {origin}
                    {details}
                </div>
                {many && (
                    <button type="button" aria-expanded={expanded} onClick={() => setExpanded((was) => !was)} data-testid="file-row-expand"
                        aria-label={t('chat_sources.versions_of', '{count} versions of {name}', { count: versions.length, name })}
                        className={cx('relative z-10 bg-[var(--ui-bg-surface)]', VERSION_BADGE)}>
                        {t('chat_sources.versions', '{count} versions', { count: versions.length })}
                        <ChevronDown aria-hidden="true" className={cx('size-3.5 transition-transform motion-reduce:transition-none', expanded && 'rotate-180')} />
                    </button>
                )}
                {download && (
                    <a href={download.href} download={download.fileName} aria-label={download.label} title={download.label} data-testid="file-row-download"
                        className={cx('relative z-10 inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-sm)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-surface)] hover:text-[var(--ui-text)]', 'pointer-coarse:size-11', FOCUS_RING)}>
                        <Download aria-hidden="true" className="size-4" />
                    </a>
                )}
            </div>
            {many && expanded && (
                <div className="mb-1 ml-[2.4rem] mr-1" data-testid="file-row-versions">
                    <VersionTimeline name={name} versions={versions} onOpen={(v) => onOpen(v.newest ? null : v)} footer={footer} />
                </div>
            )}
        </li>
    );
}
