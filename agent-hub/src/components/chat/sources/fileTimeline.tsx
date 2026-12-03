// A file of the chat as the shared version timeline draws it: each version with when it was made, what it is in a
// person's words, its own download, and the links to the file it was made from or the files made from it.
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, FOCUS_RING } from '@/ui/cx';
import type { TimelineVersion } from '@/components/files/VersionTimeline';
import { resolveUrl } from '../MessageItem/messageItemHelpers';
import { chatFileDownloadPath } from '../MessageItem/chatFileDownload';
import { downloadNameFor } from '../MessageItem/fileCardGroups';
import { storageFileUrl } from '../sideFile/fileVersions';
import { fileWhen } from './fileRowParts';
import type { ChatFileRow, FileRowVersion } from './chatFileList';

/** What a version is: the person's upload, a restore, or a version the chat made. */
function whatOf(v: FileRowVersion, t: TranslateFn): string {
    if (v.origin === 'upload') return t('chat_sources.added_by_you', 'Added by you');
    if (v.origin === 'restore') return t('chat_sources.restored_from', 'Restored from version {version}', { version: v.restoredFrom });
    return t('chat_sources.made_by_bee', 'Made by Bee');
}

/** The versions of a chat file, newest first, for the timeline. */
export function timelineOf(row: ChatFileRow, t: TranslateFn, locale: string): TimelineVersion[] {
    const newest = row.versions[0]?.version ?? null;
    return row.versions.map((v, i) => {
        const fileName = downloadNameFor(v.name, v.version, newest, (version) => t('chat_file_steps.version_suffix', 'version {version}', { version }));
        const path = chatFileDownloadPath({ url: storageFileUrl(v.key) }, fileName);
        return {
            version: v.version,
            when: fileWhen(v.at, t, locale),
            what: whatOf(v, t),
            newest: i === 0,
            original: v.origin === 'upload',
            ...(v.name.toLowerCase() !== row.name.toLowerCase() ? { otherName: v.name } : {}),
            download: path ? { href: resolveUrl(path), fileName } : null,
        };
    });
}

/** The version a timeline line stands for, back in the chat's terms. */
export const rowVersionOf = (row: ChatFileRow, line: TimelineVersion): FileRowVersion | null => row.versions.find((v) => v.version === line.version) ?? null;

const QUIET_LINK = cx('relative z-10 max-w-full truncate rounded-sm text-left underline-offset-2 hover:text-[var(--ui-text)] hover:underline', FOCUS_RING);

/** "Made from: <source>" and "Made from this: <file>" as links that open that file. */
export function LineLinks({ row, onOpenName, from = true }: { row: ChatFileRow; onOpenName: (name: string) => void; from?: boolean }) {
    const { t } = useTranslation();
    return (
        <>
            {from && row.madeFrom && (
                <button type="button" className={cx(QUIET_LINK, 'block')} onClick={() => onOpenName(row.madeFrom as string)}>
                    {t('chat_sources.made_from', 'Made from {name}', { name: row.madeFrom })}
                </button>
            )}
            {row.derived.map((name) => (
                <button key={name} type="button" className={cx(QUIET_LINK, 'block')} onClick={() => onOpenName(name)}>
                    {t('chat_sources.made_from_this', 'Made from this: {name}', { name })}
                </button>
            ))}
        </>
    );
}
