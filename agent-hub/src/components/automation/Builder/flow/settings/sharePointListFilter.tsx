import { useTranslation } from '@/hooks/useTranslation';
import { FilterShell, FormRow, inputClass } from './formPrimitives';
import type { FilterFieldsProps } from './triggerFilters.types';

export function SharePointListFilterFields({ filter, setFilter }: FilterFieldsProps) {
    const { t } = useTranslation();
    return <FilterShell title={t('automation_actions.sites.title', 'SharePoint lists')}>
        <p className="text-xs text-[var(--text-secondary)]">{t('automation_actions.sites.ids', 'Use Get site with the site URL, then List lists to find the IDs. The first check skips existing items. Later checks report the latest state of each new or edited item.')}</p>
        <FormRow label={t('automation_actions.sites.site_id', 'SharePoint site ID')} required>
            <input className={inputClass()} value={filter.siteId ?? ''} maxLength={512}
                onChange={e => setFilter('siteId', e.target.value.trim() || undefined)} />
        </FormRow>
        <FormRow label={t('automation_actions.sites.list_id', 'SharePoint list ID')} required>
            <input className={inputClass()} value={filter.listId ?? ''} maxLength={512}
                onChange={e => setFilter('listId', e.target.value.trim() || undefined)} />
        </FormRow>
        <p className="text-xs text-[var(--text-secondary)]">{t('automation_actions.sites.prevent_loop', 'When writing back to this list, add a condition first to skip items you already processed.')}</p>
    </FilterShell>;
}
