// One file of the chat in the Files overview: its type, name and where it came from, how many versions it has, and
// Download of the newest. The row opens the newest version; the chevron lists every version, newest first, each of
// which opens that version.
import { useState } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Tag } from '@/ui/Tag';
import { statusExplained, statusWord } from './sourceWords';
import { fileWhen, KindMark, NameMatch, newestVersion, rowDownloadUrl } from './fileRowParts';
import type { ChatFileRow, FileRowVersion } from './chatFileList';

export interface FileRowProps {
    row: ChatFileRow;
    query: string;
    /** Shown first because a name in an answer pointed at it. */
    focused?: boolean;
    onOpen: (row: ChatFileRow, version: FileRowVersion | null) => void;
    /** Open another file of the chat by its name (the file this one was made from, or one made from it). */
    onOpenName: (name: string) => void;
}

/** Marks a control the arrow keys move between (rows and versions). */
export const ROW_TARGET = 'data-file-open';

const QUIET_LINK = cx('relative z-10 max-w-full truncate rounded-sm text-left underline-offset-2 hover:text-[var(--ui-text)] hover:underline', FOCUS_RING);
const ROW_TOUCH = 'min-h-11 pointer-coarse:min-h-[var(--ui-height-control-touch)]';

/** Where the file came from, in a person's words, with the file it was made from as a link. */
function OriginLine({ row, onOpenName }: Pick<FileRowProps, 'row' | 'onOpenName'>) {
    const { t } = useTranslation();
    const warn = row.status !== 'ready';
    return (
        <div className={cx('flex min-w-0 flex-wrap items-center gap-x-1.5 text-[var(--ui-text-muted)]', TEXT_XS)}>
            {row.madeFrom ? (
                <button type="button" className={QUIET_LINK} onClick={() => onOpenName(row.madeFrom as string)}>
                    {t('chat_sources.made_from', 'Made from {name}', { name: row.madeFrom })}
                </button>
            ) : (
                <span>{row.group === 'yours' ? t('chat_sources.added_by_you', 'Added by you') : t('chat_sources.made_by_bee', 'Made by Bee')}</span>
            )}
            {warn && <span className="font-medium text-[var(--ui-warning)]" data-testid="file-row-state">· {statusWord(t, row.status)}</span>}
        </div>
    );
}

/** What a version line says after its number: the time, and what it is when that is worth saying. */
function versionDetails(row: ChatFileRow, v: FileRowVersion, t: TranslateFn, locale: string): string[] {
    const out = [fileWhen(v.at, t, locale)];
    if (v.origin === 'upload') out.push(t('chat_file_versions.original', 'Original'));
    if (v.origin === 'restore') out.push(t('chat_sources.restored_from', 'Restored from version {version}', { version: v.restoredFrom }));
    if (v.name.toLowerCase() !== row.name.toLowerCase()) out.push(v.name);
    return out.filter(Boolean);
}

function VersionList({ row, onOpen }: Pick<FileRowProps, 'row' | 'onOpen'>) {
    const { t, locale } = useTranslation();
    return (
        <ol className="mb-1 ml-[2.75rem] flex flex-col border-l border-[var(--ui-border)] pl-2" data-testid="file-row-versions">
            {row.versions.map((v, i) => (
                <li key={v.version}>
                    <button type="button" {...{ [ROW_TARGET]: '' }} onClick={() => onOpen(row, i === 0 ? null : v)}
                        aria-label={t('chat_sources.open_version', 'Open version {version} of {name}', { version: v.version, name: v.name })}
                        className={cx('flex w-full min-w-0 flex-wrap items-center gap-x-1.5 rounded-[var(--ui-radius-sm)] px-2 text-left hover:bg-[var(--ui-bg-subtle)]', 'min-h-8 py-1 pointer-coarse:min-h-[var(--ui-height-control-touch)]', TEXT_XS, FOCUS_RING)}>
                        <span className="shrink-0 font-medium text-[var(--ui-text)]">{t('chat_file_viewer.version', 'Version {version}', { version: v.version })}</span>
                        {i === 0 && <Tag label={t('chat_sources.newest', 'Newest')} />}
                        <span className="min-w-0 break-words text-[var(--ui-text-muted)]">{versionDetails(row, v, t, locale).join(' · ')}</span>
                    </button>
                </li>
            ))}
        </ol>
    );
}

export default function FileRow({ row, query, focused = false, onOpen, onOpenName }: FileRowProps) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const many = row.versions.length > 1;
    const newest = newestVersion(row);
    const download = rowDownloadUrl(row);
    const downloadLabel = newest && many
        ? t('chat_sources.download_version', 'Download version {version} of {name}', { version: newest.version, name: row.name })
        : t('chat_sources.download', 'Download {name}', { name: row.name });
    return (
        <li data-testid="file-row" data-focused={focused || undefined} data-row-id={row.id}>
            <div className={cx('group relative flex items-center gap-3 rounded-[var(--ui-radius-md)] px-2 py-1.5 hover:bg-[var(--ui-bg-subtle)]', ROW_TOUCH, focused && 'bg-[var(--ui-accent-soft)]')}>
                <KindMark kind={row.kind} />
                <div className="min-w-0 flex-1">
                    <button type="button" {...{ [ROW_TARGET]: '' }} onClick={() => onOpen(row, null)} title={row.name}
                        className={cx("w-full min-w-0 break-words line-clamp-2 text-left font-medium text-[var(--ui-text)] after:absolute after:inset-0 after:rounded-[var(--ui-radius-md)] after:content-['']",
                            'focus-visible:outline-none focus-visible:after:outline-[length:var(--ui-focus-width)] focus-visible:after:outline-solid focus-visible:after:outline-[color:var(--ui-focus)]', TEXT_SM)}>
                        <NameMatch name={row.name} query={query} />
                    </button>
                    <OriginLine row={row} onOpenName={onOpenName} />
                    {row.derived.map((name) => (
                        <button key={name} type="button" className={cx(QUIET_LINK, 'block text-[var(--ui-text-muted)]', TEXT_XS)} onClick={() => onOpenName(name)}>
                            {t('chat_sources.made_from_this', 'Made from this: {name}', { name })}
                        </button>
                    ))}
                    {row.status !== 'ready' && <p className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{statusExplained(t, row.status)}</p>}
                </div>
                {many && (
                    <button type="button" aria-expanded={expanded} onClick={() => setExpanded((was) => !was)} data-testid="file-row-expand"
                        aria-label={t('chat_sources.versions_of', '{count} versions of {name}', { count: row.versions.length, name: row.name })}
                        className={cx('relative z-10 inline-flex shrink-0 items-center gap-1 rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-1.5 text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]', 'min-h-7 pointer-coarse:min-h-[var(--ui-height-control-touch)]', TEXT_XS, FOCUS_RING)}>
                        {t('chat_sources.versions', '{count} versions', { count: row.versions.length })}
                        <ChevronDown aria-hidden="true" className={cx('size-3.5 transition-transform motion-reduce:transition-none', expanded && 'rotate-180')} />
                    </button>
                )}
                {download && (
                    <a href={download} download={row.name} aria-label={downloadLabel} title={downloadLabel} data-testid="file-row-download"
                        className={cx('relative z-10 inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-sm)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-surface)] hover:text-[var(--ui-text)]', 'pointer-coarse:size-11', FOCUS_RING)}>
                        <Download aria-hidden="true" className="size-4" />
                    </a>
                )}
            </div>
            {many && expanded && <VersionList row={row} onOpen={onOpen} />}
        </li>
    );
}
