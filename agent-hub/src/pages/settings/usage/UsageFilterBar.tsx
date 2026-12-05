import { useMemo } from 'react';
import { Activity, Bot, Cpu, Filter, Users, X, type LucideIcon } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import { Select } from '@/ui/fields';
import type { DropdownOption } from '../PreferencesSection.types';
import { shortModel } from './format';
import type { UsageFilters } from './useUsageFilters';
import type { UsageData } from './useUsageReportData';
import { getSourceDetails } from './widgets';

interface FilterPillProps {
    icon: LucideIcon;
    value: string | null;
    onChange: (v: string | null) => void;
    options: DropdownOption[];
    placeholder: string;
}

/** One filter: the kit's Select with a leading icon; a chosen value sits on the subtle fill. */
const FilterPill = ({ icon: Icon, value, onChange, options, placeholder }: FilterPillProps) => (
    <span className="relative inline-flex">
        <Icon aria-hidden="true" strokeWidth={1.75} className="pointer-events-none absolute left-3 top-1/2 z-[1] size-4 -translate-y-1/2 text-[var(--ui-text-subtle)]" />
        <Select
            value={value || ''}
            onChange={(e) => onChange(e.target.value || null)}
            aria-label={placeholder}
            className={cx('min-w-[140px] pl-9', value && 'bg-[var(--ui-bg-subtle)] font-medium')}
        >
            <option value="">{placeholder}</option>
            {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
    </span>
);

/** Options of the four pills, from the lists the report answered with. */
function useFilterOptions(data: UsageData) {
    const { t } = useTranslation();
    return useMemo(() => ({
        users: data.users.map(u => ({ value: u.user_id, label: u.display_name || u.user_id })),
        agents: data.agents.map(a => ({ value: a.agent_id || a.agent_name, label: a.agent_name || 'Direct Chat' })),
        models: data.models.map(m => ({ value: m.model, label: shortModel(m.model) })),
        sources: data.sources.map(s => ({ value: s.source, label: getSourceDetails(s.source, t).label })),
    }), [data.users, data.agents, data.models, data.sources, t]);
}

interface UsageFilterBarProps {
    filters: UsageFilters;
    data: UsageData;
    /** The customer view abstracts models into tiers, so it has no model pill. */
    isCustomerView: boolean;
}

/** User / agent / model / source filters of the Overview and Spend reports. */
export function UsageFilterBar({ filters, data, isCustomerView }: UsageFilterBarProps) {
    const { t } = useTranslation();
    const options = useFilterOptions(data);
    return (
        <div className="flex flex-wrap items-center gap-2">
            <span className={cx('inline-flex items-center gap-1.5 font-medium text-[var(--ui-text-subtle)]', TEXT_SM)}>
                <Filter aria-hidden="true" strokeWidth={1.75} className="size-4" />
                {t('usage.filters')}
            </span>
            <FilterPill icon={Users} value={filters.user} onChange={filters.setUser} options={options.users} placeholder={t('usage.all_users')} />
            <FilterPill icon={Bot} value={filters.agent} onChange={filters.setAgent} options={options.agents} placeholder={t('usage.all_agents')} />
            {!isCustomerView && (
                <FilterPill icon={Cpu} value={filters.model} onChange={filters.setModel} options={options.models} placeholder={t('usage.all_models')} />
            )}
            <FilterPill icon={Activity} value={filters.source} onChange={filters.setSource} options={options.sources} placeholder={t('usage.all_sources')} />
            {filters.active && (
                <Button variant="ghost" size="sm" icon={X} onClick={filters.clear}>{t('usage.clear')}</Button>
            )}
        </div>
    );
}
