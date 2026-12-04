import { ShieldCheck, Key, AlertCircle, X } from 'lucide-react';
import { useState, useCallback } from 'react';
import { useLicenseContext } from './LicenseContext';
import { ServerLicenseFacts, ServerLicenseToken, ServerLicenseWarning } from './ServerLicenseParts';
import { useTranslation } from '../../hooks/useTranslation';
import { useLicenseStatus } from '../../api/queries/serverLicense';
import useConfirm from '../shared/useConfirm';
import { messageOf } from '../../utils/caughtError';
import { errorBody, RefusedError } from '../../api/mutate';
import { SettingRow, SettingsList } from '../shared/SettingsList';
import { ALERT_ERROR, ALERT_INFO, CHIP } from '../shared/adminUi';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { apiRequest } from '@/api/typedRequest';
import { licenceTierLabel, serverLicenseView, type LicenseStatus } from './serverLicenseStatus';

interface LicenseActionResponse {
    code?: string;
    error?: string;
    message?: string;
}

/**
 * ServerLicensePanel — super-admin entry point for activating ONE licence
 * key that governs the entire install. Per-org licences are overridden
 * while a server-wide licence is active.
 *
 * Available to super-admins on any deployment mode; the surrounding /admin
 * tab gates on superAdminOnly and the backend re-asserts the super-admin
 * check on activate/deactivate. It is the one place the key is changed: the
 * Access > Ceiling page shows the tier read-only and links here. The admin
 * dashboard's page frame draws the header (Server licence), so the panel
 * has no title or width of its own.
 */

export default function ServerLicensePanel() {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const { reload: reloadLicenseContext } = useLicenseContext();
    const statusQuery = useLicenseStatus<LicenseStatus>();
    const status = statusQuery.data ?? null;
    const loading = statusQuery.isFetching;
    const [tokenInput, setTokenInput] = useState('');
    const [showInput, setShowInput] = useState(false);
    const [busy, setBusy] = useState<'activate' | 'deactivate' | null>(null); // 'activate' | 'deactivate'
    const [mutationError, setActionError] = useState<string | null>(null);
    const actionError = mutationError ?? (statusQuery.isError ? messageOf(statusQuery.error, t('admin_platform.licence_load_failed', 'Failed to load the licence status')) : null);

    // Pull the server-wide licence status. The server-side getLicenseStatus
    // returns the server-scope row with serverOverride:true when present,
    // regardless of the caller's org — so a plain GET /status suffices.
    const { refetch } = statusQuery;
    const reload = useCallback(async () => {
        setActionError(null);
        await refetch();
    }, [refetch]);

    // The panel shows and manages the server-wide licence on cloud too, where it
    // does not override per-organisation billing; `governing` says whether it
    // covers the install, surfaced as a note.
    const view = serverLicenseView(status);
    const serverLicense = view.licence;
    const isServerScope = !!serverLicense;
    const isGoverning = view.governing;
    const tierLabel = licenceTierLabel(t, view.tier);

    const handleActivate = async () => {
        const token = tokenInput.trim();
        if (!token) return;
        // Hard confirm — this is destructive (overrides every per-org licence).
        const ok = await confirm({
            title: t('admin.server_license.confirm_activate',
                'Activating a server-wide licence overrides EVERY existing organisation licence on this install. Every org runs at the server-wide tier while this licence is active. Continue?'),
            confirmLabel: t('admin.server_license.activate', 'Apply server-wide licence'),
            destructive: true,
        });
        if (!ok) return;
        setBusy('activate');
        setActionError(null);
        try {
            try {
                await apiRequest('POST /api/license/activate', { body: { token, scope: 'server' } });
            } catch (err) {
                if (!(err instanceof RefusedError)) throw err;
                const data = (errorBody(err) ?? {}) as LicenseActionResponse;
                const code = data.code || data.error;
                const msg = data.message || data.error || `HTTP ${err.status}`;
                throw new Error(`${msg}${code ? ` (${code})` : ''}`);
            }
            setTokenInput('');
            setShowInput(false);
            await reload();
            // Bubble out so the rest of the UI re-derives features.
            reloadLicenseContext && reloadLicenseContext();
        } catch (e) {
            setActionError(messageOf(e, t('admin_platform.licence_activate_failed', 'Activation failed')));
        } finally {
            setBusy(null);
        }
    };

    const handleDeactivate = async () => {
        const ok = await confirm({
            title: t('admin.server_license.confirm_deactivate',
                'Remove the server-wide licence? Every organisation will revert to its own per-organisation licence (or Community fallback) on the next request.'),
            confirmLabel: t('admin.server_license.deactivate', 'Deactivate'),
            destructive: true,
        });
        if (!ok) return;
        setBusy('deactivate');
        setActionError(null);
        try {
            try {
                await apiRequest('DELETE /api/license/deactivate', { query: { scope: 'server' } });
            } catch (err) {
                if (!(err instanceof RefusedError)) throw err;
                if (err.status !== 404) {
                    const data = (errorBody(err) ?? {}) as LicenseActionResponse;
                    throw new Error(data.error || `HTTP ${err.status}`);
                }
            }
            await reload();
            reloadLicenseContext && reloadLicenseContext();
        } catch (e) {
            setActionError(messageOf(e, t('admin_platform.licence_deactivate_failed', 'Deactivation failed')));
        } finally {
            setBusy(null);
        }
    };

    if (loading) {
        return (
            <div className="flex flex-col gap-4" aria-busy="true">
                <SettingsList className="animate-pulse">
                    <div className="px-4 py-3"><div className="h-4 w-48 rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)]" /></div>
                    <div className="px-4 py-3"><div className="h-4 w-64 rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)]" /></div>
                </SettingsList>
            </div>
        );
    }

    const actions = isServerScope ? (
        <div className="flex flex-wrap items-center gap-2 @[40rem]/srow:justify-end">
            <Button variant="secondary" size="sm" icon={Key} onClick={() => setShowInput((v: boolean) => !v)} disabled={!!busy}>
                {t('admin.server_license.replace', 'Replace licence')}
            </Button>
            <Button variant="secondary" size="sm" onClick={handleDeactivate} disabled={!!busy} busy={busy === 'deactivate'}>
                {busy === 'deactivate'
                    ? t('admin.server_license.deactivating', 'Deactivating…')
                    : t('admin.server_license.deactivate', 'Deactivate')}
            </Button>
        </div>
    ) : (
        <div className="flex @[40rem]/srow:justify-end">
            <Button variant={showInput ? 'secondary' : 'primary'} size="sm" icon={Key} onClick={() => setShowInput(true)} disabled={!!busy}>
                {t('admin.server_license.activate', 'Apply server-wide licence')}
            </Button>
        </div>
    );

    return (
        <div className="flex flex-col gap-6" data-testid="server-licence-panel">

            <SettingsList>
                <SettingRow
                    icon={<ShieldCheck className="h-4 w-4" />}
                    label={isServerScope
                        ? t('admin.server_license.active_badge', 'Server-wide licence active')
                        : t('admin.server_license.inactive_badge', 'No server-wide licence applied')}
                    hint={<span className={CHIP} data-testid="server-licence-tier">{tierLabel}</span>}
                >
                    {actions}
                </SettingRow>
                {isServerScope && serverLicense ? <ServerLicenseFacts licence={serverLicense} /> : null}
                {showInput ? (
                    <ServerLicenseToken
                        value={tokenInput}
                        onChange={setTokenInput}
                        busy={busy}
                        onCancel={() => { setShowInput(false); setTokenInput(''); setActionError(null); }}
                        onActivate={handleActivate}
                    />
                ) : null}
            </SettingsList>

            {/* On cloud a server licence exists but does NOT govern per-org
                billing — make that explicit so an operator isn't surprised
                that orgs still need their own subscription. */}
            {isServerScope && !isGoverning && (
                <div className={ALERT_INFO}>
                    {t('admin.server_license.not_governing', 'This licence is recorded but does not cover organisations on this deployment — each organisation still needs its own subscription.')}
                </div>
            )}

            {actionError && (
                <div className={ALERT_ERROR} role="alert">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div className="flex-1">{actionError}</div>
                    <IconButton icon={X} size="sm" onClick={() => setActionError(null)} label={t('common.close', 'Close')} className="-my-1" />
                </div>
            )}

            <ServerLicenseWarning />
            {confirmDialog}
        </div>
    );
}
