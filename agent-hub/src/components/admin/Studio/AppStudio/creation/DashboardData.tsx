import { Sigma } from 'lucide-react';
import { DASHBOARD_COLUMNS, DASHBOARD_MEASURES, canDisplay, canSum } from '@shared/appDefinition/dashboard.mjs';
import useTranslation from '@/hooks/useTranslation';
import { Select, TextField } from '@/ui/fields';
import { COMMON_CURRENCIES } from '../tables/fieldDisplay';
import { FieldIcon } from '../tables/FieldIcon';
import { chooseMetrics, dashboardGroups } from './dashboardModel';
import type { Choices } from './DashboardAppearance';

const currencies = [...new Set<string>([...COMMON_CURRENCIES, ...(typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : [])])];

function Aggregates({ table, spec, patch }: Choices) {
    const { t } = useTranslation();
    const numbers = table.fields.filter(canSum);
    return (
        <>
            <label>{t('studio_workspace.dashboard_value', 'Summarise')}
                <Select value={spec.value || ''} onChange={(e) => patch({ value: e.target.value, currency: undefined })}>
                    <option value="">{t('studio_workspace.dashboard_rows', 'Record count only')}</option>
                    {numbers.map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
                </Select>
            </label>
            {!!spec.value && <label>{t('studio_workspace.display_number', 'Show as')}
                <Select value={spec.currency || ''} onChange={(e) => patch({ currency: e.target.value || undefined })}>
                    <option value="">{t('studio_workspace.number', 'Number')}</option>
                    {currencies.map((code) => <option key={code} value={code}>{code}</option>)}
                </Select>
            </label>}
        </>
    );
}

function LeadMeasure({ table, spec, patch }: Choices) {
    const { t } = useTranslation();
    const keys = spec.measures ?? [];
    if (keys.length < 2) return null;
    return (
        <label>{t('studio_workspace.report_lead', 'Main measure')}
            <Select value={keys[0]} onChange={(e) => patch({ measures: [e.target.value, ...keys.filter((k) => k !== e.target.value)] })}>
                {table.metrics?.filter((m) => keys.includes(m.key)).map((m) => <option key={m.key} value={m.key}>{m.name || m.key}</option>)}
            </Select>
        </label>
    );
}

function DisplayFields({ table, spec, patch }: Choices) {
    const { t } = useTranslation();
    const fields = spec.measures ? table.metrics ?? [] : table.fields.filter(canDisplay);
    const selected = new Set(spec.measures ?? spec.columns);
    const max = spec.measures ? DASHBOARD_MEASURES : DASHBOARD_COLUMNS;
    const toggle = (key: string) => {
        if (selected.has(key)) selected.delete(key);
        else selected.add(key);
        if (spec.measures) patch(chooseMetrics(table, spec, [...selected]));
        else patch({ columns: fields.filter((f) => selected.has(f.key)).map((f) => f.key) });
    };
    return (
        <fieldset>
            <legend>
                {spec.measures ? t('studio_table.map.measures_tab', 'Measures') : t('studio_workspace.dashboard_fields', 'Table columns')}
                <span>{selected.size} / {max}</span>
            </legend>
            <div className="studio-report-fields">
                {fields.map((f) => <label key={f.key}>
                    <input type="checkbox" checked={selected.has(f.key)} onChange={() => toggle(f.key)}
                        disabled={!selected.has(f.key) && selected.size >= max} />
                    {'type' in f && typeof f.type === 'string' ? <FieldIcon size={14} type={f.type} /> : <Sigma size={14} aria-hidden />}
                    <span className="truncate" title={f.name || f.key}>{f.name || f.key}</span>
                </label>)}
            </div>
        </fieldset>
    );
}

export function DashboardData({ name, rename, ...choices }: Choices & { name: string; rename: (value: string) => void }) {
    const { t } = useTranslation();
    const { table, spec, patch } = choices;
    const groups = dashboardGroups(table, spec.measures);
    return (
        <>
            <label>{t('studio_workspace.dashboard_name', 'Screen name')}
                <TextField value={name} onChange={(e) => rename(e.target.value)} maxLength={60} />
            </label>
            {spec.measures ? <LeadMeasure {...choices} /> : <Aggregates {...choices} />}
            <label>{t('studio_workspace.dashboard_group', 'Break down by')}
                <Select value={spec.groupBy || ''} onChange={(e) => patch({ groupBy: e.target.value, chart: undefined })}>
                    <option value="">{spec.measures ? t('studio_workspace.report_totals', 'Totals only') : t('studio_workspace.dashboard_no_chart', 'Skip the chart')}</option>
                    {groups.map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
                </Select>
            </label>
            <DisplayFields {...choices} />
        </>
    );
}
