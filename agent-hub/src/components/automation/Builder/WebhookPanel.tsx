import { useContext, useState } from 'react';
import { Webhook, Copy, Check, Eye, EyeOff, Plus, RefreshCw } from 'lucide-react';
import useWebhooks, { webhookUrl, maskSecret, isHeaderToken } from './webhooks/useWebhooks';
import type { WebhookAuthMode, Webhook as WebhookRowData, AutomationLike } from './webhooks/useWebhooks';
import WebhookDeliveries from './webhooks/WebhookDeliveries';
import WebhookAuthModeChoice from './webhooks/WebhookAuthModeChoice';
import WebhookSample from './webhooks/WebhookSample';
import { WebhookActions } from './webhooks/webhookContext';
import useTranslation from '@/hooks/useTranslation';

type PanelProps = { automation?: AutomationLike | null; triggerStepId?: string | null };
type RowProps = { row: WebhookRowData; ctl: ReturnType<typeof useWebhooks> };

export default function WebhookPanel({ automation, triggerStepId = null }: PanelProps) {
    const actions = useContext(WebhookActions);
    if (!automation?.id || actions?.canEdit === false) return null;
    return <AddressManager key={JSON.stringify([automation.id, triggerStepId])} automation={automation} triggerStepId={triggerStepId} />;
}

function addressName({ definition }: AutomationLike, row: WebhookRowData) {
    const starts = [definition?.trigger, ...(definition?.triggers ?? [])];
    const target = row.triggerStepId ? starts.find(item => item?.id === row.triggerStepId) : definition?.trigger;
    return target?.label || row.triggerStepId || undefined;
}

function AddressManager({ automation, triggerStepId }: { automation: AutomationLike; triggerStepId: string | null }) {
    const { t } = useTranslation();
    const ctl = useWebhooks(automation, triggerStepId);
    const hasRows = ctl.webhooks.length > 0;
    const allowCreate = !ctl.loadFailed && (hasRows || !ctl.loading);

    return (
        <div className="flex min-w-0 flex-col gap-2.5 text-xs text-[var(--text-secondary)]">
            <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-primary)]">
                    {triggerStepId ? t('automation_webhook_log.endpoint', 'Webhook URL') : t('automations.settings.webhooks', 'Webhooks')}
                </span>
                <button type="button" disabled={ctl.loading || (ctl.disabled && !ctl.loadFailed)}
                    onClick={ctl.reload} className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 font-medium hover:bg-[var(--bg-tertiary)] disabled:opacity-60">
                    <RefreshCw size={13} aria-hidden className={ctl.loading ? 'motion-safe:animate-spin' : ''} />
                    {t('automation_webhook_log.refresh', 'Refresh')}
                </button>
            </div>
            {ctl.errorMsg && <p role="alert" className="text-[var(--error)]">{ctl.errorMsg}</p>}
            {ctl.loadFailed && !ctl.errorMsg && <p role="alert">{t('automation_webhook_log.load_failed', 'Could not refresh webhooks. Check the list again before making changes.')}</p>}
            {!hasRows && ctl.loading && <p role="status">{t('common.loading', 'Loading…')}</p>}
            {hasRows && (
                <ul className="flex min-w-0 flex-col gap-3">
                    {ctl.webhooks.map(row => {
                        const name = row.name || (triggerStepId ? undefined : addressName(automation, row));
                        return <WebhookRow key={row.id} row={{ ...row, name }} ctl={ctl} />;
                    })}
                </ul>
            )}
            {allowCreate && <NewAddress ctl={ctl} scoped={!!triggerStepId} />}
            <span role="status" className="sr-only">{ctl.copied ? t('automations.settings.webhook_copied', 'Copied') : ''}</span>
        </div>
    );
}

function NewAddress({ ctl, scoped }: { ctl: RowProps['ctl']; scoped: boolean }) {
    const { t } = useTranslation();
    const [mode, setMode] = useState<WebhookAuthMode>('hmac');
    return (
        <div className="flex flex-col gap-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-secondary)] p-3">
            <p>{scoped
                ? t('automation_webhook_log.connect', 'Send a JSON request to start this branch after publication. Copy the secret when you create the URL.')
                : t('automation_webhook_log.primary', 'New URLs here use the main trigger. To target a different branch, create its URL on that webhook trigger.')}</p>
            <WebhookAuthModeChoice value={mode} onChange={setMode} disabled={ctl.disabled} />
            <button type="button" onClick={() => ctl.create(mode)} disabled={ctl.disabled}
                className="inline-flex min-h-9 items-center justify-center gap-1.5 self-start rounded-lg bg-[var(--accent-primary)] px-3 font-semibold text-[var(--accent-primary-fg)] hover:opacity-90 disabled:opacity-60">
                <Plus size={14} aria-hidden />{ctl.creating ? t('automations.settings.webhook_creating', 'Creating…') : t('automations.settings.webhook_create', 'Create webhook')}
            </button>
        </div>
    );
}

function AddressState({ state }: Pick<WebhookRowData, 'state'>) {
    const { t } = useTranslation();
    if (!state) return null;
    if (state === 'active') return <span className="inline-flex items-center gap-1.5">
        <span className="size-1.5 rounded-full bg-[var(--success)]" />{t('automation_webhook_log.active', 'Listening')}
    </span>;
    return <p className="rounded-lg bg-[var(--bg-secondary)] p-2">
        {state === 'paused' ? t('automation_webhook_log.paused', 'Activate the automation to receive requests.')
            : t('automation_webhook_log.unpublished', 'Publish this trigger and activate the automation to receive requests.')}
    </p>;
}

const ROW_ACTION = 'min-h-8 px-2 py-1 rounded-md text-[12px] font-medium hover:bg-[var(--bg-tertiary)] disabled:opacity-40 disabled:cursor-not-allowed';

/**
 * One webhook as a card: status line, the URL with Copy, then Copy as cURL ·
 * Renew secret · Revoke, and the secret while it is still in memory (right
 * after Create or Renew). Exported so the trigger-node panel renders
 * identical rows.
 */
export function WebhookRow({ row, ctl }: RowProps) {
    const { t } = useTranslation();
    const url = webhookUrl(row);
    const secret = ctl.revealedSecrets[row.id];
    const hasSecret = !!secret;
    const revealed = ctl.visibleSecretIds[row.id];
    const headerToken = isHeaderToken(row);

    return (
        <li className="min-w-0 rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-card)] p-3 flex flex-col gap-2 text-[12px]">
            <div className="flex items-center gap-2 flex-wrap">
                <Webhook size={14} className="text-[var(--type-trigger)]" />
                <span className="min-w-0 break-words font-semibold text-[var(--text-primary)]">{row.name || t('automations.settings.webhook', 'Webhook')}</span>
                {headerToken && (
                    <span data-testid="webhook-header-token-badge" title={t('automation_webhook_log.auth.badge_title', 'Callers send a token in the Authorization header instead of signing')} className="px-1.5 rounded-full text-[11px] bg-[color-mix(in_srgb,var(--warning)_14%,transparent)] text-[var(--text-primary)]">
                        {t('automation_webhook_log.auth.badge', 'Header token')}
                    </span>
                )}
                {hasSecret && (
                    <span className="px-1.5 rounded-full text-[11px] bg-[color-mix(in_srgb,var(--success)_14%,transparent)] text-[var(--text-primary)]">
                        {t('automations.settings.webhook_new', 'new · copy now')}
                    </span>
                )}
                <span className="ml-auto text-[var(--text-secondary)]">
                    {row.lastSeenAt
                        ? t('automations.settings.webhook_last_used', 'last used {when}', { when: new Date(row.lastSeenAt).toLocaleString() })
                        : t('automations.settings.webhook_never_used', 'never used')}
                </span>
            </div>
            <AddressState state={row.state} />
            <div className="flex items-center gap-2">
                <code dir="ltr" className="flex-1 min-w-0 break-all select-all px-2 py-2 rounded-md border border-[var(--border-default)] bg-[var(--bg-secondary)] font-mono text-xs text-[var(--text-primary)]" title={url}>
                    {url}
                </code>
                <button
                    type="button"
                    onClick={() => ctl.copyUrl(row)}
                    aria-label={t('automations.settings.webhook_copy_url', 'Copy webhook URL')}
                    className="inline-flex min-h-8 items-center gap-1 px-2 py-1 rounded-md border border-[var(--border-default)] hover:bg-[var(--bg-tertiary)] text-[var(--text-primary)]"
                >
                    {ctl.copied === row.id ? <Check size={12} /> : <Copy size={12} />}
                    {t('automations.settings.webhook_copy', 'Copy')}
                </button>
            </div>
            <div className="flex items-center gap-1 flex-wrap text-[var(--text-secondary)]">
                <button
                    type="button"
                    onClick={() => ctl.copyCurl(row)}
                    disabled={!hasSecret}
                    title={/* nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- an i18n key / label that names the secret, not a secret */ hasSecret ? undefined : t('automations.settings.webhook_curl_needs_secret', 'Renew the secret first: it is only shown once')}
                    className={ROW_ACTION}
                >
                    {ctl.copied === `curl-${row.id}` ? t('automations.settings.webhook_copied', 'Copied') : t('automations.settings.webhook_copy_curl', 'Copy as cURL')}
                </button>
                <button type="button" disabled={ctl.disabled} onClick={() => ctl.rotate(row)} className={ROW_ACTION}>
                    {t('automations.settings.webhook_renew', 'Renew secret')}
                </button>
                <button type="button" disabled={ctl.disabled} onClick={() => ctl.remove(row)} className={`${ROW_ACTION} text-[var(--error)]`}>
                    {t('automations.settings.webhook_revoke', 'Revoke')}
                </button>
            </div>
            {row.previousValidUntil && (
                <div className="text-[var(--text-secondary)]" data-testid="webhook-previous-secret">
                    {t('automation_webhook_log.previous_secret_until', 'The previous secret is accepted until {when}.', { when: new Date(row.previousValidUntil).toLocaleString() })}
                </div>
            )}
            {secret && <WebhookSecretBox rowId={row.id} secret={secret} revealed={!!revealed} headerToken={headerToken} ctl={ctl} />}
            <WebhookSample id={row.id} disabled={ctl.disabled} />
            <WebhookTestAddress row={row} ctl={ctl} />
            {row.deliveries && <WebhookDeliveries deliveries={row.deliveries} />}
        </li>
    );
}

function WebhookTestAddress({ row, ctl }: RowProps) {
    const { t } = useTranslation();
    const editor = useContext(WebhookActions);
    if (!editor?.canEdit) return null;
    const hint = t('automation_webhooks.title', 'Test with a real request');
    const address = row.testAddress;
    return <details className="rounded-lg border border-[var(--border-default)]">
        <summary className="cursor-pointer select-none p-2.5 font-medium text-[var(--text-primary)]">{hint}</summary>
        <div className="flex flex-col gap-2 px-2.5 pb-2.5">
            <p>{t('automation_webhooks.help', 'Check the sender against a separate test address. One valid delivery in ten minutes runs the saved draft. Reads can use real data. Writes are simulated.')}</p>
            <p>{t('automation_webhook_log.sample.privacy', 'Saved in test history. Use fictitious data and leave out secrets.')}</p>
            {address ? <TemporaryAddress row={row} address={address} ctl={ctl} /> :
                <button type="button" className={`${ROW_ACTION} self-start border border-[var(--border-default)] text-[var(--text-primary)]`}
                    onClick={() => ctl.startTest(row)} disabled={ctl.disabled || editor.blocked}>
                    {t('automation_webhooks.issue', 'Create test address')}
                </button>}
        </div>
    </details>;
}

function TemporaryAddress({ row, ctl, address }: RowProps & { address: NonNullable<WebhookRowData['testAddress']> }) {
    const { t } = useTranslation();
    const credential = ctl.revealedSecrets[address.id];
    const headerToken = isHeaderToken(row);
    const copied = t('automations.settings.webhook_copied', 'Copied');
    const curl = () => ctl.copyCurl({ ...address, authMode: row.authMode });
    return <>
        <p role="status" className="font-medium text-[var(--text-primary)]">{t('automation_webhooks.waiting', 'Ready for one request until {time}. Refresh to see the result under Recent deliveries.', { time: new Date(address.expiresAt).toLocaleTimeString() })}</p>
        <p>{t('automation_webhooks.inactive', 'This address expires if the saved draft changes or the webhook secret is renewed.')}</p>
        <code dir="ltr" className="break-all select-all rounded-md bg-[var(--bg-secondary)] p-2 text-[var(--text-primary)]">{address.url}</code>
        <div className="flex flex-wrap gap-1">
            <button type="button" className={ROW_ACTION} onClick={() => ctl.copyUrl(address)}>
                {ctl.copied === address.id ? copied : t('automation_webhooks.copyUrl', 'Copy test URL')}
            </button>
            {credential && <button type="button" className={ROW_ACTION} onClick={curl}>
                {ctl.copied === `curl-${address.id}` ? copied : t('automation_webhooks.curl', 'Copy test as cURL')}
            </button>}
        </div>
        {credential ? <>
            <p>{headerToken ? t('automation_webhooks.token', 'Send this temporary token in the Authorization header as a Bearer token.')
                : t('automation_webhooks.signed', 'Sign the test request with this temporary secret.')}</p>
            <WebhookSecretBox rowId={address.id} secret={credential} revealed={!!ctl.visibleSecretIds[address.id]} headerToken={headerToken} ctl={ctl} />
        </> : <p>{t('automation_webhooks.once', 'The test credential is shown only when the address is created. Revoke this address to request a new credential.')}</p>}
        <button type="button" disabled={ctl.disabled} onClick={() => ctl.stopTest(row)} className={`${ROW_ACTION} self-start text-[var(--error)]`}>
            {t('automation_webhooks.stop', 'Revoke test address')}
        </button>
    </>;
}

/** The secret (or header token) of a webhook while it is still in memory: right after Create or Renew. */
function WebhookSecretBox({ rowId, secret, revealed, headerToken, ctl }: { rowId: string; secret: string; revealed: boolean; headerToken: boolean; ctl: RowProps['ctl'] }) {
    const { t } = useTranslation();
    const onceText = headerToken
        ? t('automation_webhook_log.auth.token_once', 'You only see the token now. Requests without it in the Authorization header are refused.')
        // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- an i18n key that names the secret, not a secret
        : t('automations.settings.webhook_secret_once', 'You only see the secret now. Requests without a valid signature are refused.');
    return (
        <div className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-default)] p-2.5">
            <div className="flex items-center gap-2">
                <code dir="ltr" className="flex-1 min-w-0 break-all select-all px-2 py-1 rounded-md bg-[var(--bg-secondary)] font-mono text-[11px] text-[var(--text-primary)]">
                    {revealed ? secret : maskSecret(secret).slice(-16)}
                </code>
                <button
                    type="button"
                    onClick={() => ctl.toggleReveal(rowId)}
                    aria-label={/* nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- an i18n key / label that names the secret, not a secret */ revealed ? t('automations.settings.webhook_hide_secret', 'Hide secret') : t('automations.settings.webhook_show_secret', 'Show secret')}
                    className="p-2 rounded hover:bg-[var(--bg-tertiary)] text-[var(--text-secondary)]"
                >
                    {revealed ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <button
                    type="button"
                    onClick={() => ctl.copySecret(rowId, secret)}
                    aria-label={/* nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- an i18n key / label that names the secret, not a secret */ t('automations.settings.webhook_copy_secret', 'Copy secret')}
                    className="p-2 rounded hover:bg-[var(--bg-tertiary)] text-[var(--text-secondary)]"
                >
                    {ctl.copied === `secret-${rowId}` ? <Check size={14} /> : <Copy size={14} />}
                </button>
            </div>
            <div className="text-[var(--text-secondary)]">
                {onceText}
            </div>
        </div>
    );
}
