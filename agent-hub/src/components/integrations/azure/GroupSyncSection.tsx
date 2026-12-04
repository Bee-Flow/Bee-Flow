// The body of an organisation's Entra ID group sync (GroupSyncBlock holds the
// state and the calls): the last run with "Sync now", the outcome of a run,
// and, once a directory is connected, the sync settings and the permissions
// the app registration needs. Theme tokens only; Microsoft blue is for the logo.

import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Clock, RefreshCw, XCircle } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { SettingRow, SettingsList } from '@/components/shared/SettingsList';
import { ALERT_ERROR, ALERT_SUCCESS, ALERT_WARNING, CHIP } from '@/components/shared/adminUi';
import SwitchRow from '@/components/mcpLibrary/SwitchRow';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { relativeSince } from '@/components/integrations/nextcloud/ncSyncText';
import type { GroupSyncSettings, GroupSyncStatus, HeldBack, SyncResult } from './groupSync.types';

interface GroupSyncSectionProps {
    status: GroupSyncStatus;
    settings: GroupSyncSettings;
    onSync: () => void;
    /** Run again and apply the removals the brake on mass removal held back. */
    onConfirmRemovals: () => void;
    syncing: boolean;
    /** A directory is connected: the run and the settings are offered only then. */
    connected: boolean;
    syncResult: SyncResult | null;
    syncError: string | null;
    onSetting: (key: keyof GroupSyncSettings, value: number | boolean) => void;
    /** The line shown while no directory is connected. */
    notConnectedHint: string;
}

/** The Graph application permissions group sync reads with. */
const REQUIRED_PERMISSIONS = ['GroupMember.Read.All', 'User.Read.All', 'Application.Read.All'] as const;

/** When the periodic sync runs next, or null when it is off or never ran. */
function nextSyncLabel(t: TranslateFn, status: GroupSyncStatus, settings: GroupSyncSettings): { text: string; overdue: boolean } | null {
    if (!settings.periodicSync || !status.lastSyncAt) return null;
    const diffMs = new Date(status.lastSyncAt).getTime() + settings.syncIntervalHours * 3_600_000 - Date.now();
    if (diffMs < 0) return { text: t('azure.sync_overdue', 'Overdue'), overdue: true };
    const minutes = Math.floor(diffMs / 60000);
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (minutes < 1) return { text: t('azure.sync_next_imminent', 'Any moment'), overdue: false };
    if (hours < 1) return { text: `${minutes}m`, overdue: false };
    return { text: rest > 0 ? `${hours}h ${rest}m` : `${hours}h`, overdue: false };
}

function LastRunIcon({ result }: { result?: string }) {
    if (result === 'success') return <CheckCircle2 size={18} className="text-[var(--success-ink)]" />;
    if (result === 'partial') return <AlertTriangle size={18} className="text-[var(--warning-ink)]" />;
    if (result === 'error') return <XCircle size={18} className="text-[var(--error-ink)]" />;
    return <Clock size={18} className="text-[var(--ui-text-muted)]" />;
}

function LastRun({ status, settings, onSync, syncing, connected }: Pick<GroupSyncSectionProps, 'status' | 'settings' | 'onSync' | 'syncing' | 'connected'>) {
    const { t, resolvedLocale } = useTranslation();
    // How long ago, in the viewer's language ("5 minutes ago", "5 minuten geleden").
    const lastRun = relativeSince(status.lastSyncAt, resolvedLocale);
    const next = nextSyncLabel(t, status, settings);
    return (
        <div className="flex flex-wrap items-center gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] px-4 py-3">
            <span className="flex size-9 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]" aria-hidden="true">
                <LastRunIcon result={status.lastSyncResult} />
            </span>
            <div className="min-w-0 flex-1">
                <p className={cx('m-0 font-medium text-[var(--ui-text)]', TEXT_MD)}>
                    {lastRun
                        ? `${t('azure.sync_last_synced', 'Last synced')}: ${lastRun}`
                        : t('azure.sync_never', 'Never synced')}
                </p>
                {status.lastSyncAt && (
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {status.syncedGroups || 0} {t('azure.sso_group_s', 'group(s),')} {status.syncedUsers || 0} {t('azure.sso_user_s_synced', 'user(s) synced')}
                        {settings.periodicSync && ` · ${t('azure.sync_auto_every', 'Automatic sync every {hours}h', { hours: settings.syncIntervalHours })}`}
                    </p>
                )}
                {next && (
                    <p className={cx('m-0 flex items-center gap-1', TEXT_XS, next.overdue ? 'text-[var(--warning-ink)]' : 'text-[var(--success-ink)]')}>
                        <Clock size={12} aria-hidden="true" />
                        {t('azure.sync_next', 'Next sync')}: {next.text}
                    </p>
                )}
            </div>
            <Button variant="primary" size="sm" icon={RefreshCw} onClick={onSync} busy={syncing} disabled={!connected}>
                {syncing ? t('azure.sync_syncing', 'Syncing...') : t('azure.sync_groups_button', 'Sync now')}
            </Button>
        </div>
    );
}

function RunOutcome({ syncResult, syncError }: Pick<GroupSyncSectionProps, 'syncResult' | 'syncError'>) {
    const { t } = useTranslation();
    const [showDetails, setShowDetails] = useState(false);
    return (
        <>
            {syncResult && (
                <div className="flex flex-col gap-2">
                    <button type="button" className={`${ALERT_SUCCESS} w-full text-left`} onClick={() => setShowDetails(!showDetails)} aria-expanded={showDetails}>
                        <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                        <span className="flex-1 font-medium">
                            {t('azure.sync_groups_success', 'Sync completed')}: {syncResult.synced?.groups || 0} {t('azure.sso_group_s', 'group(s),')} {syncResult.synced?.users || 0} {t('azure.sso_new_user_s', 'new user(s)')}
                        </span>
                        {showDetails ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
                    </button>
                    {showDetails && syncResult.details && (
                        <div className={cx('max-h-[200px] overflow-y-auto rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] px-3 py-2 font-mono text-[var(--ui-text-muted)]', TEXT_XS)}>
                            {syncResult.details.map((d, i) => <div key={i}>{d}</div>)}
                        </div>
                    )}
                </div>
            )}
            {syncError && (
                <div className={ALERT_ERROR} role="alert">
                    <XCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <div>
                        <p className="m-0 font-medium">{t('azure.sync_groups_error', 'Sync failed')}</p>
                        <p className="m-0 mt-0.5">{syncError}</p>
                    </div>
                </div>
            )}
        </>
    );
}

function SyncSettings({ settings, onSetting }: Pick<GroupSyncSectionProps, 'settings' | 'onSetting'>) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-2">
            <h4 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('azure.sync_settings', 'Sync settings')}</h4>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('azure.sync_settings_autosave', 'Changes apply immediately.')}</p>
            <SettingsList>
                <div className="px-4 py-3">
                    <SwitchRow
                        checked={settings.autoActivateUsers}
                        onChange={(val) => onSetting('autoActivateUsers', val)}
                        label={t('azure.sync_auto_activate', 'Auto-activate synced users')}
                        description={t('azure.sync_auto_activate_desc', 'When enabled, new users from Entra ID groups are immediately active. When disabled, they require admin approval.')} />
                </div>
                <div className="flex flex-col gap-3 px-4 py-3">
                    <SwitchRow
                        checked={settings.destructiveSync}
                        onChange={(val) => onSetting('destructiveSync', val)}
                        label={t('azure.sync_destructive', 'Remove people from Bee Flow groups when they leave the group in Microsoft 365')}
                        description={t('azure.sync_destructive_desc', 'Someone who is no longer in a group assigned to the Bee Flow app leaves the matching Bee Flow group and loses what that group gave them. The group itself stays.')} />
                    {settings.destructiveSync && (
                        <Banner message={t('azure.sync_destructive_warning', 'People are only removed when Microsoft answered in full. If one sync would take many people out of their groups at once, nothing is removed until you confirm.')} />
                    )}
                </div>
                <div className="px-4 py-3">
                    <SwitchRow
                        checked={settings.periodicSync}
                        onChange={(val) => onSetting('periodicSync', val)}
                        label={t('azure.sync_periodic', 'Automatic periodic sync')}
                        description={t('azure.sync_periodic_desc', 'Automatically sync groups from Microsoft Entra ID at a regular interval.')} />
                </div>
                {settings.periodicSync && (
                    <SettingRow label={t('azure.sync_interval', 'Sync every')} htmlFor="group-sync-interval" inline>
                        <Select
                            id="group-sync-interval"
                            value={settings.syncIntervalHours}
                            onChange={(e) => onSetting('syncIntervalHours', parseInt(e.target.value, 10))}
                        >
                            <option value={1}>{t('azure.sso_1_hour', '1 hour')}</option>
                            <option value={3}>{t('azure.sso_3_hours', '3 hours')}</option>
                            <option value={6}>{t('azure.sso_6_hours', '6 hours')}</option>
                            <option value={12}>{t('azure.sso_12_hours', '12 hours')}</option>
                            <option value={24}>{t('azure.sso_24_hours', '24 hours')}</option>
                            <option value={48}>{t('azure.sso_48_hours', '48 hours')}</option>
                            <option value={168}>{t('azure.sso_weekly', 'Weekly')}</option>
                        </Select>
                    </SettingRow>
                )}
            </SettingsList>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('azure.sync_accounts_kept', 'The sync never deletes or blocks a Bee Flow account. Someone who is deleted in Microsoft 365 can no longer sign in with Microsoft, but keeps their Bee Flow account, their data and their seat until you remove them under People.')}
            </p>
        </div>
    );
}

/** The last run held its removals back: what it would have removed, and the one way to apply it. */
function HeldBackNotice({ heldBack, onConfirm, syncing }: { heldBack: HeldBack; onConfirm: () => void; syncing: boolean }) {
    const { t } = useTranslation();
    return (
        <div className={ALERT_WARNING} role="status">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div className="flex flex-col gap-2">
                <p className="m-0 font-medium">{t('azure.sync_held_back_title', 'Nothing was removed')}</p>
                <p className="m-0">
                    {t('azure.sync_held_back_body', 'This sync would take away {removals} of {memberships} group memberships at once. That usually means a group was unassigned from the Bee Flow app in Microsoft 365 by mistake. Check Enterprise applications › Bee Flow › Users and groups in Microsoft 365, then sync again.', { removals: heldBack.removals, memberships: heldBack.memberships })}
                </p>
                <div>
                    <Button variant="secondary" size="sm" onClick={onConfirm} busy={syncing}>
                        {t('azure.sync_held_back_confirm', 'The change is right: remove them')}
                    </Button>
                </div>
            </div>
        </div>
    );
}

function RequiredPermissions() {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-1.5 rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] px-4 py-3">
            <p className={cx('m-0 font-medium text-[var(--ui-text)]', TEXT_MD)}>{t('azure.sync_permissions_title', 'Required Azure Permissions')}</p>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('azure.sync_permissions_desc', 'Microsoft Entra ID group sync needs these Application permissions in Azure Portal → App registrations → API permissions, with admin consent. Without group sync, leave them off the app registration:')}
            </p>
            <div className="mt-1 flex flex-wrap gap-1.5">
                {REQUIRED_PERMISSIONS.map(perm => <span key={perm} className={`${CHIP} font-mono`}>{perm}</span>)}
            </div>
        </div>
    );
}

export function GroupSyncSection(props: GroupSyncSectionProps) {
    const { connected, notConnectedHint } = props;
    const heldBack = props.syncResult ? props.syncResult.heldBack : props.status.heldBack;
    return (
        <div className="flex flex-col gap-4">
            <LastRun {...props} />
            <RunOutcome syncResult={props.syncResult} syncError={props.syncError} />
            {connected && heldBack && <HeldBackNotice heldBack={heldBack} onConfirm={props.onConfirmRemovals} syncing={props.syncing} />}
            {!connected && (
                <Banner message={notConnectedHint} />
            )}
            {connected && <SyncSettings settings={props.settings} onSetting={props.onSetting} />}
            {connected && <RequiredPermissions />}
        </div>
    );
}
