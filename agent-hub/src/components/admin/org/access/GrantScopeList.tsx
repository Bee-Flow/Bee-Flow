// The scope column of the Grants matrix: "All members", then the groups
// (searchable once there are more than six), each with the number of
// capabilities granted to it (said as "{n} granted" to a screen reader and
// on hover, so it never reads as a member count). The current scope carries aria-current.

import { Users } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { SearchField } from '@/ui/fields';

interface ScopeButtonProps {
    label: string;
    count: number;
    active: boolean;
    onSelect: () => void;
}

function ScopeButton({ label, count, active, onSelect }: ScopeButtonProps) {
    const { t } = useTranslation();
    // The number is of features and integrations granted, not of people: it says so.
    const countLabel = t('admin_platform.access_granted_count', '{count} granted', { count });
    // A menu row of the dialect (selected = a fill, nothing else): stays a button, with aria-current.
    return (
        <button
            type="button"
            onClick={onSelect}
            aria-current={active ? 'true' : undefined}
            className={cx(
                'flex min-h-[34px] w-full items-center gap-2.5 rounded-[var(--ui-radius-md)] px-3 py-1.5 text-left transition-colors',
                active
                    ? 'bg-[var(--ui-bg-selected)] font-medium text-[var(--ui-text)]'
                    : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]',
                TEXT_MD, FOCUS_RING,
            )}
        >
            <Users className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate" title={label}>{label}</span>
            {count > 0 ? (
                <span className={cx('shrink-0 whitespace-nowrap rounded-full bg-[var(--ui-bg-subtle)] px-1.5 py-0.5 text-[var(--ui-text-muted)]', TEXT_XS)} title={countLabel} data-testid="grant-count">
                    {countLabel}
                </span>
            ) : null}
        </button>
    );
}

interface GrantScopeListProps {
    everyoneId: string;
    scope: string;
    onSelect: (id: string) => void;
    groups: readonly { id: string; name: string }[];
    filteredGroups: readonly { id: string; name: string }[];
    query: string;
    onQuery: (q: string) => void;
    grantCount: (id: string) => number;
}

export default function GrantScopeList({ everyoneId, scope, onSelect, groups, filteredGroups, query, onQuery, grantCount }: GrantScopeListProps) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-0.5 md:w-60 md:shrink-0">
            <ScopeButton label={t('admin_org.access_matrix_all_members', 'All members')} count={grantCount(everyoneId)} active={scope === everyoneId} onSelect={() => onSelect(everyoneId)} />
            <p className={cx('m-0 px-3 pb-1 pt-3 font-medium text-[var(--ui-text-subtle)]', TEXT_XS)}>
                {t('admin_org.access_matrix_groups', 'Groups')} <span className="font-normal">({groups.length})</span>
            </p>
            {groups.length > 6 ? (
                <SearchField
                    value={query}
                    onChange={onQuery}
                    label={t('admin_org.access_matrix_search_groups', 'Search groups…')}
                    wrapperClassName="mb-1"
                />
            ) : null}
            {groups.length === 0 ? (
                <p className={cx('m-0 px-3 py-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('admin_org.access_matrix_no_groups_a', 'No groups yet. Create groups under')} <strong>{t('admin_org.access_matrix_users_groups', 'Admin → People → Groups')}</strong> {t('admin_org.access_matrix_no_groups_b', 'to grant capabilities per team.')}
                </p>
            ) : (
                <div className="flex flex-col gap-0.5 md:max-h-[460px] md:overflow-y-auto">
                    {filteredGroups.map(g => (
                        <ScopeButton key={g.id} label={g.name} count={grantCount(g.id)} active={scope === g.id} onSelect={() => onSelect(g.id)} />
                    ))}
                    {filteredGroups.length === 0
                        ? <p className={cx('m-0 px-3 py-2 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_org.access_matrix_no_groups_match', 'No groups match “{query}”.', { query })}</p>
                        : null}
                </div>
            )}
        </div>
    );
}
