// A file of the chat in the Files overview: the shared file row (components/files/FileVersionRow) with the chat's
// words. Where it came from (a person's upload, made by Bee, made from another file, as a link), the read state of
// an upload, the files made from it, its versions and Download of the newest.
import { useMemo } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_XS } from '@/ui/cx';
import FileVersionRow from '@/components/files/FileVersionRow';
import { statusExplained, statusWord } from './sourceWords';
import { newestVersion, rowDownloadUrl } from './fileRowParts';
import { LineLinks, rowVersionOf, timelineOf } from './fileTimeline';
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

const QUIET = cx('flex min-w-0 flex-wrap items-center gap-x-1.5 text-[var(--ui-text-muted)]', TEXT_XS);

export default function FileRow({ row, query, focused = false, onOpen, onOpenName }: FileRowProps) {
    const { t, locale } = useTranslation();
    const versions = useMemo(() => timelineOf(row, t, locale), [row, t, locale]);
    const newest = newestVersion(row);
    const href = rowDownloadUrl(row);
    const label = newest && row.versions.length > 1
        ? t('chat_sources.download_version', 'Download version {version} of {name}', { version: newest.version, name: row.name })
        : t('chat_sources.download', 'Download {name}', { name: row.name });
    const origin = (
        <div className={QUIET}>
            {row.madeFrom
                ? <LineLinks row={{ ...row, derived: [] }} onOpenName={onOpenName} />
                : <span>{row.group === 'yours' ? t('chat_sources.added_by_you', 'Added by you') : t('chat_sources.made_by_bee', 'Made by Bee')}</span>}
            {row.status !== 'ready' && <span className="font-medium text-[var(--ui-warning)]" data-testid="file-row-state">· {statusWord(t, row.status)}</span>}
        </div>
    );
    const details = (
        <>
            {row.derived.length > 0 && <div className={QUIET}><LineLinks row={row} onOpenName={onOpenName} from={false} /></div>}
            {row.status !== 'ready' && <p className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{statusExplained(t, row.status)}</p>}
        </>
    );
    return (
        <FileVersionRow id={row.id} name={row.name} kind={row.kind} origin={origin} details={details} versions={versions} query={query} selected={focused}
            download={href ? { href, fileName: row.name, label } : null}
            onOpen={(line) => onOpen(row, line ? rowVersionOf(row, line) : null)} />
    );
}
