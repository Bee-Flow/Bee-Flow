// The look of connected drive folders: the file-type mark (a page with a coloured band, the one place colour lives
// on a row), the neutral provider mark, and how sizes, dates and types read.

import { Cloud, Folder, Image as ImageIcon, Server } from 'lucide-react';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { DriveItem, DriveProvider } from '@/api/queries/driveFolders';

export type FileFamily = 'word' | 'excel' | 'ppt' | 'pdf' | 'image' | 'text' | 'other';

const EXT_FAMILY: Readonly<Record<string, FileFamily>> = {
    doc: 'word', docx: 'word', odt: 'word', rtf: 'word',
    xls: 'excel', xlsx: 'excel', xlsm: 'excel', ods: 'excel', csv: 'excel',
    ppt: 'ppt', pptx: 'ppt', odp: 'ppt',
    pdf: 'pdf',
    png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', heic: 'image',
    txt: 'text', md: 'text',
};

/** The family a file belongs to, from the server's viewer format or else its extension. */
export function familyOf(item: Pick<DriveItem, 'name' | 'format'>): FileFamily {
    const ext = (item.format || item.name.split('.').pop() || '').toLowerCase();
    return Object.hasOwn(EXT_FAMILY, ext) ? EXT_FAMILY[ext] : 'other';
}

/** How the viewer shows a file: from its own bytes, as the converter's pages, as a grid; null when it opens in the drive. */
export type ViewerKind = 'pdf' | 'image' | 'text' | 'pages' | 'grid';

const KIND_BY_EXT: Readonly<Record<string, ViewerKind>> = { csv: 'text', docx: 'pages', pptx: 'pages', xls: 'pages', xlsx: 'grid' };

/** The viewer of a file (a csv is shown as text although it belongs to the Excel family). */
export function viewerKindOf(item: Pick<DriveItem, 'name' | 'format'>): ViewerKind | null {
    const ext = (item.format || item.name.split('.').pop() || '').toLowerCase();
    if (Object.hasOwn(KIND_BY_EXT, ext)) return KIND_BY_EXT[ext];
    const family = familyOf(item);
    return family === 'pdf' || family === 'image' || family === 'text' ? family : null;
}

const MARK: Readonly<Record<'word' | 'excel' | 'ppt' | 'pdf', { letter: string; ink: string }>> = {
    word: { letter: 'W', ink: 'text-[var(--ui-info)]' },
    excel: { letter: 'X', ink: 'text-[var(--ui-success)]' },
    ppt: { letter: 'P', ink: 'text-[var(--ui-warning)]' },
    pdf: { letter: 'PDF', ink: 'text-[var(--ui-danger)]' },
};

/** The file-type mark, on no background. */
export function FileTypeGlyph({ family, size = 22 }: { family: FileFamily; size?: number }) {
    if (family === 'image') return <ImageIcon size={size} className="text-[var(--kind-app)]" aria-hidden="true" />;
    const mark = family === 'word' || family === 'excel' || family === 'ppt' || family === 'pdf' ? MARK[family] : null;
    const ink = mark ? mark.ink : 'text-[var(--text-tertiary)]';
    const wide = !!mark && mark.letter.length > 1;
    return (
        <svg width={size} height={Math.round(size * 1.15)} viewBox="0 0 20 23" className={ink} aria-hidden="true" data-family={family}>
            <path d="M3.5 1h9l5 5v14.5a1.5 1.5 0 0 1-1.5 1.5H3.5A1.5 1.5 0 0 1 2 20.5v-18A1.5 1.5 0 0 1 3.5 1z" className="fill-[var(--bg-card)]" stroke="currentColor" strokeWidth="1.4" />
            <path d="M12.5 1v4a1 1 0 0 0 1 1h4" fill="none" stroke="currentColor" strokeWidth="1.4" />
            {mark && (
                <>
                    <rect x="0.5" y="10.5" width={wide ? 15 : 11} height="8" rx="1.6" fill="currentColor" />
                    <text x={wide ? 8 : 6} y="16.6" textAnchor="middle" fontWeight="700" fontSize={wide ? 5.4 : 6.6} className="fill-[var(--bg-card)]">{mark.letter}</text>
                </>
            )}
        </svg>
    );
}

export function FolderGlyph({ size = 20 }: { size?: number }) {
    return <Folder size={size} className="text-[var(--text-secondary)]" aria-hidden="true" />;
}

/** The provider as a neutral outline mark: a cloud for OneDrive, a server for Nextcloud. No vendor logos. */
export function ProviderGlyph({ provider, size = 18 }: { provider: DriveProvider; size?: number }) {
    const Icon = provider === 'onedrive' ? Cloud : Server;
    return <Icon size={size} className="shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />;
}

export function providerName(t: TranslateFn, provider: DriveProvider): string {
    return t(provider === 'onedrive' ? 'documents_drives.provider.onedrive' : 'documents_drives.provider.nextcloud');
}

export function accessLabel(t: TranslateFn, access: 'read' | 'read_write'): string {
    return t(access === 'read_write' ? 'documents_drives.access.read_write' : 'documents_drives.access.read');
}

const TYPE_KEY: Readonly<Record<FileFamily, string>> = {
    word: 'documents_drives.live.type.word',
    excel: 'documents_drives.live.type.excel',
    ppt: 'documents_drives.live.type.ppt',
    pdf: 'documents_drives.live.type.pdf',
    image: 'documents_drives.live.type.image',
    text: 'documents_drives.live.type.text',
    other: 'documents_drives.live.type.other',
};

export function typeLabel(t: TranslateFn, item: Pick<DriveItem, 'name' | 'format' | 'type'>): string {
    return item.type === 'folder' ? t('documents_drives.live.type.folder') : t(TYPE_KEY[familyOf(item)]);
}

/** "4 KB", "2.6 MB"; nothing for a folder or an unknown size. */
export function formatSize(bytes: number | null, locale: string): string {
    if (bytes === null || !Number.isFinite(bytes)) return '';
    const fmt = (n: number, digits: number) => n.toLocaleString(locale, { maximumFractionDigits: digits });
    if (bytes >= 1024 ** 3) return `${fmt(bytes / 1024 ** 3, 1)} GB`;
    if (bytes >= 1024 ** 2) return `${fmt(bytes / 1024 ** 2, 1)} MB`;
    return `${fmt(Math.max(1, Math.round(bytes / 1024)), 0)} KB`;
}

/** "today 10:42", "yesterday 16:20", else "12 Nov" (with the year when it is not this year). */
export function formatChanged(t: TranslateFn, iso: string | null, locale: string, now: Date = new Date()): string {
    if (!iso) return '';
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) return '';
    const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diff = Math.round((day(now) - day(at)) / 86_400_000);
    if (diff === 0) return t('documents_drives.live.today', { time });
    if (diff === 1) return t('documents_drives.live.yesterday', { time });
    const sameYear = at.getFullYear() === now.getFullYear();
    return at.toLocaleDateString(locale, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** The neutral badge of the Documents design: a white pill with a neutral border. */
export const BADGE = 'inline-flex items-center px-2 py-px rounded-full border border-[var(--ui-border-strong)] bg-[var(--bg-card)] text-[11.5px] text-[var(--ui-text)] whitespace-nowrap';
