/**
 * The sentence above a measures source in the inspector: what it shows, by the names of the
 * measures and how each is shown, and what it is split by ("Showing: Won revenue · Change in %
 * from the previous period, per Closed per month."). Never a key.
 */
import useTranslation from '@/hooks/useTranslation';
import { useMeasureColumns } from './MeasureColumnField';

export default function MeasuresSentence({ appId, binding }: { appId: string | null; binding: unknown }) {
    const { t } = useTranslation();
    const columns = useMeasureColumns(appId, binding);
    const and = t('studio_apps_panels.binding.and_join', ' and ');
    const names = columns.filter((c) => c.kind === 'measure').map((c) => c.label).join(and);
    const by = columns.filter((c) => c.kind === 'by').map((c) => c.label).join(and);
    if (!names) return <>{t('studio_measures.sentence_unset', 'Measures: pick them below.')}</>;
    return <>{by ? t('studio_measures.sentence_by', 'Showing: {names}, split by {by}.', { names, by }) : t('studio_measures.sentence', 'Showing: {names}.', { names })}</>;
}
