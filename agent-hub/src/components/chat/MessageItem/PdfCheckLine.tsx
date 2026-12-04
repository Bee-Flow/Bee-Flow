// The fact check on a PDF card (server core/documents/factsCheck.mts cardCheck): a quiet line when every amount,
// name and condition of the original is in the new PDF; when not, one clear line that opens to the list. A newer server
// also lists labels the new PDF renamed and texts it added, with the totals in `counts` (its lists stop at 20); the line
// then says those counts. Differences alone (a value changed, a label renamed, a text added: what an edit makes) read as
// a calm summary; only something of the original that is missing, or a placeholder left, is a warning. The values are
// the person's own; they come with the card and are never sent anywhere from here.
import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, FileDiff } from 'lucide-react';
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
    /** Labels of the original (a heading, a column header) the new PDF calls otherwise: `text` was, `now` is. */
    changedLabels?: PdfCheckIssue[];
    /** Texts the new PDF has that the original has not. */
    added?: PdfCheckIssue[];
    wordForWord?: boolean;
    /** The totals (the lists stop at 20). */
    counts?: { missing?: number; changed?: number; changedLabels?: number; added?: number; reworded?: number };
}

const list = <T,>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);
/** An item's text as one line: a table's cells arrive joined by a tab. */
const flat = (text: string | undefined): string => (text ?? '').split('\t').join(' ');

/** Every point to look at, as a sentence in the reader's language. */
function checkPoints(check: PdfCheck, t: TranslateFn): string[] {
    return [
        ...list(check.missing).map((m) => t('chat_pdf_card.missing', 'Missing: {text}', { text: m.text ?? '' })),
        ...list(check.changed).map((c) => t('chat_pdf_card.changed', 'Changed: {text} → {now}', { text: c.text ?? '', now: c.now ?? '' })),
        ...list(check.changedLabels).map((c) => t('chat_pdf_card.label_renamed', 'Label renamed: {text} → {now}', { text: flat(c.text), now: flat(c.now) })),
        ...list(check.added).map((a) => t('chat_pdf_card.added', 'Added: {text}', { text: flat(a.text) })),
        ...list(check.placeholders).map((p) => t('chat_pdf_card.placeholder', 'Not filled in: {text}', { text: p })),
        ...list(check.reworded).map((r) => t('chat_pdf_card.reworded', 'Worded differently: {text}', { text: r.text ?? '' })),
        ...list(check.fewer).map((f) => t('chat_pdf_card.fewer', 'Fewer times: {text} ({now} instead of {count})', { text: f.text ?? '', now: f.nowCount ?? 0, count: f.count ?? 0 })),
    ];
}

const COUNT_WORDS: ReadonlyArray<[keyof NonNullable<PdfCheck['counts']>, string, string, string, string]> = [
    ['changedLabels', 'chat_pdf_card.count_label_one', '1 label renamed', 'chat_pdf_card.count_labels', '{count} labels renamed'],
    ['added', 'chat_pdf_card.count_added_one', '1 text added', 'chat_pdf_card.count_added', '{count} texts added'],
    ['missing', 'chat_pdf_card.count_missing_one', '1 missing', 'chat_pdf_card.count_missing', '{count} missing'],
    ['changed', 'chat_pdf_card.count_changed_one', '1 changed', 'chat_pdf_card.count_changed', '{count} changed'],
    ['reworded', 'chat_pdf_card.count_reworded_one', '1 worded differently', 'chat_pdf_card.count_reworded', '{count} worded differently'],
];

/** "2 labels renamed, 1 text added, 1 missing" from the server's totals; null for a check without them. */
function countsText(check: PdfCheck, t: TranslateFn): string | null {
    const counts = check.counts;
    if (!counts || typeof counts !== 'object') return null;
    const parts = COUNT_WORDS.flatMap(([field, oneKey, one, manyKey, many]) => {
        const n = Number(counts[field]) || 0;
        if (n <= 0) return [];
        return [n === 1 ? t(oneKey, one) : t(manyKey, many, { count: n })];
    });
    return parts.length ? parts.join(', ') : null;
}

/** The quiet line of a check that found nothing. */
function okLine(check: PdfCheck, name: string, t: TranslateFn): string {
    const facts = check.facts ?? 0;
    if (check.sourceEmpty) return t('chat_pdf_card.check_unreadable', '{name} has no readable text, so nothing could be checked', { name });
    if (facts > 1) return t('chat_pdf_card.check_ok', 'All {count} amounts and names match {name}', { count: facts, name });
    if (facts === 1) return t('chat_pdf_card.check_ok_one', 'The amount or name in {name} matches', { name });
    return t('chat_pdf_card.check_ok_text', 'Everything matches {name}', { name });
}

/** Something of the original is not in the new PDF, or a placeholder was left: a warning, not a summary of changes. */
function lost(check: PdfCheck): boolean {
    return list(check.missing).length > 0 || list(check.placeholders).length > 0 || (Number(check.counts?.missing) || 0) > 0;
}

/** The box's line: a calm summary of the differences, or a warning when something of the original is lost. */
function boxTitle(check: PdfCheck, name: string, warn: boolean, points: number, t: TranslateFn): string {
    const counted = countsText(check, t);
    if (!warn) {
        if (counted) return t('chat_pdf_card.changes_counts', 'Compared with {name}: {counts}', { name, counts: counted });
        return points === 1
            ? t('chat_pdf_card.changes_one', 'Compared with {name}: 1 difference', { name })
            : t('chat_pdf_card.changes', 'Compared with {name}: {count} differences', { name, count: points });
    }
    if (counted) return t('chat_pdf_card.check_counts', 'Checked against {name}: {counts}', { name, counts: counted });
    return points === 1
        ? t('chat_pdf_card.check_warn_one', 'Checked against {name}: 1 thing to look at', { name })
        : t('chat_pdf_card.check_warn', 'Checked against {name}: {count} things to look at', { name, count: points });
}

export default function PdfCheckLine({ check }: { check?: PdfCheck | null }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    if (!check || typeof check !== 'object') return null;
    const name = check.source || '';
    // A note about fewer repeats alone is no problem: the line stays quiet.
    const points = checkPoints(check, t);
    const problems = points.length - list(check.fewer).length;
    // A renamed label or an added text is something to look at, even when every fact is there.
    const notes = list(check.changedLabels).length + list(check.added).length;
    if ((check.ok !== false && notes === 0) || problems === 0) {
        return (
            <div className="flex items-center gap-1.5 px-3 pb-2.5 text-[11px] text-[var(--text-secondary)]" data-testid="pdf-check-ok">
                <CheckCircle2 size={13} aria-hidden="true" className="shrink-0 text-[var(--success-ink)]" />
                <span className="min-w-0 truncate">{okLine(check, name, t)}</span>
            </div>
        );
    }
    const warn = lost(check);
    const title = boxTitle(check, name, warn, points.length, t);
    const box = warn
        ? 'border-[var(--warning)] bg-[color-mix(in_srgb,var(--warning)_10%,transparent)]'
        : 'border-[var(--ui-border)] bg-[var(--ui-bg-subtle)]';
    return (
        <div className={`mx-3 mb-2.5 rounded-lg border ${box} text-xs text-[var(--text-primary)]`} data-testid={warn ? 'pdf-check-warn' : 'pdf-check-changes'}>
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
                className={`flex w-full items-center gap-1.5 px-2.5 py-2 text-left ${warn ? 'font-medium' : ''}`}>
                {warn
                    ? <AlertTriangle size={13} aria-hidden="true" className="shrink-0 text-[var(--warning-ink)]" />
                    : <FileDiff size={13} aria-hidden="true" className="shrink-0 text-[var(--text-secondary)]" />}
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
