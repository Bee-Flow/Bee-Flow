import React, { useId, useState } from 'react';
import { TranslateParams, useTranslation } from '@/hooks/useTranslation';
import useConfirm from '../../shared/useConfirm';
import { RefusedError, errorBody } from '@/api/mutate';
import { useAdminOrgScope } from '@/api/adminOrgScope';
import OrgGlobalTiersList from './OrgGlobalTiersList';
import OrgServerTiersList from './OrgServerTiersList';
import SaveStatus from '@/components/shared/SaveStatus';
import { ChevronDown, ChevronUp, Layers, Plus, X } from 'lucide-react';
import { apiRequest } from '@/api/typedRequest';
import { useCustomTiersRead, type AvailableModel, type OrgTier } from './useCustomTiersRead';
import SaveFooter from '@/components/shared/SaveFooter';
import { ALERT_ERROR, ALERT_SUCCESS, ALERT_WARNING, CHIP } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { EmptyState } from '@/ui/EmptyState';
import { Select, TextField } from '@/ui/fields';
import { FilterChip } from '@/ui/FilterChip';
import { IconButton } from '@/ui/IconButton';

/** A field label on a tier card: 13 px, medium, above its control. */
const TIER_LABEL = cx('mb-1 block font-medium text-[var(--ui-text)]', TEXT_SM);
const ALERT_OF: Record<PanelMessage['type'], string> = { success: ALERT_SUCCESS, warning: ALERT_WARNING, error: ALERT_ERROR };

interface PanelMessage {
    type: 'success' | 'warning' | 'error';
    text: string;
}

const TASK_TYPES = [
    { key: 'direct_chat', labelKey: 'admin_org.custom_tiers_direct_chat', label: 'Direct Chat' },
    { key: 'agent_chat', labelKey: 'admin_org.custom_tiers_agent_chat', label: 'Agent Chat' },
];

const slugifyTierLabel = (label: unknown) => {
    const slug = String(label || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^\w\s-]/g, '')
        .trim()
        .replace(/[\s_]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
    return slug ? `custom:${slug}` : '';
};

/**
 * Org-admin-facing custom tier editor. Operates on /ai/config/org-custom-chat-models
 * — tiers saved here are scoped to the caller's organisation only. Global custom
 * tiers (created by the super admin) are shown read-only for reference.
 */
const OrgCustomTiersPanel = () => {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    // The organisation an AdminOrgScopeProvider names (the dashboard's choice), else the caller's own:
    // GET takes it as ?orgId, the save in its body.
    const scopeOrgId = useAdminOrgScope();
    const [orgTiers, setOrgTiers] = useState<OrgTier[]>([]);
    const [globalTiers, setGlobalTiers] = useState<OrgTier[]>([]);
    const [availableModels, setAvailableModels] = useState<AvailableModel[]>([]);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<PanelMessage | null>(null);
    const [expandedId, setExpandedId] = useState<string | null>(null);
    // The tiers as last read or saved: the form is dirty while it differs, and Cancel goes back to it.
    const [baseline, setBaseline] = useState<OrgTier[]>([]);
    const [savedAt, setSavedAt] = useState<Date | null>(null);
    const [saveFailed, setSaveFailed] = useState(false);

    // Each answer seeds the working copy; the editor then changes it until it is saved.
    const loading = useCustomTiersRead(scopeOrgId, (d) => {
        if (d.orgTiers) { setOrgTiers(d.orgTiers); setBaseline(d.orgTiers); }
        if (d.globalTiers) setGlobalTiers(d.globalTiers);
        if (d.models) setAvailableModels(d.models);
        if (d.forbidden) setMessage({ type: 'error', text: t('admin_people.custom_tiers_forbidden', 'You do not have permission to manage custom tiers for this organisation.') });
        if (d.failed) setMessage({ type: 'error', text: t('admin_org.custom_tiers_load_failed', 'Failed to load custom tiers.') });
    });

    const addTier = () => {
        let n = orgTiers.length + 1;
        let placeholderId = `custom:org-tier-${n}`;
        while (orgTiers.some(t => t.id === placeholderId)) { n += 1; placeholderId = `custom:org-tier-${n}`; }
        const next = [
            ...orgTiers,
            {
                id: placeholderId,
                label: `New tier ${n}`,
                icon: '✨',
                description: '',
                modelId: '',
                euModelId: '',
                maxTokens: 16384,
                temperature: 0.7,
                allowedTaskTypes: ['direct_chat', 'agent_chat'],
            },
        ];
        setOrgTiers(next);
        setExpandedId(placeholderId);
    };

    const patch = (id: string, patchObj: Partial<OrgTier>) => {
        setOrgTiers(prev => prev.map(t => t.id === id ? { ...t, ...patchObj } : t));
    };

    const rename = (currentId: string, newLabel: string) => {
        const slug = slugifyTierLabel(newLabel);
        // The id follows the name, but never onto another tier's id: every edit
        // finds its tier by id, so two tiers sharing one would be edited as one.
        const newId = slug && !orgTiers.some(t => t.id === slug && t.id !== currentId) ? slug : currentId;
        setOrgTiers(prev => prev.map(t => {
            if (t.id !== currentId) return t;
            return { ...t, label: newLabel, id: newId };
        }));
        if (newId !== currentId) setExpandedId(newId);
    };

    const remove = async (id: string) => {
        if (!(await confirm({ title: t('admin_org.custom_tiers_delete_title', 'Delete this custom tier?'), description: t('admin_org.custom_tiers_delete_desc', 'This cannot be undone.'), confirmLabel: t('admin_org.custom_tiers_delete', 'Delete'), destructive: true }))) return;
        setOrgTiers(prev => prev.filter(t => t.id !== id));
    };

    const toggleTaskType = (id: string, key: string) => {
        setOrgTiers(prev => prev.map(t => {
            if (t.id !== id) return t;
            const set = new Set(t.allowedTaskTypes || []);
            if (set.has(key)) set.delete(key);
            else set.add(key);
            return { ...t, allowedTaskTypes: Array.from(set) };
        }));
    };

    const save = async () => {
        setSaving(true);
        setSaveFailed(false);
        try {
            let res: Response | undefined;
            try {
                res = await apiRequest('POST /ai/config/org-custom-chat-models', { body: scopeOrgId ? { tiers: orgTiers, orgId: scopeOrgId } : { tiers: orgTiers } });
            } catch (err) {
                if (!(err instanceof RefusedError)) throw err;
                const body = errorBody(err) ?? {};
                setSaveFailed(true);
                setMessage({ type: 'error', text: body.error || t('admin_org.custom_tiers_save_failed', 'Failed to save') });
            }
            if (res) {
                const data = await res.json();
                const stored: OrgTier[] = Array.isArray(data.tiers) ? data.tiers : orgTiers;
                setOrgTiers(stored);
                setBaseline(stored);
                setSavedAt(new Date());
                const warn = Array.isArray(data.warnings) && data.warnings.length > 0
                    ? ` (${data.warnings.join('; ')})`
                    : '';
                setMessage({ type: warn ? 'warning' : 'success', text: t('admin_org.custom_tiers_saved', 'Org custom tiers saved{warn}', { warn }) });
            }
        } catch {
            setSaveFailed(true);
            setMessage({ type: 'error', text: t('admin_org.custom_tiers_save_failed', 'Failed to save') });
        } finally {
            setSaving(false);
            setTimeout(() => setMessage(m => (m?.type === 'error' ? m : null)), 4000);
        }
    };

    if (loading) return <div className={cx('py-4 text-[var(--ui-text-muted)]', TEXT_MD)}>{t('admin_org.custom_tiers_loading', 'Loading custom tiers...')}</div>;

    const dirty = JSON.stringify(orgTiers) !== JSON.stringify(baseline);
    // Save appears once there is something to save (or a save to retry): never a disabled
    // button under an empty list. After a save the status line says so.
    const footer = dirty || saving || saveFailed ? (
        <SaveFooter
            onSave={() => void save()}
            onCancel={dirty ? () => setOrgTiers(baseline) : undefined}
            saving={saving}
            dirty={dirty}
            saveState={saving ? 'saving' : saveFailed ? 'error' : savedAt ? 'saved' : 'idle'}
            onRetry={() => void save()}
            lastSavedAt={savedAt}
        />
    ) : savedAt ? (
        <SaveStatus saveState="saved" lastSavedAt={savedAt} />
    ) : null;

    return (
        <div className="space-y-8">
            <OrgServerTiersList models={availableModels} />
            <section className="space-y-4">
                <div className="flex items-start justify-between gap-4">
                    <div>
                        <h3 className="m-0 font-semibold text-[var(--ui-text)] text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)]">{t('admin_polish.tiers_org_title', 'Organisation custom tiers')}</h3>
                        <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                            {t('admin_org.custom_tiers_subtitle', 'Create tiers scoped to this organisation. They appear alongside global tiers for your members.')}
                        </p>
                    </div>
                    {/* Secondary: the save under the list is the page's one primary action. */}
                    <Button variant="secondary" size="sm" icon={Plus} onClick={addTier}>
                        {t('admin_polish.tiers_add', 'Add tier')}
                    </Button>
                </div>

                {message && message.type !== 'success' && (
                    <div className={ALERT_OF[message.type]} role={message.type === 'error' ? 'alert' : 'status'}>
                        {message.text}
                    </div>
                )}

                <OrgCustomTiersPanelSection orgTiers={orgTiers} t={t} expandedId={expandedId} availableModels={availableModels} patch={patch} rename={rename} setExpandedId={setExpandedId} remove={remove} toggleTaskType={toggleTaskType} footer={footer} globalTiers={globalTiers} />
                {confirmDialog}
            </section>
        </div>
    );
};

export default OrgCustomTiersPanel;

function OrgCustomTiersPanelSection({ orgTiers, t, expandedId, availableModels, patch, rename, setExpandedId, remove, toggleTaskType, footer, globalTiers }: { orgTiers: OrgTier[]; t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; expandedId: string | null; availableModels: AvailableModel[]; patch: (id: string, patchObj: Partial<OrgTier>) => void; rename: (currentId: string, newLabel: string) => void; setExpandedId: React.Dispatch<React.SetStateAction<string | null>>; remove: (id: string) => Promise<void>; toggleTaskType: (id: string, key: string) => void; footer: React.ReactNode; globalTiers: OrgTier[]; }) {
    // One id stem per list: a card's fields get `${ids}-<position>-<field>`, so each label names its control.
    const ids = useId();
    return <div className="space-y-4">
        {orgTiers.length === 0 ? (
            <EmptyState icon={Layers} message={t('admin_polish.tiers_none', 'This organisation has no custom tiers yet. Add one to give your members a tier with a model you choose.')} />
        ) : (
            orgTiers.map((tier, position) => {
                const isExpanded = expandedId === tier.id;
                const taskTypes = new Set(tier.allowedTaskTypes || []);
                const modelOption = availableModels.find(m => m.id === tier.modelId);
                const euOption = availableModels.find(m => m.id === tier.euModelId);
                const fieldId = (name: string) => `${ids}-${position}-${name}`;
                return (
                    // Keyed by position: the id follows the name, and a key that changed on
                    // every keystroke remounted the card and took the focus out of the name field.
                    <div key={position} className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)]">
                        <div className="p-4">
                            <div className="mb-3 flex items-center gap-3">
                                <TextField
                                    type="text"
                                    value={tier.icon || ''}
                                    onChange={e => patch(tier.id, { icon: e.target.value.slice(0, 4) })}
                                    maxLength={4}
                                    aria-label={t('admin_people.custom_tiers_icon', 'Icon')}
                                    className="w-12 px-1 text-center" />
                                <div className="min-w-0 flex-1">
                                    <TextField
                                        type="text"
                                        value={tier.label || ''}
                                        onChange={e => rename(tier.id, e.target.value)}
                                        placeholder={t('admin_org.custom_tiers_name_ph', 'Tier name')}
                                        aria-label={t('admin_org.custom_tiers_name_ph', 'Tier name')}
                                        className="w-full font-semibold" />
                                    <p className={cx('m-0 mt-1 truncate font-mono text-[var(--ui-text-subtle)]', TEXT_XS)} title={tier.id}>{tier.id}</p>
                                </div>
                                <span className={CHIP}>{t('admin_org.custom_tiers_org', 'org')}</span>
                                <IconButton
                                    icon={isExpanded ? ChevronUp : ChevronDown}
                                    size="sm"
                                    onClick={() => setExpandedId(isExpanded ? null : tier.id)}
                                    aria-expanded={isExpanded}
                                    label={t('admin_people.custom_tiers_more', 'More settings')}
                                />
                                <IconButton
                                    icon={X}
                                    size="sm"
                                    onClick={() => { void remove(tier.id); }}
                                    label={t('admin_org.custom_tiers_delete', 'Delete')}
                                />
                            </div>

                            <TextField
                                type="text"
                                value={tier.description || ''}
                                onChange={e => patch(tier.id, { description: e.target.value })}
                                placeholder={t('admin_org.custom_tiers_desc_ph', 'Short description (shown in tier picker)')}
                                aria-label={t('admin_org.custom_tiers_desc_ph', 'Short description (shown in tier picker)')}
                                className="mb-3 w-full" />

                            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                                <div>
                                    <label htmlFor={fieldId('model')} className={TIER_LABEL}>{t('admin_org.custom_tiers_model', 'Model')}</label>
                                    <Select
                                        id={fieldId('model')}
                                        value={tier.modelId || ''}
                                        onChange={e => patch(tier.id, { modelId: e.target.value })}
                                        wrapperClassName="w-full"
                                    >
                                        <option value="">{t('admin_org.custom_tiers_not_configured', 'Not configured')}</option>
                                        {availableModels.map(m => (
                                            <option key={m.id} value={m.id}>{m.name || m.id} ({m.providerName})</option>
                                        ))}
                                    </Select>
                                </div>
                                <div>
                                    <label htmlFor={fieldId('eu')} className={TIER_LABEL}>{t('admin_org.custom_tiers_eu_override', 'EU override (optional)')}</label>
                                    <Select
                                        id={fieldId('eu')}
                                        value={tier.euModelId || ''}
                                        onChange={e => patch(tier.id, { euModelId: e.target.value })}
                                        wrapperClassName="w-full"
                                    >
                                        <option value="">{t('admin_org.custom_tiers_same_as_main', 'Same as main model')}</option>
                                        {availableModels.map(m => (
                                            <option key={m.id} value={m.id}>{m.name || m.id} ({m.providerName})</option>
                                        ))}
                                    </Select>
                                </div>
                            </div>

                            <div className="mt-3">
                                <div id={fieldId('tasks')} className={TIER_LABEL}>
                                    {t('admin_org.custom_tiers_available_for', 'Available for')}
                                </div>
                                <div role="group" aria-labelledby={fieldId('tasks')} className="flex flex-wrap gap-1.5">
                                    {TASK_TYPES.map(tt => (
                                        <FilterChip
                                            key={tt.key}
                                            label={t(tt.labelKey, tt.label)}
                                            selected={taskTypes.has(tt.key)}
                                            onChange={() => toggleTaskType(tier.id, tt.key)}
                                        />
                                    ))}
                                </div>
                            </div>
                        </div>

                        {isExpanded && (
                            <div className="grid grid-cols-1 gap-3 border-t border-[var(--ui-border)] p-4 md:grid-cols-2">
                                <div>
                                    <label htmlFor={fieldId('max-tokens')} className={TIER_LABEL}>{t('admin_org.custom_tiers_max_tokens', 'Max Tokens')}</label>
                                    <TextField
                                        id={fieldId('max-tokens')}
                                        type="number"
                                        value={tier.maxTokens ?? 16384}
                                        onChange={e => patch(tier.id, { maxTokens: parseInt(e.target.value) || 16384 })}
                                        min={256} max={131072} step={256}
                                        className="w-full tabular-nums" />
                                </div>
                                <div>
                                    <label htmlFor={fieldId('temperature')} className={TIER_LABEL}>{t('admin_org.custom_tiers_temperature', 'Temperature')}</label>
                                    <TextField
                                        id={fieldId('temperature')}
                                        type="number"
                                        value={tier.temperature ?? 0.7}
                                        onChange={e => patch(tier.id, { temperature: parseFloat(e.target.value) || 0.7 })}
                                        min={0} max={2} step={0.1}
                                        className="w-full tabular-nums" />
                                </div>
                            </div>
                        )}
                    </div>
                );
            })
        )}

        {footer}

        <OrgGlobalTiersList tiers={globalTiers} />
    </div>;
}
