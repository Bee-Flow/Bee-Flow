import useTranslation from '@/hooks/useTranslation';

/**
 * "As of 10-12-2026 09:30" under a stat or a chart bound to measures: the moment the numbers
 * were computed. A cached answer is honest about its age this way; nothing is shown before the
 * first answer, or for a binding that is not a measures binding.
 */
export default function MeasureAsOf({ asOf }: { asOf?: string | null }) {
    const { t, locale } = useTranslation();
    if (!asOf) return null;
    const at = new Date(asOf);
    if (Number.isNaN(at.getTime())) return null;
    const time = at.toLocaleString(locale || undefined, { dateStyle: 'short', timeStyle: 'short' });
    return (
        <div className="text-[11px] text-[var(--text-muted)] bfa-measure__as-of" data-app-measure-as-of={asOf}>
            {t('studio_measures.as_of', 'As of {time}', { time })}
        </div>
    );
}
