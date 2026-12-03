// Small pieces every list of files shares: the file-type glyph, a neutral tag, and a name with what was searched
// for marked. Neutral on purpose: no coloured fills; the glyph alone carries the type.
import { cx, TEXT_XS } from '@/ui/cx';

export type FileKind = 'word' | 'spreadsheet' | 'presentation' | 'pdf' | 'file';

/** The marks the file cards in the answers use, so a file looks the same everywhere. */
const KIND_MARK: Record<FileKind, string> = { presentation: '📊', word: '📝', spreadsheet: '📗', pdf: '📕', file: '📄' };

export function FileKindMark({ kind, small = false }: { kind: FileKind; small?: boolean }) {
    return (
        <span aria-hidden="true" data-file-kind={kind} className={cx('flex shrink-0 items-center justify-center', small ? 'w-5 text-sm' : 'w-7 text-lg')}>
            {KIND_MARK[kind]}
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

/** The name with every place it matches the search in bold. */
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
    return <>{parts.map((p, i) => (p.hit ? <mark key={i} className="rounded-sm bg-[var(--ui-bg-subtle)] font-semibold text-inherit">{p.text}</mark> : <span key={i}>{p.text}</span>))}</>;
}

/** Whether a name contains the search (no search: everything matches). */
export const matches = (name: string, query: string): boolean => name.toLowerCase().includes(query.trim().toLowerCase());
