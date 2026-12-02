// Under a user message: "Pages shown to the AI with N values covered", where the "picture not checked"
// pill shows. Open, it says per file which pages went as pictures and how many were not shown.
import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { pagesText, type FilePicturesRow } from '@/hooks/useChatEngine/filePictureRows';

type Translate = (key: string, fallback?: string | Record<string, unknown>, params?: Record<string, unknown>) => string;

export default function FilePicturesBadge({ rows, t }: { rows: readonly FilePicturesRow[]; t: Translate }) {
    const [open, setOpen] = useState(false);
    if (!rows.length) return null;
    const count = rows.reduce((n, r) => n + r.count, 0);
    const notShown = rows.reduce((n, r) => n + r.pagesNotShown, 0);
    const label = count === 1
        ? t('file_pictures.pages_covered_one', 'Pages shown to the AI with 1 value covered')
        : t('file_pictures.pages_covered', 'Pages shown to the AI with {count} values covered', { count });
    return (
        <span className="inline-flex flex-col items-end gap-1" data-testid="file-pictures-row">
            <button
                type="button"
                onClick={() => setOpen((o) => !o)}
                aria-expanded={open}
                title={t('file_pictures.pages_covered_tooltip', 'Privacy Shield found the personal data on these pages and covered it before the AI saw them.')}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border-primary)] bg-[var(--bg-secondary)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
                <ShieldCheck className="size-2.5" aria-hidden="true" />
                <span>{label}</span>
            </button>
            {open && (
                <ul className="max-w-72 text-right text-[11px] leading-snug text-[var(--text-secondary)]" data-testid="file-pictures-lines">
                    {rows.map((r, i) => (
                        <li key={`${r.filename}-${i}`}>
                            {t('file_pictures.pages_covered_line', '{filename}: page {pages} went to the AI as a picture, with {count} values covered by Privacy Shield',
                                { filename: r.filename, pages: pagesText(r.pagesShown), count: r.count })}
                        </li>
                    ))}
                    {notShown > 0 && (
                        <li>{t('file_pictures.pages_not_shown_line', '{count} pages were not shown to the AI, because Privacy Shield could not check them', { count: notShown })}</li>
                    )}
                </ul>
            )}
        </span>
    );
}
