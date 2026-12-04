import { ScrollText, ChevronDown, ChevronRight, AlertTriangle, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { MouseEvent } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { EmptyState } from '@/ui/EmptyState';
import { Button } from '@/ui/Button';
import { FilterChip } from '@/ui/FilterChip';
import { FOCUS_RING } from '@/ui/cx';
import { Banner } from '../ui/Banner';
import { useResource, apiJson } from '../hooks/useApi';
import { Dot } from '../ui/Badge';
import type { BadgeTone } from '../ui/Badge';
import { Card } from '../ui/Card';
import { SearchInput } from '../ui/SearchInput';
import ViewHeader from '../ui/ViewHeader';
import Spinner from '@/components/shared/Spinner';

/** One row of `GET /api/subscriptions/audit`. */
interface AuditLog {
    id: string;
    action: string;
    target_type?: string;
    target_id?: string;
    changed_by?: string | null;
    created_at: string;
    readonly new_values?: Record<string, unknown> | null;
}

/** One row of `GET /api/subscriptions/license-issuance-failures`. */
interface IssuanceFailure {
    id: string;
}

const ACTION_TONE: Record<string, BadgeTone> = {
    create_plan: 'success',
    update_plan: 'info',
    delete_plan: 'danger',
    assign_subscription: 'teal',
    update_subscription: 'info',
    remove_subscription: 'danger',
    license_issuance_failed: 'danger',
    license_issuance_succeeded: 'success',
};

interface LogRowProps {
    log: AuditLog;
    unresolvedFailureIds: Set<string>;
    onRetryDone?: () => Promise<void>;
}

function LogRow({ log, unresolvedFailureIds, onRetryDone }: LogRowProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [retrying, setRetrying] = useState(false);
    const [retryError, setRetryError] = useState<string | null>(null);
    const hasDetails = log.new_values && typeof log.new_values === 'object';
    const summary = hasDetails
        ? Object.entries(log.new_values).slice(0, 3).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ')
        : '';
    const showRetry = log.action === 'license_issuance_failed' && unresolvedFailureIds?.has(log.id);

    const handleRetry = async (e: MouseEvent) => {
        e.stopPropagation();
        if (retrying) return;
        setRetrying(true);
        setRetryError(null);
        try {
            const scope = log.target_type === 'organization' ? 'orgs' : 'consumer';
            await apiJson(`/api/subscriptions/${scope}/${log.target_id}/reissue-license`, { method: 'POST' });
            if (onRetryDone) await onRetryDone();
        } catch (err) {
            setRetryError(messageOf(err, t('admin_subscriptions.audit_retry_failed_default', 'Retry failed')));
        } finally {
            setRetrying(false);
        }
    };

    return (
        <Card className="!p-3" hover>
            <button
                type="button"
                className={`flex w-full items-start gap-3 rounded-[var(--ui-radius-md)] text-left ${FOCUS_RING}`}
                onClick={() => hasDetails && setOpen(o => !o)}
            >
                <Dot tone={ACTION_TONE[log.action] || 'neutral'} className="mt-2" />
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                        <span className="text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-medium text-[var(--ui-text)]">
                            {(log.action || '').replace(/_/g, ' ')}
                        </span>
                        <span className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] font-mono text-[var(--ui-text-muted)]">
                            {log.target_type}:{(log.target_id || '').slice(0, 12)}
                        </span>
                    </div>
                    <div className="mt-0.5 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                        {t('admin_subscriptions.audit_by', 'by {name}', { name: log.changed_by || t('admin_subscriptions.audit_system', 'system') })}{' • '}
                        {new Date(log.created_at).toLocaleString()}
                    </div>
                    {!open && summary && (
                        <div className="mt-1 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)] truncate max-w-full">{summary}</div>
                    )}
                    {retryError && (
                        <div className="mt-1 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-danger)]">{t('admin_subscriptions.audit_retry_failed', 'Retry failed: {error}', { error: retryError })}</div>
                    )}
                </div>
                {showRetry && (
                    <Button variant="secondary" size="sm" icon={RefreshCw} onClick={handleRetry} busy={retrying}>
                        {retrying ? t('admin_subscriptions.audit_retrying', 'Retrying…') : t('admin_subscriptions.audit_retry', 'Retry')}
                    </Button>
                )}
                {hasDetails && (
                    open ? <ChevronDown className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                         : <ChevronRight className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                )}
            </button>

            {open && hasDetails && (
                <pre className="mt-3 p-3 font-mono rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)] overflow-x-auto">
{JSON.stringify(log.new_values, null, 2)}
                </pre>
            )}
        </Card>
    );
}

export function AuditView() {
    const { t } = useTranslation();
    const ENTITY_TYPES = [
        { value: 'plan',         label: t('admin_subscriptions.audit_plans', 'Plans') },
        { value: 'subscription', label: t('admin_subscriptions.audit_subscriptions', 'Subscriptions') },
    ];
    const { data: logs = [], loading, reload: reloadLogs } = useResource<AuditLog[]>('/api/subscriptions/audit?limit=100', { initial: [] });
    const { data: failures = [], reload: reloadFailures } = useResource<IssuanceFailure[]>('/api/subscriptions/license-issuance-failures?limit=200', { initial: [] });
    const [query, setQuery]       = useState('');
    const [entity, setEntity]     = useState<string | null>(null);

    const unresolvedFailureIds = useMemo(
        () => new Set((Array.isArray(failures) ? failures : []).map(f => f.id)),
        [failures]
    );

    const handleRetryDone = async () => {
        await Promise.all([reloadLogs(), reloadFailures()]);
    };

    const visible = useMemo(() => {
        let list = Array.isArray(logs) ? logs : [];
        if (entity) list = list.filter(l => (l.target_type || '').toLowerCase() === entity);
        if (query.trim()) {
            const q = query.toLowerCase();
            list = list.filter(l =>
                (l.action || '').toLowerCase().includes(q)
                || (l.target_id || '').toLowerCase().includes(q)
                || (l.changed_by || '').toLowerCase().includes(q)
            );
        }
        return list;
    }, [logs, entity, query]);

    return (
        <div className="max-w-3xl p-6 md:p-8">
            <ViewHeader className="mb-5"
                title={t('admin_subscriptions.audit_title', 'Subscription audit log')}
                description={t('admin_subscriptions.audit_desc', 'Track all subscription plan and organization changes.')}
                status={<SearchInput value={query} onChange={setQuery} placeholder={t('admin_subscriptions.audit_filter', 'Filter by action, target, user…')} className="w-72 max-w-full" />}
            />

            {unresolvedFailureIds.size > 0 && (
                <Banner
                    tone="danger"
                    icon={AlertTriangle}
                    className="mb-4"
                    title={unresolvedFailureIds.size === 1
                        ? t('admin_subscriptions.audit_failures_one', '{count} unresolved license-issuance failure', { count: unresolvedFailureIds.size })
                        : t('admin_subscriptions.audit_failures_many', '{count} unresolved license-issuance failures', { count: unresolvedFailureIds.size })}
                >
                    {t('admin_subscriptions.audit_failures_hint', 'Customers paid but didn\'t receive a license JWT. Use the Retry button on a failure row to re-attempt issuance.')}
                </Banner>
            )}

            <div role="group" aria-label={t('admin_subscriptions.audit_title', 'Subscription audit log')} className="mb-5 flex flex-wrap gap-1">
                {ENTITY_TYPES.map(o => (
                    <FilterChip key={o.value} label={o.label} selected={entity === o.value} onChange={on => setEntity(on ? o.value : null)} />
                ))}
            </div>

            {loading ? (
                <div className="flex justify-center py-12"><Spinner label={t('admin_subscriptions.audit_loading', 'Loading audit log…')} /></div>
            ) : visible.length === 0 ? (
                <EmptyState
                    icon={ScrollText}
                    title={t('admin_subscriptions.audit_empty', 'No audit log entries')}
                    message={query || entity ? t('admin_subscriptions.audit_empty_filtered', 'No entries match the current filter.') : t('admin_subscriptions.audit_empty_desc', 'Changes to plans and subscriptions will appear here.')}
                />
            ) : (
                <div className="flex flex-col gap-2">
                    {visible.map(log => (
                        <LogRow
                            key={log.id}
                            log={log}
                            unresolvedFailureIds={unresolvedFailureIds}
                            onRetryDone={handleRetryDone}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}
