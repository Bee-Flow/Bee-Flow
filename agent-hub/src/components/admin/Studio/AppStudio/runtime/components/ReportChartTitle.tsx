import { ChevronDown, ScanSearch } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { ReportScope } from '../reportOwners';
import { drillStepsOf } from '../reportOwners';
import { drillDepth, drillLevels } from '../reportClauses';
import type { ChartProps, ChartRow, SeriesSpec } from './AppChart.types';

/** A date axis must never discard category names that happen to look unlike dates. */
export function drillPlot(props: ChartProps, scope: ReportScope | undefined, id: string): ChartProps {
    const steps = drillStepsOf(scope, id);
    if (!steps.length || !props.drill) return props;
    const levels = drillLevels(props.drill);
    const depth = drillDepth(levels, steps);
    if (!depth || !levels[depth]) return props;
    const date = levels[depth].date;
    if (!!date === !!levels[0].date) return props;
    if (date) return { ...props, xType: 'time', orientation: 'vertical', chartType: 'area' };
    return { ...props, xType: 'category', chartType: 'bar', orientation: 'horizontal' };
}

interface Props {
    title?: string | null;
    fitted: boolean;
    rows: ChartRow[];
    series: SeriesSpec[];
    xKey: string;
    label: (value: unknown) => string;
    onPoint?: (row: unknown, key?: string | null) => void;
}

/** All actions are reachable without aiming at a bar or a small point, including on touch screens. */
export default function ReportChartTitle({ title, fitted, rows, series, xKey, label, onPoint }: Props) {
    const { t } = useTranslation();
    if (!onPoint) return title ? (
        <div className={`text-sm font-semibold mb-2${fitted ? ' shrink-0' : ''} text-[var(--text-primary)] bfa-chart__title`}>{title}</div>
    ) : null;
    const explore = t('studio_workspace.chart_inspect', 'Explore');
    const groups = rows.map((row) => label(row[xKey]) || t('studio_workspace.chart_blank', 'Empty'));
    return (
        <div className={`mb-2 flex items-center justify-between gap-2${fitted ? ' shrink-0' : ''}`}>
            {title ? <div className="text-sm font-semibold text-[var(--text-primary)] bfa-chart__title">{title}</div> : null}
            {rows.length > 0 && series.length > 0 && <label
                className="relative ms-auto inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-default)] px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] focus-within:ring-2 focus-within:ring-[var(--app-primary)]">
                <ScanSearch size={14} aria-hidden />{explore}<ChevronDown size={12} aria-hidden />
                <select className="absolute inset-0 w-full cursor-pointer opacity-0" value="" aria-label={t('studio_workspace.chart_choose', 'Explore a value in {title}', { title: title || explore })}
                    onChange={(e) => {
                        const [i, j] = e.target.value.split('/').map(Number);
                        if (rows[i] && series[j]) onPoint(rows[i], series[j].key);
                    }}>
                    <option value="" disabled>{explore}</option>
                    {groups.flatMap((name, i) => series.map((item, j) => <option key={i + '/' + j} value={i + '/' + j}>
                        {series.length > 1 ? name + ' · ' + (item.label || item.key) : name}
                    </option>))}
                </select>
            </label>}
        </div>
    );
}
