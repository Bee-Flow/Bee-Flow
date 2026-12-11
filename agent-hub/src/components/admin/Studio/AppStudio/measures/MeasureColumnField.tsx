/**
 * A field of a component that names a column of its `measures` source (a chart's axis, a series):
 * a list of the columns the read really returns, by their plain names (measureColumns.ts). No
 * typing: a name that is not in the numbers would draw nothing. A value from before that the
 * numbers no longer have is shown as such, so the person sees why the chart is empty.
 */
import { useCallback, useContext } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import FormField from '@/components/shared/FormField';
import { controlSurfaceClass } from '@/components/automation/Builder/flow/settings/formStyles';
import { followColumns, measureColumns } from './measureColumns';
import type { MeasureColumn, SeriesItem } from './measureColumns';
import type { MeasureModel } from './measuresModel';
import useMeasureModel, { measureModelKey } from './useMeasureModel';

/** The columns a measures binding answers with, by their names; empty for any other source. */
export function useMeasureColumns(appId: string | null, source: unknown): MeasureColumn[] {
    const { t } = useTranslation();
    const model = useMeasureModel(appId);
    return measureColumns(source, model.data, t);
}

/**
 * The patch of a chart whose source changes to `next`: the source, and the axis and series that
 * follow the measures (measureColumns.followColumns). Any other source changes the source alone.
 * The model is the one the measure picker read (its cache): no read of its own, so the chart's
 * inspector fetches nothing for a chart that is not on measures.
 */
export function useFollowMeasureColumns(appId: string | null): (props: { source?: unknown; xKey?: string; series?: readonly SeriesItem[] }, next: unknown) => Record<string, unknown> {
    const { t } = useTranslation();
    const client = useContext(QueryClientContext);
    return useCallback((props, next) => {
        const model = client?.getQueryData<MeasureModel | null>(measureModelKey(appId)) ?? null;
        const followed = followColumns(props, measureColumns(props.source, model, t), measureColumns(next, model, t));
        return { source: next, ...(followed ?? {}) };
    }, [appId, client, t]);
}

export interface MeasureColumnFieldProps {
    appId: string | null;
    source: unknown;
    label?: ReactNode;
    hint?: ReactNode;
    ariaLabel: string;
    value?: string | null;
    disabled?: boolean;
    onChange: (value: string) => void;
}

/** The inspector's select look (inspector/panels/kit INPUT_CLS), without importing the kit that imports this field. */
const SELECT_CLS = controlSurfaceClass('w-full px-3 py-2 text-sm disabled:opacity-50 disabled:cursor-not-allowed', { strongBorder: true });

export default function MeasureColumnField({ appId, source, label = null, hint, ariaLabel, value, disabled = false, onChange }: MeasureColumnFieldProps) {
    const { t } = useTranslation();
    const columns = useMeasureColumns(appId, source);
    const known = !value || columns.some((c) => c.key === value);
    return (
        <FormField label={label} hint={hint}>
            <select className={SELECT_CLS} value={value || ''} disabled={disabled} aria-label={ariaLabel} onChange={(e) => onChange(e.target.value)}>
                <option value="">{t('studio_measures.pick_column', 'Pick what it shows')}</option>
                {known ? null : <option value={value || ''}>{t('studio_measures.column_gone', '{name} (not in these numbers)', { name: value })}</option>}
                {columns.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
        </FormField>
    );
}
