import { useState } from 'react';
import { CalendarRange, ChevronRight, ListFilter, Search } from 'lucide-react';
import { DASHBOARD_FILTERS, canFilter, drillFields, isDateColumn } from '@shared/appDefinition/dashboardInteractions.mjs';
import useTranslation from '@/hooks/useTranslation';
import { SearchField, Select } from '@/ui/fields';
import { FieldIcon } from '../tables/FieldIcon';
import type { Choices } from './DashboardAppearance';

function TimeFilter({ table, spec, patch }: Choices) {
    const { t } = useTranslation();
    if (!spec.measures || !table.fields.some((f) => isDateColumn(f) && spec.filters?.includes(f.key))) return null;
    return (
        <label>{t('studio_workspace.filter_calendar', 'Date controls')}
            <Select value={spec.relativePeriod ? 'relative' : 'range'} onChange={(e) => patch({ relativePeriod: e.target.value === 'relative' })}>
                <option value="range">{t('studio_workspace.filter_range', 'From and to dates')}</option>
                <option value="relative">{t('studio_workspace.filter_period', 'Periods such as last month')}</option>
            </Select>
        </label>
    );
}

function DrillChoice({ table, spec, patch }: Choices) {
    const { t } = useTranslation();
    const fields = drillFields(table, spec);
    const group = table.fields.find((f) => f.key === spec.groupBy);
    if (!fields.length || !group) return null;
    const label = (key: string) => {
        if (key === group.key) return t('studio_workspace.drill_day', 'Day');
        return fields.find((f) => f.key === key)?.name || key;
    };
    return (
        <div className="studio-report-drill">
            <label>{t('studio_workspace.drill_label', 'Drill down in the chart')}
                <Select value={spec.drillBy || ''} onChange={(e) => patch({ drillBy: e.target.value || undefined })}>
                    <option value="">{t('studio_workspace.drill_none', 'No second level')}</option>
                    {fields.map((f) => <option key={f.key} value={f.key}>{label(f.key)}</option>)}
                </Select>
            </label>
            {spec.drillBy && <p><span>{group.name || group.key}</span><ChevronRight size={14} aria-hidden />
                <span>{label(spec.drillBy)}</span></p>}
            <small>{t('studio_workspace.drill_note', 'Select a group in Preview to see its breakdown or the rows behind its total.')}</small>
        </div>
    );
}

function FilterChoices({ table, spec, patch }: Choices) {
    const { t } = useTranslation();
    const [query, search] = useState('');
    const available = table.fields.filter(canFilter);
    const selected = new Set(spec.filters);
    const toggle = (key: string) => {
        if (selected.has(key)) selected.delete(key);
        else selected.add(key);
        patch({ filters: [...selected] });
    };
    const types = (f: typeof available[number]) => {
        if (isDateColumn(f)) return <CalendarRange aria-hidden size={14} />;
        const Icon = spec.measures || f.type !== 'text' ? ListFilter : Search;
        return <Icon aria-hidden size={14} />;
    };
    const shown = available.filter((f) => (f.key + ' ' + (f.name || '')).toLowerCase().includes(query.trim().toLowerCase()));
    return (
        <fieldset className="studio-report-choices">
            <legend>{t('studio_workspace.filter_on', 'Filter the whole screen')}<span>{selected.size} / {DASHBOARD_FILTERS}</span></legend>
            <small>{t('studio_workspace.filter_note', 'Choose fields that people can use to narrow the totals, chart and table together.')}</small>
            {available.length > 6 && <SearchField value={query} onChange={search} label={t('studio_workspace.column_search', 'Find a column')} />}
            <div className="studio-report-fields">
                {shown.map((f) => <label key={f.key}>
                    <input type="checkbox" checked={selected.has(f.key)} onChange={() => toggle(f.key)}
                        disabled={!selected.has(f.key) && selected.size >= DASHBOARD_FILTERS} />
                    <FieldIcon size={14} type={f.type} />
                    <span className="truncate grow" title={f.name || f.key}>{f.name || f.key}</span>
                    {types(f)}
                </label>)}
                {!shown.length && <small>{available.length
                    ? t('studio_workspace.no_column', 'No matching columns.')
                    : t('studio_workspace.filter_no_field', 'Add a text, choice, date or yes/no field to use filters.')}</small>}
            </div>
            {selected.size > 0 && <button type="button" onClick={() => patch({ filters: [] })}>{t('studio_workspace.filter_remove', 'Remove filters')}</button>}
        </fieldset>
    );
}

export default function DashboardInteractions(choices: Choices) {
    return (
        <>
            <FilterChoices {...choices} />
            <TimeFilter {...choices} />
            <DrillChoice {...choices} />
        </>
    );
}
