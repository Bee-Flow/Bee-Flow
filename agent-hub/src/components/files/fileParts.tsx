// Small pieces every list of files shares: the file-type glyph, a neutral tag, and a name with what was searched
// for marked. Neutral on purpose: no coloured fills; the glyph alone carries the type.
import { BookOpen, File, FileSpreadsheet, FileText, FileType, Image, Presentation, type LucideIcon } from 'lucide-react';
import { cx, TEXT_XS } from '@/ui/cx';

export type FileKind = 'word' | 'spreadsheet' | 'presentation' | 'pdf' | 'image' | 'notebook' | 'file';

/** One glyph per file type, the same in every place a file is listed: answer cards, attachments, the Files menu and
 * overview, the file panel's header. */
const KIND_GLYPH: Record<FileKind, LucideIcon> = {
    presentation: Presentation, word: FileText, spreadsheet: FileSpreadsheet, pdf: FileType, image: Image, notebook: BookOpen, file: File,
};

/** The type's own ink, where a list shows the glyph in colour (Documents): the only colour on a row, never a fill. */
const KIND_INK: Record<FileKind, string> = {
    word: 'text-[var(--ui-info)]', spreadsheet: 'text-[var(--ui-success)]', presentation: 'text-[var(--ui-warning)]', pdf: 'text-[var(--ui-danger)]',
    image: 'text-[var(--ui-text-muted)]', notebook: 'text-[var(--ui-accent-ink)]', file: 'text-[var(--text-secondary)]',
};

const KIND_BY_ENDING: ReadonlyArray<[string[], FileKind]> = [
    [['.docx', '.docm', '.doc', '.odt', '.rtf'], 'word'], [['.xlsx', '.xlsm', '.xls', '.ods', '.csv'], 'spreadsheet'],
    [['.pptx', '.pptm', '.ppt', '.odp'], 'presentation'], [['.pdf'], 'pdf'],
    [['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.tif', '.tiff', '.heic', '.avif'], 'image'],
];
const CARD_KIND: Record<string, FileKind> = { word: 'word', spreadsheet: 'spreadsheet', presentation: 'presentation', pdf: 'pdf' };

/** A Word document, a workbook, a deck, a PDF, a picture or another file, by its name, else by the kind its card names. */
export function fileKindOf(name: unknown, cardKind?: unknown): FileKind {
    const n = typeof name === 'string' ? name.toLowerCase() : '';
    return KIND_BY_ENDING.find(([endings]) => endings.some((e) => n.endsWith(e)))?.[1] ?? CARD_KIND[typeof cardKind === 'string' ? cardKind : ''] ?? 'file';
}

/** The file type's glyph on its own: no tinted square; the secondary text colour, or with `inked` the type's own colour. */
export function FileKindMark({ kind, small = false, inked = false }: { kind: FileKind; small?: boolean; inked?: boolean }) {
    const Glyph = KIND_GLYPH[kind];
    return (
        <span aria-hidden="true" data-file-kind={kind} className={cx('flex shrink-0 items-center justify-center', inked ? KIND_INK[kind] : 'text-[var(--text-secondary)]', small ? 'w-5' : 'w-7')}>
            <Glyph className={small ? 'size-4' : 'size-5'} strokeWidth={1.75} />
        </span>
    );
}

/**
 * The name on one line, cut in the middle: the start shortens, the last characters and the extension stay. A space at
 * the cut ends the first part (kept in sight there), so a shortened start runs straight into the end without a gap.
 */
export function MiddleName({ name }: { name: string }) {
    const dot = name.lastIndexOf('.');
    let cut = name.length - Math.min(name.length, dot > 0 ? name.length - dot + 4 : 6);
    while (cut < name.length && /\s/.test(name.charAt(cut))) cut += 1;
    return (
        <span className="flex min-w-0">
            <span className="min-w-0 overflow-hidden text-ellipsis whitespace-pre">{name.slice(0, cut)}</span>
            <span className="shrink-0 whitespace-pre">{name.slice(cut)}</span>
        </span>
    );
}

/** "Newest", "Original": a quiet tag with a neutral border and the normal text colour. */
export function NeutralTag({ label }: { label: string }) {
    return (
        <span className={cx('inline-flex shrink-0 items-center rounded-full border border-[var(--ui-border-strong)] px-1.5 leading-4 text-[var(--ui-text)]', TEXT_XS)}>
            {label}
        </span>
    );
}

/** The name with every place it matches the search bold and underlined (no coloured highlight). */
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
    return <>{parts.map((p, i) => (p.hit ? <mark key={i} className="bg-transparent font-semibold text-inherit underline underline-offset-2">{p.text}</mark> : <span key={i}>{p.text}</span>))}</>;
}

/** Whether a name contains the search (no search: everything matches). */
export const matches = (name: string, query: string): boolean => name.toLowerCase().includes(query.trim().toLowerCase());
