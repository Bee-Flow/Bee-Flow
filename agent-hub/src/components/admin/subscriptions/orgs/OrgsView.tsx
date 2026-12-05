import { Building2, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { OrgEditor } from './OrgEditor';
import { QuickAssignDialog } from './QuickAssignDialog';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { errorBodyRecord, messageOf } from '@/utils/caughtError';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { toast } from '@/components/shared/Toast';
import { useResource, apiJson } from '../hooks/useApi';
import type { OrgListPayload } from '../hooks/useApi';
import type { PlanRecord } from '../plans/usePlanForm';
import { SubscriptionsTable, type OrgSubscription } from './SubscriptionsTable';
import { ConfirmModal } from '../ui/Modal';
import { SearchInput } from '../ui/SearchInput';
import ViewHeader from '../ui/ViewHeader';
import Spinner from '@/components/shared/Spinner';
import { FilterChip } from '@/ui/FilterChip';

/** An organization from `GET /auth/organizations`, as the unsubscribed list shows it. */
interface OrgRow {
    id: string;
    name: string;
    trial_used_at: string | null;
    total_calls?: number;
    estimated_cost?: number;
}

export function OrgsView() {
    const { t } = useTranslation();

    const orgsRes  = useResource<OrgRow[], OrgListPayload>('/auth/organizations', { initial: [], transform: data => {
        const list = Array.isArray(data) ? data : (data.organizations || data.orgs || []);
        return list
            .map(o => ({ id: o.id, name: o.name || o.id, trial_used_at: o.trial_used_at || null, total_calls: o.total_calls, estimated_cost: o.estimated_cost }))
            .filter(o => o.id && o.id !== '__unassigned');
    }});
    const subsRes  = useResource<OrgSubscription[]>('/api/subscriptions/orgs',  { initial: [] });
    const plansRes = useResource<PlanRecord[]>('/api/subscriptions/plans', { initial: [] });

    const [editing, setEditing]   = useState<OrgSubscription | null>(null); // sub object
    const [assigning, setAssigning] = useState<OrgRow | null>(null); // org object
    const [removing, setRemoving] = useState<OrgSubscription | null>(null); // sub object
    const [busy, setBusy]         = useState(false);
    const [query, setQuery]       = useState('');
    const [statusFilter, setStatusFilter] = useState<string | null>(null);

    const reloadAll = () => { orgsRes.reload(); subsRes.reload(); };

    const subs = useMemo(() => Array.isArray(subsRes.data)  ? subsRes.data  : [], [subsRes.data]);
    const orgs = useMemo(() => Array.isArray(orgsRes.data)  ? orgsRes.data  : [], [orgsRes.data]);
    const plans = Array.isArray(plansRes.data) ? plansRes.data : [];

    const filteredSubs = useMemo(() => {
        let list = subs;
        if (statusFilter) list = list.filter(s => s.status === statusFilter);
        if (query.trim()) {
            const q = query.toLowerCase();
            list = list.filter(s => (s.org_name || '').toLowerCase().includes(q));
        }
        return list;
    }, [subs, statusFilter, query]);

    const unsubscribedOrgs = useMemo(
        () => orgs.filter(o => !subs.find(s => s.organization_id === o.id)),
        [orgs, subs]
    );

    const handleSave = async (orgId: string, form: unknown) => {
        try {
            await apiJson(`/api/subscriptions/orgs/${orgId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(form),
            });
            toast.success(t('admin_subscriptions.orgs_saved', 'Subscription saved.'));
            setEditing(null);
            setAssigning(null);
            reloadAll();
        } catch (e) {
            toast.error(messageOf(e, t('admin_subscriptions.orgs_save_failed', 'Save failed')));
        }
    };

    const handleStartTrial = async (orgId: string, planId: string) => {
        try {
            const res = await apiJson(`/api/subscriptions/orgs/${orgId}/start-trial`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ plan_id: planId }),
            });
            setEditing(null);
            setAssigning(null);
            reloadAll();
            return res;
        } catch (e) {
            if (errorBodyRecord(e)?.error === 'trial_already_used') {
                throw new Error(t('admin_subscriptions.orgs_trial_used', 'This organization has already used its trial.'));
            }
            throw e;
        }
    };

    const handleRemove = async () => {
        if (!removing) return;
        setBusy(true);
        try {
            await apiJson(`/api/subscriptions/orgs/${removing.organization_id}`, { method: 'DELETE' });
            toast.success(t('admin_subscriptions.orgs_removed', 'Subscription removed.'));
            setRemoving(null);
            setEditing(null);
            reloadAll();
        } catch (e) {
            toast.error(messageOf(e, t('admin_subscriptions.orgs_remove_failed', 'Remove failed')));
        } finally {
            setBusy(false);
        }
    };

    // Drawn in both views: the editor's own "Remove subscription" asks through it too.
    const removeConfirm = (
        <ConfirmModal
            open={!!removing}
            onClose={() => setRemoving(null)}
            onConfirm={handleRemove}
            busy={busy}
            title={t('admin_subscriptions.orgs_remove_title', "Remove {name}'s subscription?", { name: removing?.org_name || '' })}
            message={t('admin_subscriptions.orgs_remove_message', 'The organization will lose all plan-assigned limits and features. This does not delete the org itself.')}
            confirmLabel={t('admin_subscriptions.orgs_remove_confirm', 'Remove subscription')}
        />
    );

    if (editing) {
        return (
            <>
                <OrgEditor
                    orgSub={editing}
                    plans={plans}
                    onBack={() => setEditing(null)}
                    onSave={(form: unknown) => handleSave(editing.organization_id, form)}
                    onRemove={() => setRemoving(editing)}
                    onStartTrial={(planId: string) => handleStartTrial(editing.organization_id, planId)}
                />
                {removeConfirm}
            </>
        );
    }

    const loading = orgsRes.loading || subsRes.loading || plansRes.loading;

    return (
        <div className="p-6 md:p-8">
            <ViewHeader className="mb-5"
                title={t('admin.sub_org_title', 'Organisation subscriptions')}
                description={t('admin.sub_org_desc', 'Assign plans and manage limits for each organization.')}
            />

            {loading ? (
                <div className="flex justify-center py-12"><Spinner label={t('admin_subscriptions.orgs_loading', 'Loading organizations…')} /></div>
            ) : (
                <>
                    {/* Active subscriptions */}
                    <div className="mb-8">
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3">
                            <h3 className="text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">
                                {t('admin_subscriptions.orgs_active_title', 'Active subscriptions')}
                                <span className="ml-2 text-[var(--ui-text-muted)] font-normal">{filteredSubs.length}{filteredSubs.length !== subs.length ? ` / ${subs.length}` : ''}</span>
                            </h3>
                            <div className="flex items-center gap-2">
                                <SearchInput value={query} onChange={setQuery} placeholder={t('admin_subscriptions.orgs_search', 'Search organizations…')} className="w-56" />
                            </div>
                        </div>
                        <div role="group" aria-label={t('admin_subscriptions.orgs_col_status', 'Status')} className="mb-3 flex flex-wrap gap-1">
                            {[
                                { value: 'active', label: t('admin_subscriptions.orgs_status_active', 'Active') },
                                { value: 'trialing', label: t('admin_subscriptions.orgs_status_trialing', 'Trialing') },
                                { value: 'suspended', label: t('admin_subscriptions.orgs_status_suspended', 'Suspended') },
                                { value: 'manual_action_required', label: t('admin_subscriptions.orgs_status_manual_action_required', 'Action required') },
                                { value: 'cancelled', label: t('admin_subscriptions.orgs_status_cancelled', 'Cancelled') },
                            ].map(o => (
                                <FilterChip key={o.value} label={o.label} selected={statusFilter === o.value} onChange={on => setStatusFilter(on ? o.value : null)} />
                            ))}
                        </div>

                        <SubscriptionsTable
                            subs={filteredSubs}
                            onOpen={setEditing}
                            empty={(
                                <EmptyState
                                    icon={Building2}
                                    title={subs.length === 0 ? t('admin_subscriptions.orgs_empty_title', 'No active subscriptions') : t('admin_subscriptions.orgs_no_matches', 'No matches')}
                                    message={subs.length === 0
                                        ? t('admin_subscriptions.orgs_empty_desc', 'Assign a plan to an organization to see it here.')
                                        : t('admin_subscriptions.orgs_no_matches_desc', 'Adjust the search or status filter.')}
                                />
                            )}
                        />
                    </div>

                    {/* Unsubscribed orgs */}
                    {unsubscribedOrgs.length > 0 && <UnsubscribedOrgs t={t} orgs={unsubscribedOrgs} onAssign={setAssigning} />}

                    {orgs.length === 0 && subs.length === 0 && (
                        <EmptyState
                            icon={Building2}
                            title={t('admin_subscriptions.orgs_none_title', 'No organizations yet')}
                            message={t('admin_subscriptions.orgs_none_desc', 'Create organisations in Admin → Organisations first, then come back here to assign subscriptions.')}
                        />
                    )}
                </>
            )}

            {assigning && (
                <QuickAssignDialog
                    org={assigning}
                    plans={plans}
                    onClose={() => setAssigning(null)}
                    onSave={(form: unknown) => handleSave(assigning.id, form)}
                    onStartTrial={(planId: string) => handleStartTrial(assigning.id, planId)}
                />
            )}

            {removeConfirm}
        </div>
    );
}

/** Organisations without a subscription, each with Assign. */
function UnsubscribedOrgs({ t, orgs, onAssign }: { t: TranslateFn; orgs: OrgRow[]; onAssign: (org: OrgRow) => void }) {
    return (
        <div>
            <h3 className="text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)] mb-3">
                {t('admin_subscriptions.orgs_unsubscribed_title', 'Unsubscribed organizations')}
                <span className="ml-2 text-[var(--ui-text-muted)] font-normal">{orgs.length}</span>
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {orgs.map(org => (
                    <div key={org.id} className="flex items-center justify-between p-4 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] gap-3">
                        <div className="min-w-0">
                            <div className="text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-semibold text-[var(--ui-text)] truncate">{org.name}</div>
                            <div className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                                {t('admin_subscriptions.orgs_calls_cost', '{calls} calls · €{cost}', { calls: (org.total_calls || 0).toLocaleString(), cost: (org.estimated_cost || 0).toFixed(4) })}
                            </div>
                        </div>
                        <Button variant="secondary" size="sm" icon={Plus} onClick={() => onAssign(org)}>{t('admin_subscriptions.orgs_assign', 'Assign')}</Button>
                    </div>
                ))}
            </div>
        </div>
    );
}
