// What the Files menu, overview and version badges share: when a version was made, Download of a row, and opening
// a file or one of its versions.
import { intlLocale } from '@/hooks/useLocaleFormat';
import { listDate } from '@/utils/displayDates';
import type { TranslateFn } from '@/hooks/useTranslation';
import { resolveUrl } from '../MessageItem/messageItemHelpers';
import { openLibraryDocument } from '../MessageItem/openLibraryDocument';
import { chatFileDownloadPath } from '../MessageItem/chatFileDownload';
import { openFileBeside } from '../sideFile/sideFileEvents';
import type { ChatFileRow, FileRowVersion } from './chatFileList';

/** "today 10:42", "yesterday 09:15", "1 Dec 16:20"; '' without a usable time. Plain English is British English. */
export function fileWhen(at: string | number | undefined, t: TranslateFn, appLocale: string, now = new Date()): string {
    if (at === undefined || at === '') return '';
    const d = new Date(at);
    if (Number.isNaN(d.getTime())) return '';
    const locale = intlLocale(appLocale);
    const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((day(now) - day(d)) / 86_400_000);
    if (days === 0) return t('chat_sources.today_at', 'today {time}', { time });
    if (days === 1) return t('chat_sources.yesterday_at', 'yesterday {time}', { time });
    return listDate(d, appLocale, { now });
}

/** The address Download of a row points at, under the name the person gets. */
export function rowDownloadUrl(row: ChatFileRow): string | null {
    if (!row.download) return null;
    const path = chatFileDownloadPath(row.download, row.name);
    return path ? resolveUrl(path) : null;
}

/** The newest version of a file, or null for a file without versions. */
export const newestVersion = (row: ChatFileRow): FileRowVersion | null => row.versions[0] ?? null;

/**
 * Open a file the way it can be shown: beside the chat (the newest version, or the version given), else its copy in
 * Documents, else where it lives, else the stored file in a new tab. False when nothing could open it here.
 */
export function openRow(row: ChatFileRow, version: FileRowVersion | null = null): boolean {
    if (row.previewable) {
        const shown = version ? openFileBeside({ name: version.name, version: version.version }) : openFileBeside({ name: row.name });
        if (shown) return true;
    }
    if (!version && row.documentId) { openLibraryDocument(row.documentId); return true; }
    const href = row.webUrl || rowDownloadUrl(row);
    if (!href) return false;
    window.open(href, '_blank', 'noopener');
    return true;
}
