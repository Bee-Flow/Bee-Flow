/**
 * Under an answer in which an agent started an automation: what the person can
 * do right here, so they never have to find the automation's own screen.
 *
 *   - Connect: the run needs the person's own app and it is not connected. One
 *     button opens the app's sign-in window; the chat stays where it is.
 *   - Confirm: the automation runs with the person's own account. The card says
 *     whose account mail and files go out from; "Go ahead" records that once
 *     (POST caller-notice/seen, through the agent), then asking again runs it.
 */
import { useState } from 'react';
import { KeyRound, Link2 } from 'lucide-react';
import { acknowledgeCallerNotice } from '@/api/queries/automation/callerNotice';
import { openGoogleConsentPopup, openMicrosoftConsentPopup } from '@/api/oauthPopupLaunchers';
import { useTranslation } from '@/hooks/useTranslation';
import { destinationText } from '@/components/automation/Builder/callerNotice';
import { automationCallPrompts, type ConfirmPrompt, type ConnectProvider } from './automationCallResults';

type T = ReturnType<typeof useTranslation>['t'];
type Phase = 'idle' | 'busy' | 'done' | 'failed' | 'blocked' | 'changed';

const APP_NAMES: Record<ConnectProvider, string> = {
    google: 'Google',
    microsoft: 'Microsoft 365 (Outlook)',
    nextcloud: 'Nextcloud',
    withings: 'Withings',
};

const CARD = 'not-prose my-2 rounded-xl border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-xs flex flex-col gap-2';
const BUTTON = 'self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] hover:opacity-90 disabled:opacity-50';

function Status({ phase, done, t }: { phase: Phase; done: string; t: T }) {
    if (phase === 'done') return <p role="status" className="text-[var(--success)]">{done}</p>;
    if (phase === 'blocked') return <p role="alert" className="text-[var(--error)]">{t('automation_agent_calls.popup_blocked', 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.')}</p>;
    if (phase === 'changed') return <p role="alert" className="text-[var(--error)]">{t('automation_agent_calls.confirm_changed', 'The automation changed in the meantime. Ask again to see what it does now.')}</p>;
    if (phase === 'failed') return <p role="alert" className="text-[var(--error)]">{t('automation_agent_calls.try_again', 'That did not work. Try again.')}</p>;
    return null;
}

async function openConsent(provider: ConnectProvider): Promise<boolean> {
    const result = provider === 'google' ? await openGoogleConsentPopup() : await openMicrosoftConsentPopup();
    return result.success === true;
}

function ConnectRow({ provider }: { provider: ConnectProvider }) {
    const { t } = useTranslation();
    const [phase, setPhase] = useState<Phase>('idle');
    const app = APP_NAMES[provider];
    const popup = provider === 'google' || provider === 'microsoft';
    const connect = async () => {
        setPhase('busy');
        try { setPhase(await openConsent(provider) ? 'done' : 'idle'); } catch (e) {
            setPhase((e as { code?: string })?.code === 'popup_blocked' ? 'blocked' : 'failed');
        }
    };
    return (
        <div className={CARD} data-testid="automation-connect-card">
            <div className="flex items-center gap-2 font-semibold"><Link2 className="w-3.5 h-3.5 text-amber-500" aria-hidden />{t('automation_agent_calls.connect_title', 'Connect {app} first', { app })}</div>
            <p className="text-[var(--text-secondary)]">{t('automation_agent_calls.connect_body', 'This uses your own {app} account. Connect it once, then ask again.', { app })}</p>
            {phase !== 'done' && (popup
                ? <button type="button" className={BUTTON} disabled={phase === 'busy'} onClick={() => void connect()}>{t('automation_agent_calls.connect_button', 'Connect {app}', { app })}</button>
                : <a className={BUTTON} href="/app/settings/connections" target="_blank" rel="noopener noreferrer">{t('automation_agent_calls.open_connections', 'Open Connections')}</a>)}
            <Status phase={phase} done={t('automation_agent_calls.connected', 'Connected. Ask again and it runs.')} t={t} />
        </div>
    );
}

function ConfirmRow({ prompt }: { prompt: ConfirmPrompt }) {
    const { t } = useTranslation();
    const [phase, setPhase] = useState<Phase>('idle');
    const places = prompt.destinations.map((d) => destinationText(d, t)).join('; ');
    const confirm = async () => {
        setPhase('busy');
        try {
            await acknowledgeCallerNotice(prompt.automationId, prompt.items, prompt.agentId);
            setPhase('done');
        } catch (e) {
            setPhase((e as { status?: number })?.status === 409 ? 'changed' : 'failed');
        }
    };
    return (
        <div className={CARD} data-testid="automation-confirm-card">
            <div className="flex items-center gap-2 font-semibold"><KeyRound className="w-3.5 h-3.5 text-amber-500" aria-hidden />{t('automation_agent_calls.confirm_title', 'This uses your own account')}</div>
            <p className="text-[var(--text-secondary)]">
                {prompt.apps.length
                    ? t('automation_agent_calls.confirm_body', 'Mail and files go out from your own account ({apps}), not from the owner\'s.', { apps: prompt.apps.join(', ') })
                    : t('automation_agent_calls.confirm_body_none', 'It runs with your own connections, not with the owner\'s.')}
                {places && ` ${t('automation_agent_calls.confirm_places', 'It also writes to places the owner can read: {places}.', { places })}`}
            </p>
            {phase !== 'done' && phase !== 'changed' && (
                <button type="button" className={BUTTON} disabled={phase === 'busy'} onClick={() => void confirm()}>{t('automation_agent_calls.confirm_button', 'Go ahead')}</button>
            )}
            <Status phase={phase} done={t('automation_agent_calls.confirmed', 'Done. Ask again and it runs.')} t={t} />
        </div>
    );
}

export default function AutomationCallCard({ toolResults }: { toolResults?: unknown }) {
    const prompts = automationCallPrompts(toolResults);
    if (prompts.length === 0) return null;
    return (
        <>
            {prompts.map((p) => (p.kind === 'connect'
                ? <ConnectRow key={`connect:${p.provider}`} provider={p.provider} />
                : <ConfirmRow key={`confirm:${p.automationId}`} prompt={p} />))}
        </>
    );
}
