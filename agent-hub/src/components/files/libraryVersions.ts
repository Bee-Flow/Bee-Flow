// A file in Documents and its versions as the library numbers them (version 1 included, each with who made it), for
// every place that shows them: a row of Documents, and the chat's card of a version of that file, so both say the
// same numbers.
import { useQuery } from '@tanstack/react-query';
import { getLibraryFile, libraryFileDownloadUrl, type LibraryFileVersion, type LibraryFileView } from '@/api/libraryFilesApi';
import type { TimelineVersion } from '@/components/files/VersionTimeline';
import { fileWhen } from '@/components/chat/sources/fileRowParts';
import type { TranslateFn } from '@/hooks/useTranslation';

/** The library's file under the Documents queries' own key (['studio-documents', …]), so a change there refreshes it. */
const libraryFileKey = (id: string) => ['studio-documents', 'file', id] as const;

/** The file and its versions, read when they are looked at. */
export function useLibraryFile(id: string | null, enabled = true) {
    return useQuery({ queryKey: libraryFileKey(id ?? ''), enabled: !!id && enabled, queryFn: () => getLibraryFile(id as string) });
}

/** What a version is, in a person's words. */
function whatOf(v: LibraryFileVersion, me: string | null, t: TranslateFn): string {
    if (v.by === 'restore') return t('chat_sources.restored_from', 'Restored from version {version}', { version: v.from ?? '' });
    if (v.by === 'edit') return t('chat_sources.made_by_bee', 'Made by Bee');
    if (v.by === 'conversation') return t('documents_overview.version.from_chat', 'From a chat');
    if (v.by === 'blank') return t('documents_overview.version.blank', 'Started empty');
    return me && v.createdBy === me ? t('chat_sources.added_by_you', 'Added by you') : t('documents_overview.version.added', 'Added');
}

/** The versions of a library file, newest first, for the timeline. */
export function libraryTimeline({ id, name, view, me }: { id: string; name: string; view: LibraryFileView; me: string | null }, t: TranslateFn, locale: string): TimelineVersion[] {
    const newest = Math.max(0, ...view.versions.map((v) => v.version));
    return [...view.versions].sort((a, b) => b.version - a.version).map((v) => ({
        version: v.version,
        when: fileWhen(v.createdAt, t, locale),
        what: whatOf(v, me, t),
        newest: v.version === newest,
        original: v.version === 1 && (v.by === 'upload' || v.by === 'import'),
        ...(v.name && v.name.toLowerCase() !== name.toLowerCase() ? { otherName: v.name } : {}),
        download: { href: libraryFileDownloadUrl(id, v.version), fileName: name },
    }));
}
