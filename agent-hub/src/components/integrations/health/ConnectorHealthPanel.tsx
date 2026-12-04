import { ChevronRight, RefreshCw } from 'lucide-react';
import { useState, useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { STATUS_META, STATUS_IDS, statusRank, orgIsBlocked } from './healthMeta';
import type { FleetOrg } from './healthMeta';
import OrgHealthDrawer from './OrgHealthDrawer';
import { useTranslation } from '@/hooks/useTranslation';
import { FILTER_CHIP_OFF, FILTER_CHIP_ON } from '@/components/mcpLibrary/ui';
import Spinner from '@/components/shared/Spinner';
import { apiRequest } from '@/api/typedRequest';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { SearchField } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

/**
 * ConnectorHealthPanel — super-admin fleet overview of every Nextcloud-connected
 * organisation: health status, open problems, message activity and user census.
 * Data source: GET /auth/admin/connector-health/fleet (one aggregated call).
 *
 * Row click opens OrgHealthDrawer (problems + event timeline) and pushes
 * admin/nextcloud-instances/health/<orgId> so the drill-in is deep-linkable.
 * No export button (project rule for audit/health dashboards).
 */

/** Small status chip — reused by the fleet table and the drawer header. */
interface HealthChipProps {
    health: string;
}

export function HealthChip({ health }: HealthChipProps) {
    const { t } = useTranslation();
    const meta = STATUS_META[health];
    if (!meta) {
        return (
            <span className={cx('inline-flex items-center gap-1 rounded-full border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-2 py-0.5 font-medium text-[var(--ui-text-muted)]', TEXT_XS)}>
                {String(health || '—')}
            </span>
        );
    }
    const Icon = meta.Icon;
    return (
        <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 font-medium', TEXT_XS, meta.chip)}>
            <Icon size={12} aria-hidden="true" />
            {t(meta.labelKey, meta.fallback)}
        </span>
    );
}

interface StatProps {
    label: string;
    value: number;
    tone?: 'rose' | 'amber' | 'green';
}

const TONE_TEXT = { rose: 'text-[var(--error-ink)]', amber: 'text-[var(--warning-ink)]', green: 'text-[var(--success-ink)]' } as const;

function Stat({ label, value, tone }: StatProps) {
    return (
        <div className="min-w-[120px] flex-1 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] px-4 py-3">
            <div className={cx('text-2xl font-semibold', tone ? TONE_TEXT[tone] : 'text-[var(--ui-text)]')}>{value}</div>
            <div className={cx('mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{label}</div>
        </div>
    );
}

interface ConnectorHealthPanelProps {
    initialOrgId?: string;
    onNavigate?: (path: string) => void;
}

const NO_ORGS: FleetOrg[] = [];

/** The fleet read; Refresh reads again. */
function useFleet() {
    // A refusal, a failure or an answer without a fleet is a failed load, never "no organisations".
    const fleet = useQuery<FleetOrg[]>({
        queryKey: ['platformAdmin', 'connectorHealthFleet'],
        staleTime: 0,
        retry: false,
        queryFn: async () => {
            const data = await (await apiRequest('GET /auth/admin/connector-health/fleet')).json().catch(() => null);
            if (!data || !Array.isArray(data.orgs)) throw new Error('no fleet in the answer');
            return data.orgs;
        },
    });
    const orgs = fleet.data ?? NO_ORGS;
    const loading = fleet.isFetching;
    const loadFailed = fleet.isError && !fleet.isFetching;
    const { refetch } = fleet;
    const load = useCallback(() => { void refetch(); }, [refetch]);
    return { orgs, loading, loadFailed, load };
}

/** Opens `initialOrgId` once the fleet lists it; applied once, so closing stays closed. */
function useDeepLinkedOrg(initialOrgId: string | null | undefined, orgs: FleetOrg[], select: (id: string) => void) {
    const [applied, setApplied] = useState(false);
    if (!applied && initialOrgId && orgs.length > 0) {
        setApplied(true);
        if (orgs.some((o: FleetOrg) => o.id === initialOrgId)) select(initialOrgId);
    }
}

export default function ConnectorHealthPanel({ initialOrgId = '', onNavigate }: ConnectorHealthPanelProps) {
    const { t } = useTranslation();
    const [statusFilter, setStatusFilter] = useState<string | null>(null); // null = all
    const [query, setQuery] = useState('');
    const [selectedId, setSelectedId] = useState<string | null>(null);

    const { orgs, loading, loadFailed, load } = useFleet();

    // Deep-link drill-in: admin/nextcloud-instances/health/<orgId> opens the
    // drawer once the fleet has loaded (applied once, so closing stays closed).
    useDeepLinkedOrg(initialOrgId, orgs, setSelectedId);

    const blockedCount = useMemo(() => orgs.filter(orgIsBlocked).length, [orgs]);
    const silentCount = useMemo(() => orgs.filter((o: FleetOrg) => !o.messagesTotal).length, [orgs]);
    const healthyCount = useMemo(() => orgs.filter((o: FleetOrg) => o.health === 'ok').length, [orgs]);

    const visible = useMemo(() => {
        let list = orgs;
        if (statusFilter) list = list.filter((o: FleetOrg) => o.health === statusFilter);
        const q = query.trim().toLowerCase();
        if (q) {
            list = list.filter((o: FleetOrg) =>
                (o.name || '').toLowerCase().includes(q)
                || (o.ncBaseUrl || '').toLowerCase().includes(q));
        }
        // Worst first: status severity rank, then most recent activity.
        return [...list].sort((a: FleetOrg, b: FleetOrg) =>
            (statusRank(b.health) - statusRank(a.health))
            || ((Date.parse(b.lastMessageAt || '') || 0) - (Date.parse(a.lastMessageAt || '') || 0)));
    }, [orgs, statusFilter, query]);

    const selectedOrg = useMemo(() => orgs.find((o: FleetOrg) => o.id === selectedId) || null, [orgs, selectedId]);

    const openOrg = (org: FleetOrg) => {
        setSelectedId(org.id);
        if (onNavigate) onNavigate(`admin/nextcloud-instances/health/${org.id}`);
    };

    const closeDrawer = () => {
        setSelectedId(null);
        if (onNavigate) onNavigate('admin/nextcloud-instances/health');
    };

    if (loading && orgs.length === 0 && !loadFailed) {
        return (
            <div className={cx('flex items-center gap-2 p-4 text-[var(--ui-text-muted)]', TEXT_MD)}>
                <Spinner size="sm" />
                {t('admin.ch_loading', 'Loading connector health…')}
            </div>
        );
    }

    return (
        <div>
            {/* The page (Nextcloud instances) and its Connector health tab name the panel, at the page's width; the hint stays. */}
            <p className={cx('m-0 mb-4 text-[var(--ui-text-muted)]', TEXT_MD)}>
                {t('admin.ch_desc', 'Per-organisation status of Nextcloud-connected workspaces: why users can or cannot reach AI chat.')}
            </p>

            {loadFailed && (
                <div className="mb-4">
                    <Banner
                        tone="danger"
                        message={t('admin.ch_load_failed', 'Failed to load connector health')}
                        action={(
                            <Button variant="secondary" size="sm" onClick={load}>
                                <RefreshCw className={cx('size-4', loading && 'animate-spin')} aria-hidden="true" />
                                {t('admin.ch_retry', 'Retry')}
                            </Button>
                        )}
                    />
                </div>
            )}

            {!loadFailed && (
                <>
                    {/* Stat strip */}
                    <div className="flex flex-wrap gap-3 mb-4">
                        <Stat label={t('admin.ch_stat_total', 'Connected orgs')} value={orgs.length} />
                        <Stat label={t('admin.ch_stat_blocked', 'Blocked')} value={blockedCount} tone={blockedCount > 0 ? 'rose' : undefined} />
                        <Stat label={t('admin.ch_stat_silent', 'Never sent a message')} value={silentCount} tone={silentCount > 0 ? 'amber' : undefined} />
                        <Stat label={t('admin.ch_stat_healthy', 'Healthy')} value={healthyCount} tone="green" />
                    </div>

                    {/* Blocked banner */}
                    {blockedCount > 0 && (
                        <div className="mb-4">
                            <Banner tone="danger" message={t('admin.ch_blocked_banner', '{count} organisation(s) cannot send AI messages right now').replace('{count}', String(blockedCount))} />
                        </div>
                    )}

                    {/* Filter pills + search */}
                    <div className="flex flex-wrap items-center gap-2 mb-4">
                        <button
                            data-testid="ch-pill-all"
                            onClick={() => setStatusFilter(null)}
                            type="button"
                            aria-pressed={statusFilter === null}
                            className={statusFilter === null ? FILTER_CHIP_ON : FILTER_CHIP_OFF}
                        >
                            {t('admin.ch_filter_all', 'All')}
                        </button>
                        {STATUS_IDS.map((id: string) => (
                            <button
                                key={id}
                                data-testid={`ch-pill-${id}`}
                                type="button"
                                aria-pressed={statusFilter === id}
                                onClick={() => setStatusFilter((f: string | null) => (f === id ? null : id))}
                                className={statusFilter === id ? `${FILTER_CHIP_ON} ${STATUS_META[id].chip}` : FILTER_CHIP_OFF}
                            >
                                {t(STATUS_META[id].labelKey, STATUS_META[id].fallback)}
                            </button>
                        ))}
                        <SearchField
                            value={query}
                            onChange={setQuery}
                            label={t('admin.ch_search_placeholder', 'Search by name or URL…')}
                            wrapperClassName="ml-auto"
                        />
                    </div>

                    {/* Fleet table */}
                    {visible.length === 0 ? (
                        <div className={cx('rounded-[var(--ui-radius-lg)] border border-dashed border-[var(--ui-border-strong)] p-6 text-center text-[var(--ui-text-muted)]', TEXT_MD)}>
                            {orgs.length === 0
                                ? t('admin.ch_empty', 'No Nextcloud-connected organisations yet.')
                                : t('admin.ch_no_match', 'No organisations match the current filters.')}
                        </div>
                    ) : (
                        <div className="overflow-x-auto rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)]">
                            <table className={cx('w-full', TEXT_MD)}>
                                <thead>
                                    <tr className={cx('bg-[var(--ui-bg-subtle)] text-left text-[var(--ui-text-muted)]', TEXT_XS)}>
                                        <th className="font-medium px-4 py-2">{t('admin.ch_col_org', 'Organisation')}</th>
                                        <th className="font-medium px-4 py-2">{t('admin.ch_col_status', 'Status')}</th>
                                        <th className="font-medium px-4 py-2">{t('admin.ch_col_problem', 'Top problem')}</th>
                                        <th className="font-medium px-4 py-2">{t('admin.ch_col_messages', 'Messages (30d)')}</th>
                                        <th className="font-medium px-4 py-2">{t('admin.ch_col_users', 'Users')}</th>
                                        <th className="font-medium px-4 py-2">{t('admin.ch_col_last_activity', 'Last activity')}</th>
                                        <th className="px-2 py-2" />
                                    </tr>
                                </thead>
                                <tbody>
                                    {visible.map((org: FleetOrg) => {
                                        const topProblem = Array.isArray(org.problems) && org.problems.length > 0 ? org.problems[0] : null;
                                        const lastActivity = org.lastMessageAt || org.ncLastSyncAt;
                                        const pending = org.users?.pending || 0;
                                        return (
                                            <tr
                                                key={org.id}
                                                onClick={() => openOrg(org)}
                                                className="cursor-pointer border-t border-[var(--ui-border)] hover:bg-[var(--ui-bg-hover)]"
                                            >
                                                <td className="px-4 py-2.5">
                                                    <div className="font-medium text-[var(--ui-text)]">{org.name}</div>
                                                    {org.ncBaseUrl && <div className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{org.ncBaseUrl}</div>}
                                                </td>
                                                <td className="px-4 py-2.5"><HealthChip health={org.health} /></td>
                                                <td className="px-4 py-2.5 max-w-[260px]">
                                                    {topProblem ? (
                                                        <span className="block truncate text-[var(--ui-text-muted)]" title={topProblem.message as string}>
                                                            {topProblem.message}
                                                        </span>
                                                    ) : (
                                                        <span className="text-[var(--ui-text-muted)]">—</span>
                                                    )}
                                                </td>
                                                <td className="px-4 py-2.5 text-[var(--ui-text-muted)]" title={t('admin.ch_messages_total', 'Total: {count}').replace('{count}', String(org.messagesTotal ?? 0))}>
                                                    {org.messages30d ?? 0}
                                                </td>
                                                <td className="whitespace-nowrap px-4 py-2.5 text-[var(--ui-text-muted)]">
                                                    {org.users?.active ?? 0}/{org.users?.total ?? 0}
                                                    {pending > 0 && (
                                                        <span className={cx('ml-1.5 font-medium text-[var(--warning-ink)]', TEXT_XS)}>
                                                            +{pending} {t('admin.ch_pending_short', 'pending')}
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="whitespace-nowrap px-4 py-2.5 text-[var(--ui-text-muted)]">
                                                    {lastActivity ? new Date(lastActivity).toLocaleString() : '—'}
                                                </td>
                                                <td className="px-2 py-2.5 text-[var(--ui-text-muted)]"><ChevronRight size={16} aria-hidden="true" /></td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </>
            )}

            {selectedOrg && (
                <OrgHealthDrawer org={selectedOrg} onClose={closeDrawer} onNavigate={onNavigate} />
            )}
        </div>
    );
}
