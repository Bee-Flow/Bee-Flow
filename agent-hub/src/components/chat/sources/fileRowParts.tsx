// The small pieces the Files menu and overview share: the file-type mark, when a version was made, the name with
// what was searched for marked, and opening a file or one of its versions.
import { cx } from '@/ui/cx';
import type { TranslateFn } from '@/hooks/useTranslation';
import { resolveUrl } from '../MessageItem/messageItemHelpers';
import { openLibraryDocument } from '../MessageItem/openLibraryDocument';
import { chatFileDownloadPath } from '../MessageItem/chatFileDownload';
import { openFileBeside } from '../sideFile/sideFileEvents';
import type { ChatFileRow, FileKind, FileRowVersion } from './chatFileList';

/** The marks the file cards in the answers use, so a file looks the same in both places. */
const KIND_MARK: Record<FileKind, string> = { presentation: '📊', word: '📝', spreadsheet: '📗', pdf: '📕', file: '📄' };

export function KindMark({ kind, small = false }: { kind: FileKind; small?: boolean }) {
    return (
        <span aria-hidden="true" data-file-kind={kind}
            className={cx('flex shrink-0 items-center justify-center rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)]', small ? 'size-5 text-xs' : 'size-8 text-sm')}>
            {KIND_MARK[kind]}
        </span>
    );
}

/** "today 10:42", "yesterday 09:15", "1 Dec 16:20"; '' without a usable time. */
export function fileWhen(at: string | number | undefined, t: TranslateFn, locale: string, now = new Date()): string {
    if (at === undefined || at === '') return '';
    const d = new Date(at);
    if (Number.isNaN(d.getTime())) return '';
    const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((day(now) - day(d)) / 86_400_000);
    if (days === 0) return t('chat_sources.today_at', 'today {time}', { time });
    if (days === 1) return t('chat_sources.yesterday_at', 'yesterday {time}', { time });
    return `${d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })} ${time}`;
}

/** The name with every place it matches the search marked. */
export function NameMatch({ name, query }: { name: string; query: string }) {
    const q = query.trim().toLowerCase();
    if (!q) return <>{name}</>;
    const parts: Array<{ text: string; hit: boolean }> = [];
    const lower = name.toLowerCase();
    let at = 0;
    for (let hit = lower.indexOf(q); hit >= 0; hit = lower.indexOf(q, at)) {
        if (hit > at) parts.push({ text: name.slice(at, hit), hit: false });
        parts.push({ text: name.slice(hit, hit + q.length), hit: true });
        at = hit + q.length;
    }
    if (at < name.length) parts.push({ text: name.slice(at), hit: false });
    return <>{parts.map((p, i) => (p.hit ? <mark key={i} className="rounded-sm bg-[var(--ui-accent-soft)] text-inherit">{p.text}</mark> : <span key={i}>{p.text}</span>))}</>;
}

/** Whether a name contains the search (no search: everything matches). */
export const matches = (name: string, query: string): boolean => name.toLowerCase().includes(query.trim().toLowerCase());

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
