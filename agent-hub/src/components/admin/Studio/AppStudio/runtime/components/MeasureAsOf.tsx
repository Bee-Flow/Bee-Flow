import useTranslation from '@/hooks/useTranslation';

/**
 * "As of 10-12-2026 09:30" under a stat or a chart bound to measures: the moment the numbers
 * were computed. A cached answer is honest about its age this way; nothing is shown before the
 * first answer, or for a binding that is not a measures binding.
 *
 * In a report the same quiet line also says what else filters the numbers ("Filtered by Region:
 * South") and which filters of the screen they are not narrowed by ("Not filtered by Region"): the
 * visual could not follow them, and a viewer should never read a total as a filtered one by mistake.
 */
export default function MeasureAsOf({ asOf, skipped, filteredBy }: { asOf?: string | null; skipped?: readonly string[]; filteredBy?: readonly string[] }) {
    const { t, locale } = useTranslation();
    const at = asOf ? new Date(asOf) : null;
    const time = at && !Number.isNaN(at.getTime()) ? at.toLocaleString(locale || undefined, { dateStyle: 'short', timeStyle: 'short' }) : null;
    const names = (skipped ?? []).filter(Boolean);
    const applied = (filteredBy ?? []).filter(Boolean);
    const parts = [
        time ? <span key="time">{t('studio_measures.as_of', 'As of {time}', { time })}</span> : null,
        applied.length ? <span key="applied" data-app-filtered-by={applied.join(',')}>{t('studio_reports.filtered_by', 'Filtered by {filters}', { filters: applied.join(', ') })}</span> : null,
        names.length ? <span key="skipped" data-app-context-skipped={names.join(',')}>{t('studio_reports.not_filtered_by', 'Not filtered by {names}', { names: new Intl.ListFormat(locale || undefined, { style: 'long', type: 'conjunction' }).format(names) })}</span> : null,
    ].filter(Boolean);
    if (parts.length === 0) return null;
    return (
        <div className="text-[11px] text-[var(--text-muted)] bfa-measure__as-of" data-app-measure-as-of={asOf ?? undefined}>
            {parts.flatMap((part, i) => (i === 0 ? [part] : [' · ', part]))}
        </div>
    );
}
