import { useEffect, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { useAgentBindings } from '@/api/queries/automation/agentBindings';
import { useAutomationShares, type AutomationShares, type Share, type ShareRole } from '@/api/queries/automation/people';
import { isAgentCalled, storedConnections, wantsCallerDefault } from './agentCallFacts';
import ConnectionsNote from './ConnectionsNote';
import SharingDialog from './SharingDialog';
import { SectionHeading, withDefinition, type SaveFn, type SettingsAutomation } from './settingsUi';
import { useSharingLocked } from './useSharingLocked';

type T = ReturnType<typeof useTranslation>['t'];

/** "everyone in Finance, S. de Boer" for one role, or null when nobody has it. */
function whoHas(shares: Share[], role: ShareRole, t: T): string | null {
    const names = shares.filter(s => s.role === role).map(s => (s.principalType === 'group'
        ? t('automations.sharing.everyone_in', 'everyone in {name}', { name: s.name })
        : s.name));
    if (names.length > 3) return t('automation_library.access_more', '{names} and {count} more', {
        names: names.slice(0, 2).join(', '), count: names.length - 2,
    });
    return names.length ? names.join(', ') : null;
}

function Pill({ label, value }: { label: string; value: string }) {
    return (
        <span className="inline-flex max-w-full items-center gap-1.5 px-2.5 py-[5px] rounded-full border border-[var(--border-default)] bg-[var(--bg-card)]">
            <b className="shrink-0 font-semibold">{label}</b>
            <span className="truncate text-[var(--text-secondary)]" title={value}>{value}</span>
        </span>
    );
}

function RolePills({ list, onChange, canChange }: { list: Share[]; onChange?: () => void; canChange: boolean }) {
    const { t } = useTranslation();
    const onlyOwner = t('automations.sharing.only_owner', 'only the owner');
    const viewers = whoHas(list, 'view', t);
    const editors = whoHas(list, 'edit', t);
    const starters = whoHas(list, 'run', t);
    return (
        <>
            <Pill label={t('automations.sharing.role_edit', 'Can edit')} value={editors || onlyOwner} />
            {(starters || !editors) && <Pill label={t('automations.sharing.role_run', 'Can start')} value={starters || onlyOwner} />}
            {viewers && <Pill label={t('automations.sharing.role_view', 'Can view')} value={viewers} />}
            {onChange && (
                <button
                    type="button"
                    onClick={onChange}
                    className="px-2.5 py-[5px] rounded-full border border-dashed border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]"
                >
                    {canChange ? t('automations.sharing.change_pill', 'Change') : t('automations.sharing.view_pill', 'View')}
                </button>
            )}
        </>
    );
}

/** What the section shows, from the shares answer (when it came) and what the page knows. */
function viewOf(data: AutomationShares | undefined, planLocked: boolean, isMine: boolean, t: T) {
    const fallbackOwner = isMine ? t('automations.sharing.you_plain', 'you') : '';
    if (!data) return { locked: planLocked, canManage: isMine, ownerName: fallbackOwner };
    return {
        locked: planLocked || data.sharingAvailable === false,
        canManage: data.canManage ?? isMine,
        ownerName: data.owner?.name || fallbackOwner,
    };
}

function automationFacts(a: SettingsAutomation | null) {
    return {
        callerMode: storedConnections(a?.definition) === 'caller',
        agentCalled: isAgentCalled(a?.definition),
        id: a?.id || null,
        title: a?.title || '',
        // A row without `myRole` predates sharing: only its owner could load it.
        isMine: (a?.myRole ?? 'owner') === 'owner',
        // An org admin gets myRole 'owner' too, but is not the owner.
        youOwn: (a?.myRole ?? 'owner') === 'owner' && a?.accessVia !== 'admin',
    };
}

/** The names of the agents that may start it (bound to it), for the dialog's line. */
function useAgentNames(id: string | null, agentCalled: boolean): string[] {
    const bindings = useAgentBindings(id, { enabled: agentCalled });
    return (bindings.data?.bindings || []).map(b => b.name).filter((n): n is string => !!n);
}

/** "Mail and files go out from" is the owner's choice (server: ownerOnlyFields); undefined for anyone else. */
function useConnectionsSave(automation: SettingsAutomation | null, youOwn: boolean, onSave: SaveFn | undefined, setError: (e: string | null) => void) {
    const { t } = useTranslation();
    if (!youOwn || !onSave) return undefined;
    return async (next: 'owner' | 'caller') => {
        setError(null);
        const policy = (automation?.definition as { runPolicy?: Record<string, unknown> } | null | undefined)?.runPolicy || {};
        try { await onSave(withDefinition(automation, 'runPolicy', { ...policy, connections: next })); } catch { setError(t('automations.settings.save_failed', 'Could not save this change.')); }
    };
}

/**
 * A new automation that an agent starts and that sends mail goes out from the
 * colleague who asks: written once, for the owner, while it never went live and
 * nobody chose (agentCallFacts.wantsCallerDefault). The choice then shows, and
 * stays changeable, in the sharing dialog.
 */
function useCallerDefault(automation: SettingsAutomation | null, youOwn: boolean, setConnections: ((v: 'caller') => Promise<void>) | undefined) {
    const done = useRef<string | null>(null);
    const wanted = !!automation?.id && youOwn && !!setConnections
        && wantsCallerDefault(automation.definition, { neverLive: automation.liveVersion == null });
    useEffect(() => {
        if (!wanted || !setConnections || done.current === automation?.id) return;
        done.current = automation?.id || null;
        void setConnections('caller');
    }, [wanted, setConnections, automation?.id]);
}

function AccessPlanHint({ existing }: { existing: number }) {
    const { t } = useTranslation();
    return (
        <p className="flex items-center gap-1.5 text-[var(--text-tertiary)]" data-testid="sharing-locked">
            <Lock className="w-3 h-3" aria-hidden />
            {existing
                ? t('automations.sharing.locked_hint_existing', 'Sharing with more colleagues is available on a higher plan. The people who already have access keep it, and you can still remove them.')
                : t('automations.sharing.locked_hint', 'Sharing an automation with colleagues is available on a higher plan. Until then only you can see, start and edit it.')}
        </p>
    );
}

function AccessUnavailable({ shares }: { shares: ReturnType<typeof useAutomationShares> }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-2 text-[13px]" data-testid="sharing-section">
            <SectionHeading>{t('automations.sharing.title', 'Who can do what')}</SectionHeading>
            {shares.isError ? (
                <div role="alert" className="text-[var(--error-ink)]">
                    {t('automation_library.shares_error', 'Could not load the access list. Try again before changing permissions.')}
                    <button type="button" onClick={() => void shares.refetch()} className="ml-2 underline">
                        {t('automation_library.retry_load', 'Try again')}
                    </button>
                </div>
            ) : <span role="status">{t('automations.people.loading', 'Loading people…')}</span>}
        </div>
    );
}

/**
 * Settings › Who can do what (artboard 5b): who owns the automation, who may edit
 * and who may start it, as pills; "Change" opens the sharing dialog (5e-5).
 * Sharing is a plan feature (`automation_sharing`); without it the section
 * shows the owner and says why there is nothing to change.
 */
export default function SharingSection({ automation, onSave, onAutomationChange }: {
    automation: SettingsAutomation | null;
    onSave?: SaveFn;
    /** The automation row changed outside `onSave` (an ownership transfer). */
    onAutomationChange?: (next: SettingsAutomation) => void;
}) {
    const { t } = useTranslation();
    const planLocked = useSharingLocked();
    const [open, setOpen] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const { id, title, isMine, youOwn, callerMode, agentCalled } = automationFacts(automation);
    const shares = useAutomationShares(id);
    const agentNames = useAgentNames(id, agentCalled);
    const setConnections = useConnectionsSave(automation, youOwn, onSave, setSaveError);
    useCallerDefault(automation, youOwn, setConnections);
    const { locked, canManage, ownerName } = viewOf(shares.data, planLocked, isMine, t);
    // Existing shares keep working after the plan lapses, and taking access
    // away is never gated: they stay visible and removable.
    const existing = shares.data?.shares || [];
    const showList = !locked || existing.length > 0;
    if (id && (shares.isError || !shares.data)) return <AccessUnavailable shares={shares} />;

    return (
        <div className="flex flex-col gap-2.5 text-xs" data-testid="sharing-section">
            <SectionHeading>{t('automations.sharing.title', 'Who can do what')}</SectionHeading>
            <div className="flex gap-2 flex-wrap items-center">
                <Pill label={t('automations.sharing.role_owner', 'Owner')} value={ownerName} />
                {showList && <RolePills list={existing} canChange={canManage} onChange={id ? () => setOpen(true) : undefined} />}
            </div>
            {showList && <ConnectionsNote callerMode={callerMode} />}
            {saveError && <p role="alert" className="text-[var(--error)]">{saveError}</p>}
            {locked && <AccessPlanHint existing={existing.length} />}
            {id && showList && open && (
                <SharingDialog
                    open={open}
                    onClose={() => setOpen(false)}
                    automationId={id}
                    title={title}
                    isMine={canManage}
                    youOwn={youOwn}
                    callerMode={callerMode}
                    onConnections={setConnections}
                    agentNames={agentNames}
                    canAdd={!locked}
                    onTransferred={(result) => {
                        if (result.automation && automation) onAutomationChange?.({ ...automation, ...result.automation });
                    }}
                />
            )}
        </div>
    );
}
