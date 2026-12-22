import type { useComplianceControls } from '@/api/queries/complianceControls';
import MemoryRetentionControls from './settings/MemoryRetentionControls';
import { ChevronDown, Save } from 'lucide-react';
import React, { useEffect, useId, useMemo, useState } from 'react';
import { useTranslation, type TranslateParams } from '@/hooks/useTranslation';
import useConfirm from '@/components/shared/useConfirm';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING_INSET, TEXT_SM } from '@/ui/cx';
import StatusPill from '../shared/StatusPill';
import { PAGE_FRAME } from './audits/auditForms';
import ChatMonitoringCard from './settings/chatMonitoring/ChatMonitoringCard';
import { normaliseSettings, changedSettings, groupIsInactive } from './settings/settingsFields';
import { visibleSettingsGroups } from './settings/settingsScope';
import SettingsGroup, { type MemberValue, type SettingsValue } from './settings/SettingsGroup';
import { groupProgress, type SettingsForm } from './settings/settingsLayout';
import type { SettingsGroupDef } from './settings/settingsFields.types';
import type { OrgUser } from './accessAuditLabels';
import { logger } from '@/utils/logger';

/**
 * SettingsPage — the compliance settings form, grouped per framework.
 *
 * The form logic is the legacy page's (normalise → edit → one PUT), but the
 * fields now come from the table in `settings/settingsFields.js`, which names
 * every `compliance_settings` column of PLAN.md §1.3. The save body is built
 * from that allow-list, never from the form object minus a few keys — a column
 * added next year must be declared before it can travel.
 *
 * Framework relevance ("do we serve financial entities?") is NOT a settings
 * column: it goes to `data.frameworks.setRelevance(id, value)` the moment it is
 * answered, like everywhere else in the hub.
 *
 * Edits are never lost silently. The form is dirty while its save body
 * differs from the one last loaded or saved (`saved`); Save is enabled only
 * then. While dirty the page sets the hub's leave guard (`setLeaveGuard`),
 * which asks through useConfirm before any rail or header navigation, and a
 * `beforeunload` handler for closing or reloading the tab. Both go once the
 * form is saved, and on unmount.
 *
 * The groups of frameworks that are off sit in ONE disclosure under the
 * others; their answers stay editable there. Groups with unanswered
 * questions open by default, decided once when the settings first arrive.
 *
 * The page is its own full-width scroller (the wheel works anywhere over the
 * pane); the groups sit in an 860px column, and the Save bar is a sticky
 * footer outside that padded column, so nothing scrolls visibly under it.
 *
 * Chat signals are NOT a settings group: ChatMonitoringCard sits below the
 * active groups with its own route and its own Save, and none of its columns
 * pass through this form, its save body or its sticky Save bar.
 *
 * Page props object per fe-1: `data.core.settings` / `data.core.saveSettings`,
 * `data.orgUsers`, `data.frameworks`, `setLeaveGuard`, `navigate`.
 */

/** Groups that open by default — the rest is one click away. */
const DEFAULT_OPEN = Object.freeze(['general', 'ai_act']);

/** Active groups that open on arrival: the defaults plus every group with a question left. */
function openOnArrival(groups: Readonly<SettingsGroupDef>[], form: SettingsForm, relevanceOf: (frameworkId: string) => string) {
    const o: Record<string, boolean> = {};
    for (const g of groups) {
        const p = groupProgress(g, form, relevanceOf);
        o[g.id] = DEFAULT_OPEN.includes(g.id) || p.answered < p.total;
    }
    return o;
}

/**
 * The form and its baseline (the settings as last loaded or saved). Fresh
 * Refresh the baseline during render and retain local edits in the same
 * organisation. A change typed and taken back leaves an empty patch.
 */
function useSettingsForm(settings: Record<string, unknown> | null | undefined, fields: ReadonlySet<string>) {
    const [form, setForm] = useState(() => normaliseSettings(settings));
    const [saved, setSaved] = useState(() => normaliseSettings(settings));
    const [seenSettings, setSeenSettings] = useState(settings);
    if (seenSettings !== settings) {
        setSeenSettings(settings);
        const next = normaliseSettings(settings);
        const edits = settings?.organization_id === seenSettings?.organization_id ? changedSettings(form, saved, fields) : {};
        setForm({ ...next, ...Object.fromEntries(Object.keys(edits).map(name => [name, form[name]])) });
        setSaved(next);
    }
    const patch = useMemo(() => changedSettings(form, saved, fields), [form, saved, fields]);
    return { form, setForm, saved, setSaved, patch, dirty: Object.keys(patch).length > 0 };
}

/**
 * Which groups are open: the reader's own toggles over the arrival default,
 * which is decided once, when the settings first arrive (a group does not
 * fold shut the moment its last question is answered).
 */
function useGroupOpen(ready: boolean, settings: Record<string,unknown>|null|undefined, activeGroups: Readonly<SettingsGroupDef>[], relevanceOf: (frameworkId: string) => string) {
    const [toggled, setToggled] = useState<Record<string, boolean>>({});
    const [arrivalOpen, setArrivalOpen] = useState<Record<string, boolean> | null>(null);
    if (ready && arrivalOpen === null) setArrivalOpen(openOnArrival(activeGroups, normaliseSettings(settings), relevanceOf));
    const onToggle = (id: string) => (next: boolean) => setToggled(prev => ({ ...prev, [id]: next }));
    return {
        active: (g: { id: string; }) => ({ open: toggled[g.id] ?? arrivalOpen?.[g.id] ?? DEFAULT_OPEN.includes(g.id), onToggle: onToggle(g.id) }),
        off: (g: { id: string; }) => ({ open: toggled[g.id] ?? false, onToggle: onToggle(g.id) }),
    };
}

/**
 * The edit's leave guard: while `dirty`, the hub asks through useConfirm
 * before navigating away, and the browser asks before the tab closes. Both
 * go when the form is clean again (saved) and on unmount. Returns the
 * confirm dialog to mount.
 */
function useLeaveGuard(dirty: boolean, setLeaveGuard: unknown) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    useEffect(() => {
        if (!dirty) return undefined;
        const hub = typeof setLeaveGuard === 'function' ? setLeaveGuard : null;
        hub?.(() => confirm({
            title: t('compliance.set_leave_confirm', 'Discard unsaved settings?'),
            description: t('compliance.set_leave_desc', 'The changes you made here have not been saved.'),
            confirmLabel: t('compliance.set_leave_discard', 'Discard changes'),
            cancelLabel: t('common.cancel', 'Cancel'),
            destructive: true,
        }));
        const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => {
            hub?.(null);
            window.removeEventListener('beforeunload', onBeforeUnload);
        };
    }, [dirty, setLeaveGuard, confirm, t]);
    return confirmDialog;
}

type Translate = (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string;

interface FrameworksApi {
    byId?: (id: string) => { relevance?: string } | null | undefined;
    setRelevance?: (id: string, value: string) => unknown;
    isEnabled?: (id: string) => boolean;
    frameworks?: unknown;
}

interface SettingsPageArgs {
    data?: {
        core?: {
            settings?: Record<string, unknown> | null;
            saveSettings?: (body: Record<string, unknown>) => unknown;
            overview?: { settings?: { org_name?: string | null } | null; organization_name?: string | null } | null;
        };
        frameworks?: FrameworksApi | null;
        policy?: ReturnType<typeof useComplianceControls>;
        orgUsers?: OrgUser[] | null;
    } | undefined;
    isMobile?: boolean | undefined;
    setLeaveGuard?: ((guard: (() => Promise<boolean>) | null) => void) | null;
    navigate?: ((sectionId: string) => void) | null;
}

export default function SettingsPage({ data = {}, isMobile = false, setLeaveGuard = null, navigate = null }: SettingsPageArgs) {
    const { t } = useTranslation();
    const core = data.core || {};
    const frameworks = data.frameworks || null;
    const orgUsers = data.orgUsers ?? null;
    const settings = core.settings;
    const ready = !!settings && typeof settings === 'object';
    const groups = useMemo(() => visibleSettingsGroups(data.policy), [data.policy]);
    const fields = useMemo(() => new Set(groups.flatMap(group => group.fields.map(field => field.name))), [groups]);

    const { form, setForm, saved, setSaved, patch, dirty } = useSettingsForm(settings, fields);
    const [saving, setSaving] = useState(false);
    const [offOpen, setOffOpen] = useState(false);
    const confirmDialog = useLeaveGuard(dirty, setLeaveGuard);

    const relevanceOf = (id: string) => frameworks?.byId?.(id)?.relevance || 'unknown';
    const setRelevance = (id: string, value: string) => frameworks?.setRelevance?.(id, value);
    const inactive = (group: SettingsGroupDef) => group.id !== 'general' && (data.policy
        ? !data.policy.controls?.frameworks.find(row => row.id === group.framework)?.active
        : groupIsInactive(group, frameworks));
    const activeGroups = groups.filter(g => !inactive(g));
    const offGroups = groups.filter(inactive);
    const openState = useGroupOpen(ready, settings, activeGroups, relevanceOf);

    const update = (name: string, value: SettingsValue) => {
        if (name === '__fill_dpo__') {
            const u = (value || {}) as MemberValue;
            setForm(prev => ({ ...prev, dpo_name: u.displayName || prev.dpo_name, dpo_email: u.email || prev.dpo_email, dpo_phone: u.phone || prev.dpo_phone }));
            return;
        }
        setForm(prev => ({ ...prev, [name]: value }));
    };

    const save = async () => {
        if (!ready || saving || !dirty) return;
        setSaving(true);
        const submitted = Object.fromEntries(Object.keys(patch).map(name => [name, form[name]]));
        try {
            await core.saveSettings?.(patch);
            setSaved(previous => ({ ...previous, ...submitted }));
        } catch (err) { logger.debug('the hook owns the error toast', err); }
        finally { setSaving(false); }
    };

    const publicDsrUrl = useMemo(() => {
        const base = String(form.public_base_url || '').trim().replace(/\/+$/, '')
            || (typeof window !== 'undefined' && window.location ? window.location.origin : '');
        return `${base}/privacy/requests`;
    }, [form.public_base_url]);

    const generalFooters = {
        public: (
            <div className={cx('rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2.5 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="settings-dsr-hint">
                {t('compliance.public_dsr_hint', 'Data subjects can submit privacy requests without an account — link this page from your privacy notice:')}{' '}
                <code className="text-[var(--ui-text)] [overflow-wrap:anywhere]">{publicDsrUrl}</code>
            </div>
        ),
    };

    const groupProps = (g: Readonly<SettingsGroupDef>, inactive: boolean) => ({
        group: g, form, saved, onChange: update, orgUsers, inactive, relevanceOf, onRelevance: setRelevance,
        ...(inactive ? openState.off(g) : openState.active(g)),
    });
    const column = `w-full ${isMobile ? '' : 'max-w-[860px]'}`;

    return (
        <div className="h-full min-h-0 overflow-y-auto flex flex-col" data-testid="settings-page">
            <div className={`${column} ${PAGE_FRAME}`}>
                {!ready && (
                    <div className={cx('rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-4 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="settings-loading">
                        {t('compliance.set_loading', 'Reading your compliance settings…')}
                    </div>
                )}

                {activeGroups.map(g => (
                    <SettingsGroup key={g.id} {...groupProps(g, false)} sectionFooters={g.id === 'general' ? generalFooters : null} />
                ))}

                {data.policy && ready && <MemoryRetentionControls settings={settings} save={core.saveSettings}
                    canManage={!data.policy.failed && data.policy.controls?.canManage === true} />}

                <ChatMonitoringCard
                    orgName={core.overview?.settings?.org_name || core.overview?.organization_name || null}
                    onOpenChecks={typeof navigate === 'function' ? () => navigate('gdpr') : null}
                />

                {offGroups.length > 0 && (
                    <FrameworksOff groups={offGroups} open={offOpen} onToggle={setOffOpen} t={t}>
                        {offGroups.map(g => (
                            <SettingsGroup key={g.id} {...groupProps(g, true)} />
                        ))}
                    </FrameworksOff>
                )}
                {data.policy?.controls?.canPublishSecurityTxt === false && groups.some(g => g.id === 'cra') && (
                    <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('compliance.set_security_txt_host_only', 'Only the organisation designated to manage this host can publish security.txt.')}
                    </p>
                )}
            </div>

            <div className="sticky bottom-0 z-10 mt-auto border-t border-[var(--ui-border)] bg-[var(--ui-bg-surface)]">
                <div className={`${column} flex items-center gap-2 px-4 py-3 @[1100px]/cpage:px-6`}>
                    <Button
                        variant="primary"
                        icon={Save}
                        onClick={save}
                        disabled={!ready || saving || !dirty}
                        data-testid="settings-save"
                    >
                        {saving ? t('compliance.saving', 'Saving…') : t('compliance.save', 'Save')}
                    </Button>
                    {dirty && !saving && (
                        <StatusPill tone="warning" testId="settings-dirty">{t('compliance.set_unsaved', 'Unsaved changes')}</StatusPill>
                    )}
                </div>
            </div>
            {confirmDialog}
        </div>
    );
}

/**
 * The groups of the frameworks that are off, behind one disclosure: their
 * names and the "answers are kept" sentence are visible while it is closed.
 */
interface FrameworksOffProps {
    groups: readonly Readonly<SettingsGroupDef>[];
    t: Translate;
    open: boolean;
    onToggle: (value: boolean) => void;
    children?: React.ReactNode;
}

function FrameworksOff({ groups, open, onToggle, t, children }: FrameworksOffProps) {
    const panelId = useId();
    return (
        <section className="shrink-0 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]" data-testid="settings-frameworks-off">
            <button
                type="button"
                onClick={() => onToggle(!open)}
                aria-expanded={open}
                aria-controls={open ? panelId : undefined}
                className={cx('flex w-full items-start gap-2 rounded-[var(--ui-radius-lg)] px-4 py-3 text-left transition-colors hover:bg-[var(--ui-bg-hover)]', FOCUS_RING_INSET)}
                data-testid="settings-frameworks-off-toggle"
            >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">
                        {t('compliance.set_frameworks_off', 'Frameworks that are off ({n})', { n: groups.length })}
                    </span>
                    <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="settings-frameworks-off-names">
                        {groups.map(g => t(g.titleKey, g.titleEn)).join(' · ')}
                    </span>
                    <span className={cx('text-[var(--ui-text-subtle)]', TEXT_SM)}>
                        {t('compliance.set_frameworks_off_note', 'The answers are kept and start counting when you turn the framework on.')}
                    </span>
                </span>
                <ChevronDown aria-hidden="true" className={cx('mt-1 size-4 shrink-0 text-[var(--ui-text-subtle)] transition-transform', open && 'rotate-180')} />
            </button>
            {open && (
                <div id={panelId} className="flex flex-col gap-4 px-4 pb-4" data-testid="settings-frameworks-off-body">
                    {children}
                </div>
            )}
        </section>
    );
}

;
