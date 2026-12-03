// One provider on the administrator's screen: on or off, whether people may connect their own folders (and with
// what access), the shared locations, and "Disconnect everything". A provider the organisation has not connected at
// all says how to connect it instead.

import { useState } from 'react';
import Toggle from '@/components/shared/Toggle';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { policyInputOf, useDisconnectAllDrives, useSaveDrivePolicy, type AdminProvider, type DriveProvider, type ProviderPolicyInput } from '@/api/queries/driveFolders';
import { ProviderGlyph, providerName } from '../driveLook';
import { HINT_TEXT, QUIET_ACTION, SECONDARY_ACTION } from '../driveUi';
import AccessChoice from './AccessChoice';
import { KillSwitchDialog } from './AdminDialogs';
import SharedLocations from './SharedLocations';

const CARD = 'rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)]';

function NotConnected({ provider }: { provider: DriveProvider }) {
    const { t } = useTranslation();
    const nc = provider === 'nextcloud';
    return (
        <div className="px-4 pb-4">
            <p className="m-0 text-[13px] leading-snug text-[var(--text-secondary)]">{t(nc ? 'documents_drives.admin.nc_missing' : 'documents_drives.admin.ms_missing')}</p>
            <a className={`${QUIET_ACTION} mt-1`} href={nc ? '/app/admin/organisation/nextcloud-sync' : '/app/admin/organisation/integrations'}>
                {t(nc ? 'documents_drives.admin.nc_missing_link' : 'documents_drives.admin.ms_missing_link')}
            </a>
        </div>
    );
}

interface Props {
    provider: DriveProvider;
    view: AdminProvider;
    /** The organisation has the provider at all (a Microsoft sign-in, a Nextcloud connector). */
    connected: boolean;
    homeOrg: boolean;
}

function useProviderSave(provider: DriveProvider, view: AdminProvider) {
    const save = useSaveDrivePolicy();
    const apply = async (patch: Partial<ProviderPolicyInput>): Promise<boolean> => {
        try {
            await save.mutateAsync({ ...policyInputOf(provider, view), ...patch });
            return true;
        } catch (err) {
            toast.error(err instanceof Error ? err.message : undefined);
            return false;
        }
    };
    return { apply, busy: save.isPending, saved: save.isSuccess };
}

export default function ProviderPolicyCard({ provider, view, connected, homeOrg }: Props) {
    const { t } = useTranslation();
    const name = providerName(t, provider);
    const { apply, busy, saved } = useProviderSave(provider, view);
    const kill = useDisconnectAllDrives();
    const [killing, setKilling] = useState(false);
    const confirmKill = async () => {
        try {
            const result = await kill.mutateAsync(provider);
            toast.success(t('documents_drives.admin.kill_done', { count: result.removedConnections ?? 0 }));
            setKilling(false);
        } catch (err) { toast.error(err instanceof Error ? err.message : undefined); }
    };
    return (
        <section className={CARD} aria-label={name} data-provider={provider}>
            <div className="flex items-start gap-3 p-4">
                <span className="mt-0.5"><ProviderGlyph provider={provider} size={20} /></span>
                <div className="min-w-0 flex-1">
                    <Toggle flat checked={view.enabled} disabled={!connected || busy} onChange={(on) => void apply({ enabled: on })}
                        label={t('documents_drives.admin.provider_switch', { provider: name })}
                        description={t(view.enabled ? 'documents_drives.admin.provider_on_desc' : 'documents_drives.admin.provider_off_desc', { provider: name })} />
                </div>
            </div>
            {!connected && <NotConnected provider={provider} />}
            {connected && view.enabled && (
                <div className="flex flex-col gap-5 border-t border-[var(--border-subtle)] p-4">
                    <div className="flex flex-col gap-2">
                        <Toggle flat checked={view.allowOwnFolders} disabled={busy} onChange={(on) => void apply({ allowOwnFolders: on })}
                            label={t('documents_drives.admin.own_label')} description={t(provider === 'onedrive' ? 'documents_drives.admin.own_desc_onedrive' : 'documents_drives.admin.own_desc_nextcloud')} />
                        {view.allowOwnFolders && <AccessChoice name={`own-access-${provider}`} legend={t('documents_drives.admin.own_access')} value={view.ownAccess} disabled={busy} onChange={(a) => void apply({ ownAccess: a })} />}
                    </div>
                    <SharedLocations provider={provider} locations={view.locations} homeOrg={homeOrg} busy={busy} onSave={(locations) => apply({ locations })} />
                </div>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--border-subtle)] px-4 py-3">
                <button type="button" className={SECONDARY_ACTION} onClick={() => setKilling(true)}>{t('documents_drives.admin.kill_button')}</button>
                <p className={`${HINT_TEXT} mt-0 min-w-0 flex-1 basis-48`}>{t('documents_drives.admin.kill_hint', { provider: name })}</p>
                <span role="status" className="text-[12px] text-[var(--text-tertiary)]">{saved && !busy ? t('documents_drives.admin.saved') : ''}</span>
            </div>
            {killing && <KillSwitchDialog provider={provider} onConfirm={confirmKill} onCancel={() => setKilling(false)} />}
        </section>
    );
}
