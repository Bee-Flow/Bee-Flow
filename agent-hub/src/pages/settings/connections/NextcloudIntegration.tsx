import React, { useState } from 'react';
import { postForBody } from '@/api/postForBody';
import { apiUrl } from '@/api/typedRequest';
import NcScopeSection from '@/components/integrations/nextcloud/NcScopeSection';
import { useTranslation } from '@/hooks/useTranslation';
import useUserSettingSave from '@/hooks/useUserSettingSave';
import { ApiKeyField, DisconnectButton, IntegrationRow } from '../IntegrationPrimitives';
import type { NextcloudIntegrationProps } from '../IntegrationsSection.types';

const NC_ICON = <svg viewBox="0 0 32 32" fill="none" className="w-[20px] h-[20px]"><circle cx="16" cy="16" r="16" fill="#0082C9" /><path d="M11.5 11.2c-2 0-3.7 1.4-4.2 3.3a3.5 3.5 0 1 0 0 3 4.4 4.4 0 0 0 7 1.7l1.5-1.4 1.6 1.4a4.4 4.4 0 0 0 7-1.7 3.5 3.5 0 1 0 0-3 4.4 4.4 0 0 0-7-1.7l-1.6 1.4-1.5-1.4a4.4 4.4 0 0 0-2.8-1.6zm0 2.2a2.4 2.4 0 1 1 0 4.8 2.4 2.4 0 0 1 0-4.8zm9 0a2.4 2.4 0 1 1 0 4.8 2.4 2.4 0 0 1 0-4.8z" fill="white" /></svg>;

/**
 * Signed in through the Nextcloud ExApp connector: every Nextcloud call is
 * proxied back through the connector with AppAPI shared-secret +
 * impersonation, so there is no app password to enter and nothing to
 * disconnect (the binding is the organisation's). Opening the tile shows the
 * per-user access scope.
 */
function ConnectorTile({ last }: { last?: boolean }) {
    const { t } = useTranslation();
    return (
        <IntegrationRow
            last={last}
            connected
            managed
            name="Nextcloud"
            description={t('integ.nextcloud_connector', 'Connected via Bee Flow Nextcloud connector — files, calendar, mail and more work in chat without extra setup.')}
            icon={NC_ICON}
        >
            <NcScopeSection />
        </IntegrationRow>
    );
}

interface NextcloudFieldsProps {
    url: string;
    onUrl: (v: string) => void;
    username: string;
    onUsername: (v: string) => void;
    password: string;
    onPassword: (v: string) => void;
    hasPassword: boolean;
    onSave: () => void;
    saving: boolean;
}

/** The address, username and app password (write-only: a saved one shows as dots). */
function NextcloudFields({ url, onUrl, username, onUsername, password, onPassword, hasPassword, onSave, saving }: NextcloudFieldsProps) {
    const { t } = useTranslation();
    return (
        <>
            <input
                type="url"
                value={url}
                onChange={e => onUrl(e.target.value)}
                placeholder={t('integ.nextcloud_url_placeholder', 'Nextcloud URL (e.g. https://cloud.example.com)')}
                aria-label={t('integ.nextcloud_url_placeholder', 'Nextcloud URL (e.g. https://cloud.example.com)')}
                autoComplete="off"
                className="w-full px-3 py-2 rounded-lg border outline-none text-[13px] focus:border-[var(--accent-primary)] transition-colors [background:var(--bg-primary)] [border-color:var(--border-default)]! [color:var(--text-primary)]!"
            />
            <input
                type="text"
                value={username}
                onChange={e => onUsername(e.target.value)}
                placeholder={hasPassword ? '••••••••' : t('integ.nextcloud_username_placeholder', 'Nextcloud username')}
                aria-label={t('integ.nextcloud_username_placeholder', 'Nextcloud username')}
                autoComplete="off"
                className="w-full px-3 py-2 rounded-lg border outline-none text-[13px] focus:border-[var(--accent-primary)] transition-colors [background:var(--bg-primary)] [border-color:var(--border-default)]! [color:var(--text-primary)]!"
            />
            <ApiKeyField
                placeholder={hasPassword ? '••••••••••••••••' : t('integ.nextcloud_password_placeholder', 'App password')}
                value={password}
                onChange={e => onPassword(e.target.value)}
                onSave={onSave}
                saving={saving}
                hint={t('integ.nextcloud_hint', 'Generate at Nextcloud → Settings → Security → Devices & sessions.')}
            />
        </>
    );
}

// ── Nextcloud ─────────────────────────────────────────────────────────────────
// Stores a username + app password used by Nextcloud-aware components for
// WebDAV / OCS Basic auth. Manually-generated app passwords (Nextcloud
// Settings → Security → Devices & sessions) are recommended over OAuth-minted
// ones, which inherit the access-token TTL (~10 min).
export default function NextcloudIntegration({ hasNextcloudAppPassword, isNextcloudUser, isConnectorUser, nextcloudUrl: savedNextcloudUrl, onSaved, last }: NextcloudIntegrationProps) {
    const { t } = useTranslation();
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [url, setUrl] = useState(savedNextcloudUrl || '');
    const [autoCreating, setAutoCreating] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);
    // Nextcloud uses dedicated /auth/* endpoints, so save/disconnect pass a
    // custom endpoint (+ DELETE method) to the shared hook. `notice` stays local
    // for the auto-create (OAuth) flow, which surfaces info/warnings too.
    const { saving, disconnecting, error, setError, save, disconnect } = useUserSettingSave(onSaved);

    // Keep the URL field in sync once the saved value arrives (status loads after mount)
    // and after a save re-fetches it. Username/password stay blank — they're write-only.
    React.useEffect(() => { setUrl(savedNextcloudUrl || ''); }, [savedNextcloudUrl]);

    // Signed in through the Nextcloud ExApp connector: nothing to enter or disconnect here.
    if (isConnectorUser) return <ConnectorTile last={last} />;

    const handleSave = () => {
        if (!username.trim() || !password.trim()) return;
        setNotice(null);
        save(
            { username: username.trim(), password: password.trim(), url: url.trim() },
            {
                endpoint: apiUrl('POST /auth/save-app-password'),
                onSuccess: () => { setUsername(''); setPassword(''); },
            },
        );
    };

    const autoCreate = async () => {
        setAutoCreating(true); setNotice(null); setError(null);
        try {
            const { ok, body: data } = await postForBody(apiUrl('POST /auth/create-app-password'), { method: 'POST' });
            if (ok) {
                onSaved();
                if (data.warning) setNotice(data.warning);
            } else {
                setNotice(data.error || t('integ.nextcloud_autocreate_failed', 'Failed to create app password'));
            }
        } catch (e) { console.error(e); setNotice((e as Error).message); }
        setAutoCreating(false);
    };

    const handleDisconnect = () => disconnect(null, { endpoint: apiUrl('DELETE /auth/app-password'), method: 'DELETE' });

    return (
        <IntegrationRow
            last={last}
            connected={hasNextcloudAppPassword}
            name="Nextcloud"
            description={hasNextcloudAppPassword
                ? t('integ.nextcloud_connected', 'App password saved — files & WebDAV available to agents')
                : t('member_settings.enables_nextcloud', 'Lets Bee read the files you choose from Nextcloud.')}
            icon={NC_ICON}
        >
            <div className="space-y-2">
                <NextcloudFields
                    url={url} onUrl={setUrl} username={username} onUsername={setUsername}
                    password={password} onPassword={setPassword} hasPassword={!!hasNextcloudAppPassword}
                    onSave={handleSave} saving={saving}
                />
                {isNextcloudUser && (
                    <button
                        onClick={autoCreate}
                        disabled={autoCreating}
                        className="px-4 py-2 rounded-lg text-[13px] font-medium transition-opacity disabled:opacity-50 [background:var(--bg-primary)] [color:var(--text-primary)]! [border:1px_solid_var(--border-default)]"
                    >
                        {autoCreating ? '…' : t('integ.nextcloud_autocreate', 'Auto-create from OAuth session (short-lived)')}
                    </button>
                )}
                {error && <p className="text-[11px] [color:#dc2626]!">{error}</p>}
                {notice && (
                    <p className="text-[11px] text-[var(--text-muted)]">{notice}</p>
                )}
                {hasNextcloudAppPassword && <DisconnectButton onDisconnect={handleDisconnect} disconnecting={disconnecting} />}
                {hasNextcloudAppPassword && (
                    <div className="pt-3 [border-top:1px_solid_var(--border-subtle)]">
                        <NcScopeSection />
                    </div>
                )}
            </div>
        </IntegrationRow>
    );
}
