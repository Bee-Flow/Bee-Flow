import { Button } from '@/ui/Button';
import { SearchField, Select } from '@/ui/fields';
import { TEXT_XS } from '@/ui/cx';
import { ORG_ROLES } from '@/config/orgRoles';
import { useTranslation } from '@/hooks/useTranslation';
import { ORG_NONE } from '@/hooks/useUserFilters';
import type { UserFilters, UseUserFiltersReturn } from '@/hooks/useUserFilters';

/**
 * The people filter bar — search + role + group + status, and optionally
 * organisation + membership path.
 *
 * Extracted from OrgUsersPanel, which had the only working one in the product,
 * so Settings and Security filter people the same way. Pairs with
 * hooks/useUserFilters.js, which owns the state and does the filtering.
 *
 * The `organizations` and `showVia` props are additive: pass them and the extra
 * selects appear. OrgUsersPanel is already scoped to one org, so it passes
 * neither and renders exactly the four controls it always had.
 *
 * Drawn with the kit: the one search box (SearchField), native selects in the
 * kit's shape (Select), and Clear as a small ghost Button.
 */

interface NamedOption {
    id: string;
    name?: string;
}

interface UserFilterBarProps {
    filters: UserFilters;
    setFilter: UseUserFiltersReturn['setFilter'];
    clear: () => void;
    active: boolean;
    shownCount: number;
    totalCount: number;
    groups?: NamedOption[];
    /** Pass to show the organisation select. */
    organizations?: NamedOption[] | null;
    showVia?: boolean;
    countLabel?: ((shown: number, total: number) => string) | null;
}

export default function UserFilterBar({
    filters,
    setFilter,
    clear,
    active,
    shownCount,
    totalCount,
    groups = [],
    organizations = null,
    showVia = false,
    countLabel = null,
}: UserFilterBarProps) {
    const { t } = useTranslation();

    return (
        <div
            className="px-4 py-3 border-b border-[var(--ui-border)] bg-[var(--ui-bg-surface)] flex flex-wrap items-center gap-2"
            data-testid="user-filter-bar"
        >
            <SearchField
                value={filters.search}
                onChange={(value) => setFilter('search', value)}
                label={t('admin.org_search_users', 'Search by name or email…')}
                wrapperClassName="flex-1 min-w-[200px]"
            />

            {organizations && (
                <Select
                    value={filters.org}
                    onChange={(e) => setFilter('org', e.target.value)}
                    aria-label={t('admin.org_all_orgs', 'All organisations')}
                    wrapperClassName="max-w-[200px]"
                >
                    <option value="all">{t('admin.org_all_orgs', 'All organisations')}</option>
                    {organizations.map((o) => (
                        <option key={o.id} value={o.id}>{o.name}</option>
                    ))}
                    <option value={ORG_NONE}>{t('admin.org_org_none', 'No organisation')}</option>
                </Select>
            )}

            <Select
                value={filters.role}
                onChange={(e) => setFilter('role', e.target.value)}
                aria-label={t('admin.org_all_roles')}
            >
                <option value="all">{t('admin.org_all_roles')}</option>
                <option value="user">{t('admin.org_role_user')}</option>
                {ORG_ROLES.map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                ))}
            </Select>

            <Select
                value={filters.group}
                onChange={(e) => setFilter('group', e.target.value)}
                disabled={groups.length === 0}
                aria-label={t('admin.org_all_groups')}
                wrapperClassName="max-w-[200px]"
            >
                <option value="all">{t('admin.org_all_groups')}</option>
                {groups.map((g) => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                ))}
            </Select>

            <Select
                value={filters.status}
                onChange={(e) => setFilter('status', e.target.value)}
                aria-label={t('admin.org_all_statuses')}
            >
                <option value="all">{t('admin.org_all_statuses')}</option>
                <option value="active">{t('admin.org_status_active')}</option>
                <option value="pending">{t('admin.org_status_pending')}</option>
            </Select>

            {showVia && (
                <Select
                    value={filters.via}
                    onChange={(e) => setFilter('via', e.target.value)}
                    aria-label={t('admin.org_all_via', 'Any membership')}
                >
                    <option value="all">{t('admin.org_all_via', 'Any membership')}</option>
                    <option value="direct">{t('admin.org_via_direct', 'Direct member')}</option>
                    <option value="group">{t('admin.org_via_group', 'Via a group')}</option>
                </Select>
            )}

            <span className={`ml-auto whitespace-nowrap text-[var(--ui-text-subtle)] ${TEXT_XS}`}>
                {countLabel
                    ? countLabel(shownCount, totalCount)
                    : t('admin.org_showing_count', { count: shownCount, total: totalCount })}
            </span>

            {active && (
                <Button variant="ghost" size="sm" onClick={clear}>
                    {t('admin.org_clear_filters', 'Clear')}
                </Button>
            )}
        </div>
    );
}
