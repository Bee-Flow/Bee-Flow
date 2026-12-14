/**
 * The numbers of a measure or a variant before it is saved: per month (the month in the reader's
 * language), the months before those and the rows without a date on lines of their own, and the
 * total of every row the measure counts (measurePreview.ts). Shown in the panel that changes it, so a person sees what the change
 * counts before it lands on a screen. When a summary table answered, it says which one.
 */
import useTranslation from '@/hooks/useTranslation';
import { periodTitle } from '../runtime/components/chartPeriodLabels';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { Preview, PreviewRow } from './measurePreview';
import { measureWriter } from './measureFormat';
import type { Measure } from './measuresModel';
import { summaryByText } from '../warehouse/models/speedWords';

export interface NumbersPreviewProps {
    format?: Measure['format'];
    definition?: unknown;
    preview: Preview | undefined;
    loading: boolean;
    error: string | null;
    /** Why there is nothing to show yet (the form is not complete). */
    waiting?: string | null;
}

/** The words of one line: its month, the months before, the rows without a date, or the total. */
function lineLabel(r: PreviewRow, locale: string, t: TranslateFn): string {
    if (r.period) return periodTitle(r.period, locale);
    if (r.kind === 'earlier') return t('studio_measures.preview_earlier', 'Earlier');
    if (r.kind === 'undated') return t('studio_measures.preview_undated', 'Without a date');
    return t('studio_measures.preview_total', 'Total');
}

/** What the numbers leave out, and the summary table that answered them in place of the measure's table. */
function PreviewNotes({ preview, t }: { preview: Preview; t: TranslateFn }) {
    const from = preview.answeredFrom;
    return (
        <>
            {from ? (
                <p className="text-xs text-[var(--ui-text-muted)]" data-testid="answered-from">{t('studio_measures.answered_from', 'Answered from {what} ({name}): the same numbers, read faster.', { what: summaryByText(from.level, from.by, t), name: from.name })}</p>
            ) : null}
            {preview.leavesOut ? (
                <p className="text-xs text-[var(--ui-text-muted)]">{t('studio_measures.preview_leaves_out', 'These numbers leave out the rule the AI builder wrote; once you save, the measure counts with it again.')}</p>
            ) : null}
        </>
    );
}

export default function NumbersPreview({ preview, loading, error, waiting = null, format, definition }: NumbersPreviewProps) {
    const { t, locale } = useTranslation();
    const number = preview?.percent ? new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format : measureWriter(format, locale, definition);
    let body;
    if (waiting) body = <p className="text-sm text-[var(--ui-text-muted)]">{waiting}</p>;
    else if (error) body = <p className="text-sm text-[var(--ui-danger)]" role="alert">{error}</p>;
    else if (loading || !preview) body = <p className="text-sm text-[var(--ui-text-muted)]">{t('studio_measures.preview_loading', 'Counting…')}</p>;
    else if (preview.rows.length === 0) body = <p className="text-sm text-[var(--ui-text-muted)]">{t('studio_measures.preview_empty', 'There are no rows to count yet.')}</p>;
    else {
        body = (
            <table className="w-full text-sm">
                <tbody>
                    {preview.rows.map((r, i) => (
                        <tr key={r.period ?? `${r.kind ?? 'line'}-${i}`} className={`border-b border-[var(--border-default)] last:border-b-0${r.kind === 'total' ? ' font-medium' : ''}`}>
                            <td className="py-1 pr-3 text-[var(--text-secondary)]">{lineLabel(r, locale, t)}</td>
                            <td className="py-1 text-right tabular-nums text-[var(--text-primary)]">{r.value === null ? '–' : number(r.value)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        );
    }
    return (
        <section className="flex flex-col gap-1" data-testid="numbers-preview" aria-live="polite">
            <h3 className="text-xs font-medium text-[var(--ui-text-muted)]">{t('studio_measures.preview', 'The numbers before you save')}</h3>
            {body}
            {preview && !waiting && !error ? <PreviewNotes preview={preview} t={t} /> : null}
        </section>
    );
}
