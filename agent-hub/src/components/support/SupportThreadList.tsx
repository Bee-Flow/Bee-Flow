import type React from 'react';
import { Inbox } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import SupportBulkBar from './SupportBulkBar';
import { CsatStars, SlaBadge, TagChips, TicketStatusPill } from './SupportInboxBadges';
import type { SupportThread } from './SupportInboxPanel.types';
import { formatRelative, priorityBadges, roleLabel } from './supportInboxLabels';
import type { useSupportBulk } from './useSupportInboxActions';
import type { useSupportThreadList } from './useSupportThreadList';
import { CHIP_INFO } from '../mcpLibrary/ui';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { FilterChip } from '@/ui/FilterChip';
import { Checkbox, SearchField } from '@/ui/fields';
import { Tag } from '@/ui/Tag';
import { TEXT_MD, TEXT_XS, cx } from '@/ui/cx';

interface SupportThreadListProps {
    list: ReturnType<typeof useSupportThreadList>;
    bulk: ReturnType<typeof useSupportBulk>;
    selectedId: string | null;
    setSelectedId: (id: string | null) => void;
    counter: (key: string) => number;
    activeTotal: number;
    /** Opens Settings > Connections (from the empty inbox). */
    onOpenConnections?: () => void;
}

/** The list column of the inbox: search, status filters, the bulk bar and the thread rows. */
export default function SupportThreadList({ list, bulk, selectedId, setSelectedId, counter, activeTotal, onOpenConnections }: SupportThreadListProps) {
    const { t } = useTranslation();
    const { threads, loading } = list;
    return (
        <div className="flex h-full min-h-0 flex-col">
            <SupportThreadFilters
                search={list.search}
                setSearch={list.setSearch}
                onSearch={list.fetchThreads}
                statusFilter={list.statusFilter}
                setStatusFilter={list.setStatusFilter}
                counter={counter}
                activeTotal={activeTotal}
            />
            <SupportBulkBar bulk={bulk} />
            <div className="flex-1 overflow-y-auto p-2">
                {threads.length === 0 && !loading && (
                    // An empty inbox says where tickets come from; a filter or search with no match just says so.
                    activeTotal === 0 && counter('resolved') === 0 && counter('closed') === 0 && !list.search ? (
                        <EmptyState
                            icon={Inbox}
                            title={t('support.inbox_empty_title', 'No tickets yet')}
                            message={t('support.inbox_empty_desc', 'Tickets arrive from the Help button inside the app and from the contact form on the website. Mail from a connected mailbox shows up here too.')}
                            action={onOpenConnections ? <Button variant="secondary" onClick={onOpenConnections}>{t('support.inbox_empty_connections', 'Open connections')}</Button> : undefined}
                        />
                    ) : (
                        <p className={cx('p-8 text-center text-[var(--ui-text-muted)]', TEXT_MD)}>{t('support.support_inbox_no_threads', 'No threads')}</p>
                    )
                )}
                {threads.map(th => (
                    <SupportThreadRow
                        key={th.id}
                        th={th}
                        selected={selectedId === th.id}
                        checked={bulk.selectedIds.has(th.id)}
                        onSelect={() => setSelectedId(th.id)}
                        onToggle={() => bulk.toggleSelected(th.id)}
                    />
                ))}
            </div>
        </div>
    );
}

interface SupportThreadFiltersProps {
    search: string;
    setSearch: (search: string) => void;
    onSearch: () => void;
    statusFilter: string;
    setStatusFilter: (filter: string) => void;
    counter: (key: string) => number;
    activeTotal: number;
}

function SupportThreadFilters({ search, setSearch, onSearch, statusFilter, setStatusFilter, counter, activeTotal }: SupportThreadFiltersProps) {
    const { t } = useTranslation();
    const options = [
        { value: 'active', label: t('support.inbox_filter_active', 'Active ({count})', { count: activeTotal }) },
        ...(counter('followup') || statusFilter === 'followup'
            ? [{ value: 'followup', label: t('support.inbox_filter_followup', 'Follow-up ({count})', { count: counter('followup') }) }]
            : []),
        { value: 'awaiting_agent', label: t('support.inbox_filter_awaiting', 'Awaiting ({count})', { count: counter('awaiting_agent') }) },
        { value: 'awaiting_user', label: t('support.inbox_filter_sent', 'Sent ({count})', { count: counter('awaiting_user') }) },
        { value: 'resolved', label: t('support.inbox_filter_resolved', 'Resolved ({count})', { count: counter('resolved') }) },
        { value: 'all', label: t('support.inbox_filter_all', 'All') },
    ];
    return (
        <div className="flex flex-col gap-2 border-b border-[var(--ui-border)] p-3">
            <SearchField
                value={search}
                onChange={setSearch}
                onKeyDown={(e: React.KeyboardEvent) => e.key === 'Enter' && onSearch()}
                label={t('support.support_inbox_search_subject_or_email', 'Search subject or email...')}
            />
            <div role="group" className="flex flex-wrap items-center gap-1">
                {options.map(o => (
                    <FilterChip key={o.value} label={o.label} selected={statusFilter === o.value} onChange={() => setStatusFilter(o.value)} />
                ))}
            </div>
        </div>
    );
}

interface SupportThreadRowProps {
    th: SupportThread;
    selected: boolean;
    checked: boolean;
    onSelect: () => void;
    onToggle: () => void;
}

/**
 * One ticket in the list, on the ListRow recipe: the subject (14 px) is the real
 * button and stretches over the row, the tick box beside it stays its own control,
 * meta lines are 12 px, and the chosen row is a fill.
 */
function SupportThreadRow({ th, selected, checked, onSelect, onToggle }: SupportThreadRowProps) {
    const { t } = useTranslation();
    const priority = th.priority !== 'normal' ? priorityBadges(t)[th.priority] : undefined;
    return (
        <div
            data-selected={selected || undefined}
            className={cx(
                'relative flex min-h-[var(--ui-height-row-2)] w-full items-start gap-3 rounded-[var(--ui-radius-md)] px-3 py-2 transition-colors',
                selected ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-subtle)]',
            )}
        >
            <Checkbox checked={checked} onChange={() => onToggle()} aria-label={th.subject} className="relative z-10 mt-0.5" />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex min-w-0 items-baseline gap-2">
                    <button
                        type="button"
                        onClick={() => onSelect()}
                        aria-current={selected ? 'true' : undefined}
                        title={th.subject}
                        className={cx(
                            'block min-w-0 flex-1 truncate text-left font-medium text-[var(--ui-text)] after:absolute after:inset-0 after:rounded-[var(--ui-radius-md)] after:content-[\'\']',
                            'focus-visible:outline-none focus-visible:after:outline-[length:var(--ui-focus-width)] focus-visible:after:outline-solid focus-visible:after:outline-[color:var(--ui-focus)]',
                            TEXT_MD,
                        )}
                    >
                        {th.subject}
                    </button>
                    <span className={cx('shrink-0 text-[var(--ui-text-subtle)]', TEXT_XS)}>{formatRelative(th.last_message_at)}</span>
                </div>
                <div className={cx('flex min-w-0 items-center gap-2 text-[var(--ui-text-subtle)]', TEXT_XS)}>
                    <span className="truncate" title={th.requester_email}>{th.requester_email}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                    <TicketStatusPill status={th.status} />
                    {th.source === 'marketing' && <span className={CHIP_INFO}>{t('support.support_inbox_marketing', 'marketing')}</span>}
                    {priority && <span className={priority.cls}>{priority.label}</span>}
                    <SlaBadge thread={th} />
                    <CsatStars score={th.csat_score} />
                </div>
                {Array.isArray(th.tags) && th.tags.length > 0 && <TagChips tags={th.tags} />}
                {(th.requester_org_role || th.requester_org_name) && (
                    <div className={cx('flex min-w-0 flex-wrap items-center gap-1.5 text-[var(--ui-text-subtle)]', TEXT_XS)}>
                        <Tag label={roleLabel(th.requester_org_role, t)} />
                        {th.requester_org_name && <span className="truncate" title={th.requester_org_name}>{th.requester_org_name}</span>}
                    </div>
                )}
            </div>
        </div>
    );
}
