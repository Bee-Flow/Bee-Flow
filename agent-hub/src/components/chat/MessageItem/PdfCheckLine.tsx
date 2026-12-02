// The fact check on a PDF card (server core/documents/factsCheck.mts cardCheck): a quiet line when every amount,
// name and condition of the original is in the new PDF; when not, one clear line that opens to the list. The values are the
// person's own; they come with the card and are never sent anywhere from here.
import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';

interface PdfCheckIssue { kind?: string; text?: string; now?: string; count?: number; nowCount?: number }

export interface PdfCheck {
    ok?: boolean;
    source?: string;
    facts?: number;
    kept?: number;
    missing?: PdfCheckIssue[];
    changed?: PdfCheckIssue[];
    fewer?: PdfCheckIssue[];
    reworded?: PdfCheckIssue[];
    placeholders?: string[];
    sourceEmpty?: boolean;
}

const list = <T,>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);

/** Every point to look at, as a sentence in the reader's language. */
function checkPoints(check: PdfCheck, t: TranslateFn): string[] {
    return [
        ...list(check.missing).map((m) => t('chat_pdf_card.missing', 'Missing: {text}', { text: m.text ?? '' })),
        ...list(check.changed).map((c) => t('chat_pdf_card.changed', 'Changed: {text} → {now}', { text: c.text ?? '', now: c.now ?? '' })),
        ...list(check.placeholders).map((p) => t('chat_pdf_card.placeholder', 'Not filled in: {text}', { text: p })),
        ...list(check.reworded).map((r) => t('chat_pdf_card.reworded', 'Worded differently: {text}', { text: r.text ?? '' })),
        ...list(check.fewer).map((f) => t('chat_pdf_card.fewer', 'Fewer times: {text} ({now} instead of {count})', { text: f.text ?? '', now: f.nowCount ?? 0, count: f.count ?? 0 })),
    ];
}

/** The quiet line of a check that found nothing. */
function okLine(check: PdfCheck, name: string, t: TranslateFn): string {
    const facts = check.facts ?? 0;
    if (check.sourceEmpty) return t('chat_pdf_card.check_unreadable', '{name} has no readable text, so nothing could be checked', { name });
    if (facts > 1) return t('chat_pdf_card.check_ok', 'All {count} amounts and names match {name}', { count: facts, name });
    if (facts === 1) return t('chat_pdf_card.check_ok_one', 'The amount or name in {name} matches', { name });
    return t('chat_pdf_card.check_ok_text', 'Everything matches {name}', { name });
}

export default function PdfCheckLine({ check }: { check?: PdfCheck | null }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    if (!check || typeof check !== 'object') return null;
    const name = check.source || '';
    // A note about fewer repeats alone is no problem: the line stays quiet.
    const points = checkPoints(check, t);
    const problems = points.length - list(check.fewer).length;
    if (check.ok !== false || problems === 0) {
        return (
            <div className="flex items-center gap-1.5 px-3 pb-2.5 text-[11px] text-[var(--text-secondary)]" data-testid="pdf-check-ok">
                <CheckCircle2 size={13} aria-hidden="true" className="shrink-0 text-[var(--success-ink)]" />
                <span className="min-w-0 truncate">{okLine(check, name, t)}</span>
            </div>
        );
    }
    const title = points.length === 1
        ? t('chat_pdf_card.check_warn_one', 'Checked against {name}: 1 thing to look at', { name })
        : t('chat_pdf_card.check_warn', 'Checked against {name}: {count} things to look at', { name, count: points.length });
    return (
        <div className="mx-3 mb-2.5 rounded-lg border border-[var(--warning)] bg-[color-mix(in_srgb,var(--warning)_10%,transparent)] text-xs text-[var(--text-primary)]" data-testid="pdf-check-warn">
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
                className="flex w-full items-center gap-1.5 px-2.5 py-2 text-left font-medium">
                <AlertTriangle size={13} aria-hidden="true" className="shrink-0 text-[var(--warning-ink)]" />
                <span className="min-w-0 flex-1">{title}</span>
                <ChevronDown size={13} aria-hidden="true" className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
            {open && (
                <ul className="list-disc space-y-0.5 pb-2 pl-7 pr-2.5" data-testid="pdf-check-list">
                    {points.map((point, i) => <li key={i} className="break-words">{point}</li>)}
                </ul>
            )}
        </div>
    );
}
