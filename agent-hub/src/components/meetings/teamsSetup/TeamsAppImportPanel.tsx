import { useId, useState } from 'react';
import { Building2, Loader2, Stethoscope } from 'lucide-react';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Checkbox, Select, Switch } from '@/ui/fields';
import useConfirm from '@/components/shared/useConfirm';
import { isDiagnosticsRateLimited, useTeamsOrgOverview } from '@/api/queries/teamsSetup';
import {
    appImportErrorCode, useRunTeamsAppImportDiagnostics, useSaveTeamsAppImport, useTeamsAppImport,
} from '@/api/queries/teamsAppImport';
import { errorMessage } from '@/utils/caughtError';
import DiagnosticsChecklist from './DiagnosticsChecklist';
import { codeText, fixText, fixerText } from './checkText';
import type { AppImportBody, TeamsAppImportState, TeamsMemberRow } from './types';
import { useOrgAutoImport } from './useOrgAutoImport';

/** The members list comes with the overview; the same window as its default shares the cache. */
const OVERVIEW_DAYS = 7;

const BOX = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]';
const BADGE = 'inline-block rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-1.5 py-0.5 text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)] font-medium text-[var(--ui-text-muted)]';
const TEXT_MD = 'text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)]';

type Availability = TeamsAppImportState['availability']['reason'];

/** Why organisation-wide import cannot be switched on: the result code and the fix for it (always the platform admin). */
const UNAVAILABLE: Partial<Record<Availability, { code: string; fix: string }>> = {
    instance_disabled: { code: 'app_import_disabled_instance', fix: 'teams_setup.fix.instance_disabled' },
    tenant_not_bound: { code: 'tenant_not_bound', fix: 'teams_setup.fix.bind_directory' },
    tenant_mismatch_sso: { code: 'tenant_mismatch_sso', fix: 'teams_setup.fix.bind_directory' },
    app_not_configured: { code: 'app_not_configured', fix: 'teams_setup.fix.configure_app_registration' },
};

const memberName = (m: TeamsMemberRow) => m.displayName || m.username || m.userId;

/** The words for a refused save; anything else shows the server's own message. */
function saveErrorText(t: TranslateFn, err: unknown): string | undefined {
    switch (appImportErrorCode(err)) {
        case 'app_import_unavailable': return t('teams_setup.app_import.error_unavailable');
        case 'not_a_member': return t('teams_setup.app_import.error_not_a_member');
        case 'too_many_selected': return t('teams_setup.app_import.error_too_many');
        default: return errorMessage(err);
    }
}

function UnavailableNotice({ reason }: { reason: Availability }) {
    const { t } = useTranslation();
    const why = UNAVAILABLE[reason];
    return (
        <div role="status" className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-warning-soft)] px-4 py-3 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)]">
            <p className="font-medium text-[var(--ui-warning)]">{t('teams_setup.app_import.unavailable')}</p>
            {why && (
                <>
                    <p className="mt-1 text-[var(--ui-text-muted)]">{codeText(t, why.code)}</p>
                    <p className="mt-1 text-[var(--ui-text)]">{fixText(t, why.fix)}</p>
                    <p className="mt-0.5 text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)] text-[var(--ui-text-muted)]">
                        <span className="font-medium">{t('teams_setup.ui.who_fixes')}:</span> {fixerText(t, 'platform_admin')}
                    </p>
                </>
            )}
        </div>
    );
}

interface MemberPickerProps {
    members: TeamsMemberRow[];
    selected: string[];
    disabled: boolean;
    onChange: (ids: string[]) => void;
}

/** Tick the members organisation-wide import covers. Ids not in the list (a cut-short overview) are kept. */
function MemberPicker({ members, selected, disabled, onChange }: MemberPickerProps) {
    const { t } = useTranslation();
    const chosen = new Set(selected);
    const toggle = (id: string, on: boolean) => onChange(on ? [...selected, id] : selected.filter((s) => s !== id));
    return (
        <fieldset className={`${BOX} px-4 py-3`} disabled={disabled}>
            <legend className="px-1 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-medium text-[var(--ui-text)]">{t('teams_setup.app_import.select_members')}</legend>
            {members.length === 0 ? (
                <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('teams_setup.members.empty')}</p>
            ) : (
                <ul className="max-h-64 overflow-y-auto flex flex-col gap-1.5">
                    {members.map((m) => (
                        <li key={m.userId}>
                            <label className={`flex cursor-pointer flex-wrap items-center gap-2 text-[var(--ui-text)] ${TEXT_MD}`}>
                                <Checkbox checked={chosen.has(m.userId)} onChange={(e) => toggle(m.userId, e.target.checked)} />
                                <span>{memberName(m)}</span>
                                {!m.verifiedMicrosoftIdentity && <span className={BADGE}>{t('teams_setup.members.no_identity')}</span>}
                                {!m.meetingNotesAccess && <span className={BADGE}>{t('teams_setup.members.no_access')}</span>}
                            </label>
                        </li>
                    ))}
                </ul>
            )}
        </fieldset>
    );
}

function CoverageChoice({ value, disabled, onChange }: { value: AppImportBody['coverage']; disabled: boolean; onChange: (v: AppImportBody['coverage']) => void }) {
    const { t } = useTranslation();
    const name = useId();
    const option = (v: AppImportBody['coverage'], label: string) => (
        <label className={`flex cursor-pointer items-center gap-2 text-[var(--ui-text)] ${TEXT_MD}`}>
            <input type="radio" className="size-4 accent-[var(--ui-primary)]" name={name} value={v} checked={value === v} onChange={() => onChange(v)} />
            {label}
        </label>
    );
    return (
        <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
            <legend className="mb-1 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-medium text-[var(--ui-text)]">{t('teams_setup.app_import.coverage')}</legend>
            {option('all', t('teams_setup.app_import.coverage_all'))}
            {option('selected', t('teams_setup.app_import.coverage_selected'))}
        </fieldset>
    );
}

interface SwitchRowProps {
    checked: boolean;
    onChange: (checked: boolean) => void;
    disabled: boolean;
    label: string;
    description: string;
}

/**
 * An on/off row: the name (14) and what it does (13) on the left, the switch (named by the name) on the right.
 * The whole row is the label, so a click on the words moves the switch, as in mcpLibrary/SwitchRow and OrgSwitchRow.
 */
function SwitchRow({ checked, onChange, disabled, label, description }: SwitchRowProps) {
    const id = useId();
    const switchId = useId();
    return (
        <label htmlFor={switchId} className={`flex items-start justify-between gap-4 ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
            <span className="min-w-0">
                <span id={id} className={`block font-medium text-[var(--ui-text)] ${TEXT_MD}`}>{label}</span>
                <span className="mt-0.5 block text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{description}</span>
            </span>
            <Switch id={switchId} checked={checked} onChange={onChange} disabled={disabled} aria-labelledby={id} />
        </label>
    );
}

type SaveMessage = { type: 'success' | 'error'; text: string | undefined } | null;

function SaveRow({ busy, blocked, message, onSave }: { busy: boolean; blocked: boolean; message: SaveMessage; onSave: () => void }) {
    const { t } = useTranslation();
    return (
        <div className="flex items-center gap-3">
            <Button variant="primary" onClick={onSave} disabled={busy || blocked}>
                {busy ? t('teams_setup.app_import.saving') : t('teams_setup.app_import.save')}
            </Button>
            {message && (
                <span role={message.type === 'error' ? 'alert' : undefined} className={`text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] font-medium ${message.type === 'success' ? 'text-[var(--ui-success)]' : 'text-[var(--ui-danger)]'}`}>
                    {message.text}
                </span>
            )}
        </div>
    );
}

interface AppImportFormProps {
    state: TeamsAppImportState;
    members: TeamsMemberRow[];
    /**
     * The organisation's automatic-import value: false = off for everyone, null = members
     * decide, undefined = not loaded yet (no hint then).
     */
    orgAutoImport: boolean | null | undefined;
    /** The organisation whose "Import automatically" choice is shown next to the switch (the caller's own). */
    orgId?: string | null;
}

/**
 * Why organisation-wide import alone may import nothing. The per-user default is off, and a
 * covered member who never connected cannot mark meetings (the Upcoming tab needs their own
 * connection), so unless the organisation switched automatic import on for everyone, or the
 * member did in their own settings, nothing is found for them.
 */
function AutoImportHint({ orgAutoImport }: { orgAutoImport: boolean | null | undefined }) {
    const { t } = useTranslation();
    if (orgAutoImport === false) return <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-warning)]">{t('teams_setup.app_import.auto_import_off_hint')}</p>;
    if (orgAutoImport === null) return <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-warning)]">{t('teams_setup.app_import.auto_import_members_decide_note')}</p>;
    return null;
}

/** The settings: on/off, who is covered, the counts; switching on asks first. */
function AppImportForm({ state, members, orgAutoImport, orgId = null }: AppImportFormProps) {
    const { t } = useTranslation();
    const save = useSaveTeamsAppImport();
    const auto = useOrgAutoImport(orgId);
    const { confirm, confirmDialog } = useConfirm();
    const [draft, setDraft] = useState<AppImportBody | null>(null);
    const [message, setMessage] = useState<SaveMessage>(null);
    const { settings, availability, counts } = state;
    const form: AppImportBody = draft ?? { enabled: settings.enabled, coverage: settings.coverage, selectedUserIds: settings.selectedUserIds };
    const update = (patch: Partial<AppImportBody>) => {
        setMessage(null);
        // Switching organisation-wide import on proposes importing automatically too (the admin confirms on save).
        if (patch.enabled && !form.enabled && auto.available && !auto.stored) auto.set(true);
        setDraft({ ...form, ...patch });
    };
    const available = availability.reason === 'ok';
    const busy = save.isPending || auto.saving;

    const onSave = async () => {
        setMessage(null);
        if (form.enabled && !settings.enabled) {
            const withAuto = auto.available && auto.value && !auto.stored;
            const ok = await confirm({
                title: t('teams_setup.app_import.title'),
                description: withAuto
                    ? `${t('teams_setup.app_import.confirm_enable')} ${t('teams_setup.app_import.confirm_auto_import')}`
                    : t('teams_setup.app_import.confirm_enable'),
                confirmLabel: t('common.confirm'), cancelLabel: t('common.cancel'),
            });
            if (!ok) return;
        }
        try {
            await save.mutateAsync(form);
            await auto.save();
            setDraft(null);
            setMessage({ type: 'success', text: t('teams_setup.app_import.saved') });
        } catch (e) {
            setMessage({ type: 'error', text: saveErrorText(t, e) });
        }
    };

    return (
        <div className="flex flex-col gap-3">
            {!available && <UnavailableNotice reason={availability.reason} />}
            {available && availability.tenantId && (
                <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('teams_setup.app_import.tenant', { tenantId: availability.tenantId })}</p>
            )}
            <SwitchRow
                checked={form.enabled} onChange={(v) => update({ enabled: v })}
                // Switching off stays possible when the server can no longer offer it.
                disabled={busy || (!available && !form.enabled)}
                label={t('teams_setup.app_import.enable')} description={t('teams_setup.app_import.audit_note')}
            />
            {form.enabled && auto.available && (
                <SwitchRow
                    checked={auto.value} onChange={(v) => { setMessage(null); auto.set(v); }} disabled={busy}
                    label={t('teams_setup.app_import.auto_import_toggle')} description={t('teams_setup.app_import.auto_import_toggle_desc')}
                />
            )}
            {form.enabled && !auto.available && <AutoImportHint orgAutoImport={orgAutoImport} />}
            <CoverageChoice value={form.coverage} disabled={busy} onChange={(v) => update({ coverage: v })} />
            {form.coverage === 'selected' && (
                <MemberPicker members={members} selected={form.selectedUserIds} disabled={busy} onChange={(ids) => update({ selectedUserIds: ids })} />
            )}
            <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]" data-testid="teams-app-import-counts">{t('teams_setup.app_import.counts', { ...counts })}</p>
            <SaveRow busy={busy} blocked={form.enabled && !available} message={message} onSave={onSave} />
            {confirmDialog}
        </div>
    );
}

/** The option B checklist, run for one covered member (the caller by default on the server). */
function AppImportTest({ members }: { members: TeamsMemberRow[] }) {
    const { t } = useTranslation();
    const selectId = useId();
    const run = useRunTeamsAppImportDiagnostics();
    const covered = members.filter((m) => m.appImportCovered);
    const [probe, setProbe] = useState('');
    const probeUserId = covered.some((m) => m.userId === probe) ? probe : covered[0]?.userId;
    const busy = run.isPending;
    let error: string | null = null;
    if (run.isError) {
        if (isDiagnosticsRateLimited(run.error)) error = t('teams_setup.ui.rate_limited');
        else if (appImportErrorCode(run.error) === 'not_a_member') error = t('teams_setup.app_import.error_not_a_member');
        else error = t('teams_setup.ui.test_failed');
    }
    return (
        <div className="flex flex-col gap-3" data-testid="teams-app-import-test">
            <div className="flex flex-wrap items-center gap-3">
                {covered.length > 0 && (
                    <label htmlFor={selectId} className="flex items-center gap-2 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text)]">
                        {t('teams_setup.app_import.probe_user')}
                        <Select id={selectId} value={probeUserId} onChange={(e) => setProbe(e.target.value)} disabled={busy}>
                            {covered.map((m) => <option key={m.userId} value={m.userId}>{memberName(m)}</option>)}
                        </Select>
                    </label>
                )}
                <Button variant="secondary" icon={Stethoscope} busy={busy} onClick={() => run.mutate(probeUserId ? { probeUserId } : {})}>
                    {busy ? t('teams_setup.ui.testing') : t('teams_setup.app_import.test')}
                </Button>
                {error && <span role="alert" className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] font-medium text-[var(--ui-danger)]">{error}</span>}
            </div>
            {run.data && <DiagnosticsChecklist checks={run.data.checks} overall={run.data.overall} ranAt={run.data.ranAt} />}
        </div>
    );
}

/**
 * Option B for the organisation admin: import the Teams meetings of covered members with the
 * app's own (application) permissions, without each of them connecting
 * (/api/teams-setup/org/app-import). Off by default; the server decides whether it can be
 * switched on (tenant linked, app registration, instance switch) and who is covered. The
 * member list comes from the members overview, so nothing here asks Microsoft.
 */
interface TeamsAppImportPanelProps {
    /** Drawn inside the organisation-wide card of the setup guide, which already names and explains it: no heading of its own. */
    embedded?: boolean;
    /** The caller's own organisation: shows its "Import automatically" switch next to organisation-wide import. */
    orgId?: string | null;
}

export default function TeamsAppImportPanel({ embedded = false, orgId = null }: TeamsAppImportPanelProps) {
    const { t } = useTranslation();
    const state = useTeamsAppImport();
    const overview = useTeamsOrgOverview(OVERVIEW_DAYS);
    const members = overview.data?.members ?? [];

    return (
        <section className="flex flex-col gap-3" aria-label={t('teams_setup.app_import.title')} data-testid="teams-app-import">
            {!embedded && (
                <div>
                    <h4 className="flex items-center gap-2 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-semibold text-[var(--ui-text)]">
                        <Building2 className="size-4 text-[var(--ui-text-muted)]" aria-hidden="true" />
                        {t('teams_setup.app_import.title')}
                    </h4>
                    <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('teams_setup.app_import.intro')}</p>
                </div>
            )}
            {state.isLoading && (
                <div className={`flex items-center gap-2 px-4 py-3 ${BOX}`}>
                    <Loader2 className="size-4 animate-spin text-[var(--ui-text-muted)]" aria-hidden="true" />
                    <span className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('common.loading', 'Loading…')}</span>
                </div>
            )}
            {state.isError && <p className={`px-4 py-3 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)] ${BOX}`}>{t('teams_setup.app_import.unavailable')}</p>}
            {state.data && (
                <>
                    <AppImportForm state={state.data} members={members} orgId={orgId} orgAutoImport={overview.data ? (overview.data.settings?.autoImport ?? null) : undefined} />
                    <AppImportTest members={members} />
                </>
            )}
        </section>
    );
}
