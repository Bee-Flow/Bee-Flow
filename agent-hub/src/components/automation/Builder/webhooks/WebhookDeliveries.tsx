import { useContext } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { statusLabel as runLabel, tokenFor } from '@/components/shared/statusTokens';
import { WebhookActions } from './webhookContext';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';

/** One delivery as the server lists it on a webhook row: never a body. */
export interface WebhookDelivery {
    id: string;
    status: string;
    bodyBytes: number;
    runId?: string | null;
    runStatus?: string | null;
    bodyHash?: string | null;
    receivedAt?: string | null;
}

/** What became of a delivery, in words. A status this build does not know is shown as it is. */
function statusLabel(t: TranslateFn, status: string): string {
    switch (status) {
        case 'start_failed': return t('automation_webhook_log.status.start_failed', 'Start unconfirmed');
        case 'test_accepted': return t('automation_webhooks.accepted', 'Test accepted');
        case 'accepted': return t('automation_webhook_log.status.accepted', 'Accepted');
        case 'bad_signature': return t('automation_webhook_log.status.bad_signature', 'Signature not accepted');
        case 'bad_token': return t('automation_webhook_log.status.bad_token', 'Token not accepted');
        case 'stale_timestamp': return t('automation_webhook_log.status.stale_timestamp', 'Timestamp outside the window');
        case 'replay': return t('automation_webhook_log.status.replay', 'Nonce used before');
        case 'inactive': return t('automation_webhook_log.status.inactive', 'Automation not active');
        case 'trigger_not_live': return t('automation_webhook_log.status.trigger_not_live', 'Trigger not published yet');
        default: return status;
    }
}

/**
 * The newest deliveries of one webhook, folded away under the row: when each arrived, what
 * became of it and how large it was. The owner reads here why a sender was not accepted; the
 * sender itself is told only that it was not.
 */
export default function WebhookDeliveries({ deliveries }: { deliveries: WebhookDelivery[] }) {
    const { t } = useTranslation();
    const editor = useContext(WebhookActions);
    return (
        <details className="text-[var(--text-secondary)]" data-testid="webhook-deliveries">
            <summary className="cursor-pointer select-none py-2 font-medium text-[var(--text-primary)]">
                {t('automation_webhook_log.title', 'Recent deliveries')} ({deliveries.length})
            </summary>
            {deliveries.length === 0 ? (
                <div className="mt-1 text-[var(--text-secondary)]">{t('automation_webhook_log.empty', 'No deliveries yet.')}</div>
            ) : (
                <ul className="mt-1 flex flex-col gap-0.5">
                    {deliveries.map((d) => (
                        <li key={d.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 border-b border-[var(--border-default)] py-2 last:border-0">
                            <span className="text-[var(--text-secondary)] tabular-nums">{d.receivedAt ? new Date(d.receivedAt).toLocaleString() : ''}</span>
                            <span className="font-medium text-[var(--text-primary)]">{statusLabel(t, d.status)}</span>
                            <span className="text-[var(--text-secondary)]">{t('automation_webhook_log.size', '{bytes} bytes', { bytes: d.bodyBytes })}</span>
                            {d.bodyHash && <code className="font-mono text-[11px] text-[var(--text-secondary)]" title={t('automation_webhook_log.hash_title', 'Start of the SHA-256 of the body')}>{d.bodyHash}</code>}
                            {editor && d.runId && <button type="button" className="inline-flex min-h-7 items-center gap-1 font-semibold underline"
                                onClick={() => { if (d.runId) editor.openRun(d.runId); }}>
                                {t('automation_webhook_log.open', 'View run')}{d.runStatus && ` · ${runLabel(t, tokenFor(d.runStatus))}`}
                                <ArrowUpRight aria-hidden size={13} />
                            </button>}
                        </li>
                    ))}
                </ul>
            )}
            <div className="mt-1 text-[var(--text-secondary)]">{t('automation_webhook_log.note', 'The body of a delivery is never kept here: only its size and a fingerprint.')}</div>
        </details>
    );
}
