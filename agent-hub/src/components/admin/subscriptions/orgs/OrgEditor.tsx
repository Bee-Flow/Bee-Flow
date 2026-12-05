import { ArrowLeft, Save, Trash2, Shield, CalendarPlus, Clock, Check, Lock, FlaskConical } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { toast } from '@/components/shared/Toast';
import { LIMIT_FIELDS } from '../constants';
import { useResource } from '../hooks/useApi';
import { orgSavePayload, type OrgForm } from './orgSavePayload';
import type { PlanRecord } from '../plans/usePlanForm';
import { Banner } from '../ui/Banner';
import { Card } from '../ui/Card';
import { IconButton } from '@/ui/IconButton';
import { Field, Select, Textarea } from '../ui/Input';
import { LimitField } from '../ui/LimitField';
import { UsageBar } from '../ui/UsageBar';

/** One organization subscription in `GET /api/subscriptions/orgs`, as the editor reads it. */
interface OrgSubscription {
    organization_id?: string;
    org_name?: string;
    plan_id?: string | null;
    status: string;
    max_cost_per_month?: number | null;
    max_users?: number | null;
    max_agents?: number | null;
    max_knowledge_sources?: number | null;
    allowed_features?: string[] | null;
    notes?: string | null;
    org_trial_used_at?: string | null;
    current_usage?: { messages?: number; tokens?: number; cost?: number } | null;
    effective_limits?: { max_messages_per_month?: number | null; max_tokens_per_month?: number | null; max_cost_per_month?: number | null } | null;
}

/** `GET /api/subscriptions/orgs/:id/effective-access`. */
interface EffectiveAccess {
    tier?: string;
    features: Array<{ id: string; name: string; hasLicense?: boolean; betaAllowed?: boolean; effective?: boolean }>;
}

interface OrgEditorProps {
    orgSub: OrgSubscription;
    plans: PlanRecord[];
    onBack: () => void;
    onRemove: () => void;
    onSave: (form: unknown) => Promise<void>;
    onStartTrial: (planId: string) => Promise<unknown>;
}

export function OrgEditor({ orgSub, plans, onBack, onSave, onRemove, onStartTrial }: OrgEditorProps) {
    const { t } = useTranslation();
    const [initialForm] = useState<OrgForm>({
        plan_id:                orgSub?.plan_id || '',
        status:                 orgSub?.status || 'active',
        max_cost_per_month:     orgSub?.max_cost_per_month     ?? null,
        max_users:              orgSub?.max_users              ?? null,
        max_agents:             orgSub?.max_agents             ?? null,
        max_knowledge_sources:  orgSub?.max_knowledge_sources  ?? null,
        allowed_features:       orgSub?.allowed_features       || null,
        notes:                  orgSub?.notes                  || '',
    });
    const [form, setForm] = useState<OrgForm>(initialForm);
    const [saving, setSaving]       = useState(false);
    const [trialBusy, setTrialBusy] = useState(false);

    // Resolved view of which compound-gated features actually work for this org
    // under its current plan (license ∩ beta) — mirrors what users really get.
    const orgId = orgSub?.organization_id || null;
    const { data: access } = useResource<EffectiveAccess>(
        orgId ? `/api/subscriptions/orgs/${orgId}/effective-access` : null,
        { enabled: !!orgId },
    );

    const update = (key: string, val: string | number | null) => setForm(f => ({ ...f, [key]: val }));
    const selectedPlan = plans.find(p => p.id === form.plan_id);
    const trialUsedAt  = orgSub?.org_trial_used_at || null;
    const hasActiveSub = ['active', 'trialing'].includes(orgSub?.status);
    const trialEligible = !trialUsedAt
        && !hasActiveSub
        && selectedPlan
        && (selectedPlan.trial_days as number) > 0
        && !!selectedPlan.stripe_price_id;

    const handleStartTrial = async () => {
        if (!selectedPlan) return;
        setTrialBusy(true);
        try {
            await onStartTrial(selectedPlan.id as string);
            toast.success(t('admin_subscriptions.org_editor_trial_started', 'Trial started.'));
        } catch (e) {
            toast.error((e as Error).message || t('admin_subscriptions.org_editor_trial_failed', 'Failed to start trial'));
        } finally {
            setTrialBusy(false);
        }
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            // Only what the admin changed: echoing the loaded limits back would
            // keep stale overrides alive (BFSF-249).
            await onSave(orgSavePayload(initialForm, form));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="absolute inset-0 flex flex-col bg-[var(--ui-bg-surface)]">
            <header className="shrink-0 flex items-center gap-3 px-6 py-3 border-b border-[var(--ui-border)]">
                <IconButton icon={ArrowLeft} size="sm" onClick={onBack} label={t('admin_subscriptions.org_editor_back', 'Back to orgs')} />
                <div className="min-w-0">
                    <div className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('admin_subscriptions.org_editor_title', 'Organization subscription')}</div>
                    <h2 className="text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)] truncate">{orgSub?.org_name || t('admin_subscriptions.org_editor_org_fallback', 'Organization')}</h2>
                </div>
            </header>

            <div className="flex-1 overflow-y-auto">
                <div className="max-w-2xl mx-auto px-6 py-6 pb-32 space-y-6">
                    {orgSub?.current_usage && (
                        <Card>
                            <h3 className="mb-3 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-semibold text-[var(--ui-text)]">{t('admin_subscriptions.org_editor_usage_title', 'Current month usage')}</h3>
                            <UsageBar label={t('admin_subscriptions.org_editor_usage_messages', 'Messages')} current={orgSub.current_usage.messages} limit={orgSub.effective_limits?.max_messages_per_month} />
                            <UsageBar label={t('admin_subscriptions.org_editor_usage_tokens', 'Tokens')} current={orgSub.current_usage.tokens}   limit={orgSub.effective_limits?.max_tokens_per_month} />
                            <UsageBar label={t('admin_subscriptions.org_editor_usage_cost', 'Cost')} current={orgSub.current_usage.cost}     limit={orgSub.effective_limits?.max_cost_per_month} unit="€" />
                        </Card>
                    )}

                    {(access?.features?.length as number) > 0 && (
                        <Card>
                            <div className="flex items-center gap-2 mb-1">
                                <FlaskConical className="w-4 h-4 text-[var(--ui-success)]" />
                                <h3 className="text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-semibold text-[var(--ui-text)]">{t('admin_subscriptions.org_editor_access_title', 'Effective access')}</h3>
                            </div>
                            <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)] mb-3">
                                {t('admin_subscriptions.org_editor_access_desc', 'What works for this org under its saved plan (tier {tier}). Save plan changes to refresh.', { tier: (access as EffectiveAccess).tier })}
                            </p>
                            <div className="space-y-1.5">
                                {(access as EffectiveAccess).features.map(f => {
                                    const reason = !f.hasLicense
                                        ? t('admin_subscriptions.org_editor_reason_tier', 'needs higher tier or plan grant')
                                        : (!f.betaAllowed ? t('admin_subscriptions.org_editor_reason_beta', "not in plan's beta list") : null);
                                    return (
                                        <div key={f.id} className="flex items-center gap-2 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)]">
                                            {f.effective ? (
                                                <Check className="size-4 text-[var(--ui-success)] shrink-0" />
                                            ) : (
                                                <Lock className="size-4 text-[var(--ui-warning)] shrink-0" />
                                            )}
                                            <span className="text-[var(--ui-text)] font-medium">{f.name}</span>
                                            {f.effective ? (
                                                <span className="text-[var(--ui-success)]">{t('admin_subscriptions.org_editor_enabled', 'enabled')}</span>
                                            ) : (
                                                <span className="text-[var(--ui-text-muted)]">{t('admin_subscriptions.org_editor_blocked', 'blocked: {reason}', { reason })}</span>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </Card>
                    )}

                    {!form.plan_id && (
                        <Banner tone="warning" title={t('admin_subscriptions.org_editor_no_plan_title', 'No plan assigned')}>
                            {t('admin_subscriptions.org_editor_no_plan_body', 'This organization has no subscription plan: usage caps are NOT enforced and feature gating falls back to the community floor. Assign a plan (e.g. Free) to enforce limits.')}
                        </Banner>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
                        <Field label={t('admin_subscriptions.org_editor_plan', 'Plan')}>
                            <Select value={form.plan_id} onChange={e => update('plan_id', e.target.value)}>
                                <option value="">{t('admin_subscriptions.org_editor_no_plan_option', 'No plan (custom)')}</option>
                                {plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                            </Select>
                        </Field>
                        <Field label={t('admin_subscriptions.org_editor_status', 'Status')}>
                            <Select value={form.status} onChange={e => update('status', e.target.value)}>
                                <option value="active">{t('admin_subscriptions.org_editor_status_active', 'Active')}</option>
                                <option value="suspended">{t('admin_subscriptions.org_editor_status_suspended', 'Suspended')}</option>
                                <option value="cancelled">{t('admin_subscriptions.org_editor_status_cancelled', 'Cancelled')}</option>
                                {orgSub?.status === 'trialing' && <option value="trialing">{t('admin_subscriptions.org_editor_status_trialing', 'Trialing')}</option>}
                                {orgSub?.status === 'manual_action_required' && <option value="manual_action_required">{t('admin_subscriptions.org_editor_status_manual_action_required', 'Payment action required')}</option>}
                            </Select>
                        </Field>
                    </div>

                    {trialEligible && (
                        <Banner tone="teal" icon={CalendarPlus} title={t('admin_subscriptions.org_editor_trial_available', '{days}-day Stripe trial available', { days: selectedPlan.trial_days })}>
                            <div className="flex items-center justify-between gap-3">
                                <span>{t('admin_subscriptions.org_editor_trial_hint', 'One-time per organization. No payment method required up front: Stripe will auto-cancel if no card is added before the trial ends.')}</span>
                                <Button variant="secondary" size="sm" icon={CalendarPlus} onClick={handleStartTrial} busy={trialBusy}>
                                    {trialBusy ? t('admin_subscriptions.org_editor_trial_starting', 'Starting…') : t('admin_subscriptions.org_editor_trial_start', 'Start trial')}
                                </Button>
                            </div>
                        </Banner>
                    )}
                    {trialUsedAt && (
                        <div className="flex items-center gap-1.5 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                            <Clock className="size-4" aria-hidden="true" /> {t('admin_subscriptions.org_editor_trial_used', 'Trial used on {date}', { date: new Date(trialUsedAt).toLocaleDateString() })}
                        </div>
                    )}

                    <div>
                        <h3 className="flex items-center gap-2 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)] mb-3">
                            <Shield className="w-4 h-4 text-[var(--ui-text-muted)]" />
                            {t('admin_subscriptions.org_editor_overrides', 'Limit overrides')}
                            <span className="font-normal text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('admin_subscriptions.org_editor_overrides_hint', 'toggle Override to set per-org caps')}</span>
                        </h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
                            {LIMIT_FIELDS.map(f => (
                                <LimitField
                                    key={f.key}
                                    field={f}
                                    value={form[f.key]}
                                    onChange={v => update(f.key, v)}
                                    planDefault={selectedPlan?.[f.key]}
                                    showOverride
                                />
                            ))}
                        </div>
                    </div>

                    <Field label={t('admin_subscriptions.org_editor_notes', 'Notes')} hint={t('admin_subscriptions.org_editor_notes_hint', 'internal, not visible to the org')}>
                        <Textarea
                            value={form.notes}
                            onChange={e => update('notes', e.target.value)}
                            placeholder={t('admin_subscriptions.org_editor_notes_placeholder', 'Internal notes about this subscription')}
                            rows={2}
                        />
                    </Field>
                </div>
            </div>

            <footer className="shrink-0 border-t border-[var(--ui-border)] px-6 py-3 flex items-center justify-between gap-3">
                <Button variant="secondary" icon={Trash2} onClick={onRemove} size="sm">{t('admin_subscriptions.org_editor_remove', 'Remove subscription')}</Button>
                <div className="flex items-center gap-2">
                    <Button variant="ghost" onClick={onBack}>{t('admin_subscriptions.org_editor_cancel', 'Cancel')}</Button>
                    <Button variant="primary" icon={Save} onClick={handleSave} busy={saving}>
                        {saving ? t('admin_subscriptions.org_editor_saving', 'Saving…') : t('admin_subscriptions.org_editor_save', 'Save changes')}
                    </Button>
                </div>
            </footer>
        </div>
    );
}
