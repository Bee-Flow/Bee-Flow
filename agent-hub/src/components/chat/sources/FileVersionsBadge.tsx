// "5 versions" beside a file in the conversation (an answer's file card, an attachment of the person's message):
// it opens the file's version timeline, from which any version opens in the panel beside the chat. Drawn only when
// the chat knows the file (ChatFilesContext) and it has more than one version. A version of a file in Documents (its
// card names the document) has the library's own versions, read from Documents, so the chat and Documents say the
// same numbers (version 1 included); a version the chat does not hold opens as its download.
import { useMemo } from 'react';
import { useLibraryFile, useLibraryTimeline } from '@/components/files/libraryVersions';
import useTranslation from '@/hooks/useTranslation';
import VersionPopover from '@/components/files/VersionPopover';
import type { TimelineVersion } from '@/components/files/VersionTimeline';
import { openFileBeside } from '../sideFile/sideFileEvents';
import { useChatFileRow } from './chatFilesContext';
import { LineLinks, rowVersionOf, timelineOf } from './fileTimeline';
import type { ChatFileRow } from './chatFileList';

/** Open a version of a chat file beside the chat (the newest follows new ones); its download when nothing takes it. */
function openTimelineVersion(row: ChatFileRow, line: TimelineVersion): void {
    const v = rowVersionOf(row, line);
    const shown = line.newest || !v ? openFileBeside({ name: row.name }) : openFileBeside({ name: v.name, version: v.version });
    if (!shown && line.download) window.open(line.download.href, '_blank', 'noopener');
}

/** Open another file of the chat by name, beside the chat. */
const openNamed = (name: string) => { openFileBeside({ name }); };

/**
 * A version of a file in Documents opens beside the chat when the chat holds it, else as its download. The panel holds
 * the library's versions only for somebody who may change the file (sideFile/libraryLine.ts): for a reader an older
 * version opens as its download.
 */
function openLibraryVersion(name: string, line: TimelineVersion, canEdit: boolean): void {
    const shown = line.newest ? openFileBeside({ name }) : canEdit && openFileBeside({ name, version: line.version });
    if (!shown && line.download) window.open(line.download.href, '_blank', 'noopener');
}

/** The versions of a file in Documents, as Documents numbers them. */
function LibraryVersionsBadge({ documentId, name, version }: { documentId: string; name: string; version: number | null }) {
    const { t } = useTranslation();
    const versions = useLibraryTimeline(documentId, name);
    const canEdit = !!useLibraryFile(documentId).data?.canEdit;
    if (versions.length < 2) return null;
    return (
        <VersionPopover name={name} versions={versions} shown={version} testId="file-versions-badge"
            label={t('chat_sources.versions_of', '{count} versions of {name}', { count: versions.length, name })}
            onOpen={(line) => openLibraryVersion(name, line, canEdit)}>
            {t('chat_sources.versions', '{count} versions', { count: versions.length })}
        </VersionPopover>
    );
}

export default function FileVersionsBadge({ name, version = null, documentId }: { name: string | null | undefined; version?: number | null; documentId?: string | null }) {
    if (documentId && name) return <LibraryVersionsBadge documentId={documentId} name={name} version={version} />;
    return <ChatVersionsBadge name={name} version={version} />;
}

function ChatVersionsBadge({ name, version }: { name: string | null | undefined; version: number | null }) {
    const { t, locale } = useTranslation();
    const row = useChatFileRow(name);
    const versions = useMemo(() => (row ? timelineOf(row, t, locale) : []), [row, t, locale]);
    if (!row || versions.length < 2) return null;
    return (
        <VersionPopover name={row.name} versions={versions} shown={version} testId="file-versions-badge"
            label={t('chat_sources.versions_of', '{count} versions of {name}', { count: versions.length, name: row.name })}
            footer={row.madeFrom || row.derived.length ? <LineLinks row={row} onOpenName={openNamed} /> : null}
            onOpen={(line) => openTimelineVersion(row, line)}>
            {t('chat_sources.versions', '{count} versions', { count: versions.length })}
        </VersionPopover>
    );
}
