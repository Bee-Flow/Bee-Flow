import { useState } from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import { openMicrosoftOAuthPopup, type MicrosoftOAuthError } from '../../api/microsoftOAuthPopup';
import {
    type Microsoft365Status,
    useDisconnectMicrosoft365,
    useInvalidateMicrosoft365,
    useMicrosoft365Status,
} from '../../api/queries/microsoft365';
import { API_BASE, authFetch } from '../../utils/helpers';
import { MICROSOFT_APP_IDS } from '@/utils/integrationFamilies';
// Circular on purpose, like SimpleApiKeyIntegration: the shared row
// primitives are only read at render time.
import { IntegrationRow, DisconnectButton } from './IntegrationPrimitives';

const MicrosoftLogo = () => (
    <svg viewBox="0 0 24 24" className="w-5 h-5" aria-hidden="true">
        <path fill="#F25022" d="M1 1h10.5v10.5H1z" />
        <path fill="#7FBA00" d="M12.5 1H23v10.5H12.5z" />
        <path fill="#00A4EF" d="M1 12.5h10.5V23H1z" />
        <path fill="#FFB900" d="M12.5 12.5H23V23H12.5z" />
    </svg>
);

type T = ReturnType<typeof useTranslation>['t'];

function describe(status: Microsoft365Status | null, t: T): string {
    if (!status) return '…';
    if (status.connected) {
        return status.email
            ? t('integ.microsoft_connected_as', { email: status.email })
            : t('integ.microsoft_connected', 'Connected — Outlook works in chat and automations');
    }
    if (status.needsReauth) {
        return t('integ.microsoft_needs_reauth', 'Your Microsoft connection expired — reconnect to keep tools and automations working');
    }
    return t('member_settings.enables_microsoft', 'Lets Bee read your Outlook calendar and mail, your OneDrive files and your Teams meetings.');
}

interface TileBodyProps {
    status: Microsoft365Status | null;
    connecting: boolean;
    disconnecting: boolean;
    onConnect: () => void;
    onDisconnect: () => void;
    t: T;
}

function TileBody({ status, connecting, disconnecting, onConnect, onDisconnect, t }: TileBodyProps) {
    if (!status) return <p className="text-[12px] text-[var(--text-muted)]">…</p>;
    if (!status.configured) {
        return (
            <p className="text-[12px] text-[var(--text-muted)]">
                {t('integ.microsoft_not_configured', 'Microsoft 365 is not configured. Ask your platform administrator to set the Microsoft client ID and secret in Admin → Sign-in & SSO.')}
            </p>
        );
    }
    if (status.connected && status.viaSso) {
        return (
            <p className="text-[11px] text-[var(--text-muted)]">
                {t('integ.microsoft_via_sso_note', 'Connected through your Microsoft sign-in. Sign out to end it.')}
            </p>
        );
    }
    if (status.connected) {
        return (
            <div className="space-y-2">
                <p className="text-[11px] text-[var(--text-muted)]">
                    {t('integ.microsoft_disconnect_note', 'Disconnecting pauses automations that use Outlook until you reconnect. You stay signed in.')}
                </p>
                <DisconnectButton onDisconnect={onDisconnect} disconnecting={disconnecting} />
            </div>
        );
    }
    const needsReauth = !!status.needsReauth;
    let label = t('integ.microsoft_connect', 'Connect Microsoft 365');
    if (connecting) label = t('integ.microsoft_opening', 'Opening Microsoft…');
    else if (needsReauth) label = t('integ.microsoft_reconnect', 'Reconnect');
    return (
        <button
            type="button"
            onClick={onConnect}
            disabled={connecting}
            className={`px-4 py-2 rounded-lg text-[13px] font-medium text-white disabled:opacity-50 ${needsReauth ? 'bg-[#d97706]' : 'bg-[#0078d4]'}`}
        >
            {label}
        </button>
    );
}

/**
 * Settings → Connections → Microsoft 365: connect Outlook through
 * /api/integrations/microsoft (the vault connector), for users who did not log
 * in with Microsoft. That is how a Google-SSO or password user gets Outlook
 * into chat and scheduled agent runs: the server lifts the Outlook tools off the
 * vault credential next to whatever session they have. Microsoft-SSO users see
 * it connected already. Mirrors the Google Workspace tile.
 */
export default function Microsoft365Integration({ onSaved, last = false, lists = false }: { onSaved: () => void; last?: boolean; lists?: boolean }) {
    const { t } = useTranslation();
    const statusQuery = useMicrosoft365Status();
    const invalidate = useInvalidateMicrosoft365();
    const disconnect = useDisconnectMicrosoft365();
    const [connecting, setConnecting] = useState(false);
    const [error, setError] = useState('');
    // A status that could not be read renders as "not configured", the same
    // answer the Google tile gives.
    const status: Microsoft365Status | null = statusQuery.isPending
        ? null
        : (statusQuery.data || { configured: false, connected: false });
    const genericError = () => t('integ.microsoft_error', 'Could not start the Microsoft connection. Try again.');

    const handleConnect = async (sharePoint?: 'read' | 'write') => {
        setConnecting(true);
        setError('');
        try {
            await openMicrosoftOAuthPopup({
                authFetch,
                apiBase: API_BASE,
                sharePoint,
                onOpened: () => setConnecting(false),
                onDone: ({ success, closed }) => {
                    if (closed) return;
                    void invalidate();
                    if (success) onSaved();
                    else if (sharePoint) setError(t('automation_actions.sites.failed', 'Microsoft did not grant the requested connection. Check the permissions with your administrator.'));
                },
            });
        } catch (e) {
            const err = e as MicrosoftOAuthError;
            setError(err?.code === 'popup_blocked'
                ? t('integ.microsoft_popup_blocked', 'The Microsoft sign-in popup was blocked — allow popups for this site and try again.')
                : (err?.message || genericError()));
            setConnecting(false);
        }
    };

    const handleDisconnect = () => {
        setError('');
        disconnect.mutate(undefined, {
            onSuccess: () => onSaved(),
            onError: (e) => setError(e.message || genericError()),
        });
    };

    return (
        <IntegrationRow
            last={last}
            connected={!!status?.connected}
            badge={null}
            name="Microsoft 365"
            description={describe(status, t)}
            icon={<MicrosoftLogo />}
        >
            <TileBody
                status={status}
                connecting={connecting}
                disconnecting={disconnect.isPending}
                onConnect={() => handleConnect()}
                onDisconnect={handleDisconnect}
                t={t}
            />
            {lists && status?.configured && <ListConsent grant={status.sharePoint} busy={connecting || disconnect.isPending} connect={handleConnect} />}
            {error && <p className="text-[11px] mt-2 text-[#dc2626]">{error}</p>}
        </IntegrationRow>
    );
}

function ListConsent({ grant, busy, connect }: {
    grant: Microsoft365Status['sharePoint'];
    busy: boolean;
    connect: (choice: 'read' | 'write') => void;
}) {
    const { t } = useTranslation();
    const button = 'rounded-lg border border-[var(--border-default)] px-3 py-1.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50';
    return <div className="mt-3 space-y-2 border-t border-[var(--border-default)] pt-3 text-xs">
        <p className="font-medium text-[var(--text-primary)]">{t('automation_actions.sites.title', 'SharePoint lists')}</p>
        <p className="text-[var(--text-secondary)]">{t('automation_actions.sites.desc', 'Optional for automations. Microsoft asks for access to all sites you can reach with this work or school account. Your administrator may need to approve.')}</p>
        {grant && <p>{grant === 'read' ? t('automation_actions.sites.read_only', 'Reading lists is allowed.') : t('automation_actions.sites.writable', 'Reading and changing lists is allowed.')}</p>}
        {grant !== 'write' && <div className="flex flex-wrap gap-2">
            {!grant && <button className={button} type="button" disabled={busy} onClick={() => connect('read')}>{t('automation_actions.sites.read', 'Allow reading lists')}</button>}
            <button className={button} type="button" disabled={busy} onClick={() => connect('write')}>{t('automation_actions.sites.write', 'Allow reading and changing lists')}</button>
        </div>}
    </div>;
}

/**
 * The Microsoft 365 group on the Connections page: shown whenever at least
 * one Microsoft app is in the organisation's effective entitlement set, the
 * same rule the Google Workspace group follows.
 */
export function Microsoft365Group({ isEnabled, onSaved }: { isEnabled: (id: string) => boolean; onSaved: () => void }) {
    if (!MICROSOFT_APP_IDS.some(isEnabled)) return null;
    return <Microsoft365Integration onSaved={onSaved} lists={isEnabled('sharepoint')} last />;
}
