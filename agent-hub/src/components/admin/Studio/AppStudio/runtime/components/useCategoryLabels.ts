/**
 * The labels of a chart's categories (chartPeriodLabels.ts): period keys read in the person's language,
 * else the app's, for every plot that shows them (the category axis of upright and horizontal
 * charts, the slices of a pie or donut) and the tooltip.
 */
import { useMemo } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { localeDateArgs } from '../appFormat';
import { periodLabeler, periodTitler } from './chartPeriodLabels';
import type { WeekWord } from './chartPeriodLabels';

export default function useCategoryLabels(values: readonly unknown[], appFormat: unknown): { label: (v: unknown) => string; title: (v: unknown) => string } {
    const { t, locale: sessionLocale } = useTranslation();
    // A month on an axis reads in the person's language, as every label around it does; the app's language when the session names none.
    const locale = sessionLocale || localeDateArgs(appFormat, {})[0] || undefined;
    const key = JSON.stringify(values);
    return useMemo(() => {
        const week: WeekWord = (n, year) => (year === null
            ? t('studio_measures.chart_week', 'Week {n}', { n })
            : t('studio_measures.chart_week_year', 'Week {n}, {year}', { n, year }));
        const list = JSON.parse(key) as unknown[];
        return { label: periodLabeler(list, locale, week), title: periodTitler(list, locale, week) };
    }, [key, locale, t]);
}
