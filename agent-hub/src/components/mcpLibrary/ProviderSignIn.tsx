import { CheckCircle2, ExternalLink, LogIn } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useCancelMcpSignIn, useMcpSignIn, useMcpSignInStatus } from '@/api/queries/mcpSignIn';
import { useTranslation } from '@/hooks/useTranslation';
import { REMOTE_CATALOG } from '@/shared/mcp/catalog.mts';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { ALERT_ERROR, HINT } from './ui';

interface Props {
    catalogId: string;
    memberServerId?: string;
    organizationUrl?: string;
    disabled?: boolean;
    name: string;
    onApproved: (flowId: string) => void;
}

function providerUrl(id: string, value?: string) {
    const entry = REMOTE_CATALOG.find(e => e.id === id && e.auth.signIn);
    if (!entry || !value) return null;
    try {
        const url = new URL(value);
        const issuer = new URL(entry.auth.signInIssuer || entry.url);
        return url.protocol === 'https:' && url.origin === issuer.origin && !url.username && !url.password ? url.href : null;
    } catch { return null; }
}

// Open on the click, before the network round trip. A blocked tab always
// has a normal link as a fallback. The provider never has an opener.
function openTab() {
    try {
        const tab = window.open('about:blank', '_blank');
        if (tab) tab.opener = null;
        return tab;
    } catch { return null; }
}

export function ProviderSignIn({ catalogId, name, onApproved, memberServerId, organizationUrl, disabled }: Props) {
    const { t, locale } = useTranslation();
    const start = useMcpSignIn(catalogId, memberServerId, organizationUrl);
    const cancel = useCancelMcpSignIn();
    const url = providerUrl(catalogId, start.data?.url);
    const flowId = url ? start.data?.flowId : undefined;
    const status = useMcpSignInStatus(flowId);
    const delivered = useRef<string | null>(null);
    const popup = useRef<Window | null>(null);
    const state = status.data?.state;
    const failed = start.isError || status.isError || (start.isSuccess && !url) || ['failed', 'expired'].includes(String(state));

    useEffect(() => () => { popup.current?.close(); }, []);
    useEffect(() => {
        if (state !== 'approved' || !flowId || delivered.current === flowId) return;
        delivered.current = flowId;
        popup.current?.close();
        onApproved(flowId);
    }, [state, flowId, onApproved]);

    const begin = () => {
        popup.current?.close();
        popup.current = openTab();
        start.mutate(locale || 'en', {
            onSuccess: result => {
                const destination = providerUrl(catalogId, result.url);
                const tab = popup.current;
                if (!destination) tab?.close();
                else if (tab && !tab.closed) tab.location.replace(destination);
            },
            onError: () => popup.current?.close(),
        });
    };
    const stop = () => {
        popup.current?.close();
        if (flowId) cancel.mutate(flowId);
        start.reset();
    };

    if (url && !failed) return (
        <div className="flex flex-col items-start gap-2">
            <p role="status" className={HINT}>{state === 'approved'
                ? t('mcp_setup.signin.saving', 'Checking your account…')
                : t('mcp_setup.signin.waiting', 'Finish signing in with {name} in the other tab, then return here.', { name })}</p>
            {state !== 'approved' && <div className="flex flex-wrap items-center gap-2">
                <a href={url} target="_blank" rel="noopener noreferrer" className={cx('inline-flex items-center gap-1 underline', TEXT_SM, FOCUS_RING)}>
                    {t('mcp_setup.signin.open', 'Open the sign-in page')}<ExternalLink size={12} aria-hidden="true" />
                </a>
                <Button variant="ghost" size="sm" onClick={stop}>{t('mcp_setup.signin.cancel', 'Cancel sign-in')}</Button>
            </div>}
        </div>
    );
    return (
        <div className="flex flex-col items-start gap-2">
            {failed && <p role="alert" className={cx('m-0', ALERT_ERROR)}>{state === 'expired'
                ? t('mcp_setup.signin.expired', 'This sign-in has expired or another sign-in was started. Please try again.')
                : t('mcp_setup.signin.failed', 'Sign-in did not finish. Check your account and permissions with the provider and try again.')}</p>}
            <Button icon={LogIn} variant="primary" busy={start.isPending} disabled={disabled} onClick={begin}>
                {t('mcp_setup.signin.button', 'Sign in with {name}', { name })}
            </Button>
            <p className={HINT}>{t('mcp_setup.signin.hint', 'A new tab opens. Check the permissions there. Only you can use this account.')}</p>
        </div>
    );
}

export function SignedIn({ flowId, onChange, disabled }: { flowId: string; onChange: () => void; disabled: boolean }) {
    const { t } = useTranslation();
    const cancel = useCancelMcpSignIn();
    return (
        <div className="flex flex-wrap items-center gap-2">
            <span role="status" className={cx('inline-flex items-center gap-1 font-medium text-[var(--success-ink)]', TEXT_SM)}>
                <CheckCircle2 size={14} aria-hidden="true" />{t('mcp_setup.signin.ready', 'Signed in with your own account')}
            </span>
            <Button variant="ghost" size="sm" disabled={disabled} onClick={() => { cancel.mutate(flowId); onChange(); }}>
                {t('mcp_setup.signin.change', 'Use another account')}
            </Button>
        </div>
    );
}
