import { useState } from 'react';
import { Clock, Copy } from 'lucide-react';
import { apiJson, apiRequest } from '@/api/typedRequest';
import type { RunRowData } from '@/api/queries/automation/runs';
import { useTranslation } from '@/hooks/useTranslation';
import { copyText } from '@/utils/copyText';
import { savedWaitTarget } from './runPhase';

type Credential = { url: string; token: string };
type Action = 'replace' | 'cancel';

const actionClass = 'shrink-0 rounded-md border border-[var(--border-default)] bg-[var(--bg-primary)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] disabled:opacity-50';

function CredentialField({ label, value, secret = false }: { label: string; value: string; secret?: boolean }) {
    const { t } = useTranslation();
    const [copied, setCopied] = useState<boolean | null>(null);
    const copy = async () => {
        try {
            await copyText(value, { fallbackOnReject: true });
            setCopied(true);
        } catch { setCopied(false); }
    };
    return (
        <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 text-xs">
                {label}
                <input type={secret ? 'password' : 'text'} readOnly value={value} onFocus={e => e.currentTarget.select()}
                    className="block w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-primary)] px-2 py-1 font-mono" />
            </label>
            <button type="button" className={actionClass} onClick={() => void copy()} aria-label={t('automation_waits.copy', 'Copy {field}', { field: label })}>
                <Copy size={14} aria-hidden />
            </button>
            {copied !== null && <span role="status">{copied ? t('automation_waits.copied', 'Copied') : t('automation_waits.copy_failed', 'Select and copy the value manually.')}</span>}
        </div>
    );
}

function WaitActions({ run, onCancelled }: { run: RunRowData; onCancelled?: () => void }) {
    const { t } = useTranslation();
    const [action, setAction] = useState<Action | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    // Keep the one-time token out of the query cache, URL and run record.
    const [credential, setCredential] = useState<Credential | null>(null);
    const runId = run.journeyRunId || run.id;
    const execute = async () => {
        if (!action || busy) return;
        setBusy(true);
        setError(false);
        try {
            if (action === 'replace') {
                const result: Credential = await apiJson('POST /api/automation/runs/{runId}/callback-token', { params: { runId }, body: {} });
                setCredential(result);
            } else {
                await apiRequest('POST /api/automation/runs/{runId}/cancel', {
                    params: { runId }, body: savedWaitTarget(run) ?? { expectedLegId: runId },
                });
                onCancelled?.();
            }
            setAction(null);
        } catch { setError(true); }
        finally { setBusy(false); }
    };
    if (credential) return (
        <div className="grid gap-2">
            <p>{t('automation_waits.once', 'Copy these details now. Send the token in the Authorization header as Bearer followed by a space and the token.')}</p>
            <CredentialField label={t('automation_waits.url', 'Callback URL')} value={credential.url} />
            <CredentialField label={t('automation_waits.token', 'Bearer token')} value={credential.token} secret />
            <button type="button" className={actionClass} onClick={() => setCredential(null)}>{t('automation_waits.hide', 'Hide credentials')}</button>
        </div>
    );
    const replace = t('automation_waits.replace', 'Create new callback token');
    const cancel = t('automation_waits.cancel', 'Cancel wait');
    if (action) return (
        <div className="flex flex-wrap items-center gap-2">
            <p>{action === 'replace' ? t('automation_waits.rotate_warning', 'This immediately invalidates any token you already sent.') : t('automation_waits.stop_warning', 'The remaining steps will not run.')}</p>
            <button type="button" className={actionClass} disabled={busy} onClick={() => void execute()}>{action === 'replace' ? replace : cancel}</button>
            <button type="button" className={actionClass} disabled={busy} onClick={() => { setAction(null); setError(false); }}>{t('automation_waits.back', 'Go back')}</button>
            {error && <span role="alert">{t('automation_waits.failed', 'Could not change this wait. Refresh the run and try again.')}</span>}
        </div>
    );
    return (
        <div className="flex flex-wrap gap-2">
            {run.status === 'awaiting_callback' && run.canEdit === true && !run.dataHidden && (
                <button type="button" className={actionClass} onClick={() => setAction('replace')}>{replace}</button>
            )}
            {onCancelled && run.canAct === true && <button type="button" className={actionClass} onClick={() => setAction('cancel')}>{cancel}</button>}
        </div>
    );
}

export default function SavedWaitPanel({ run, onCancelled }: { run: RunRowData; onCancelled?: () => void }) {
    const { t } = useTranslation();
    if (run.status !== 'awaiting_callback' && run.status !== 'awaiting_time') return null;
    const deadline = Date.parse(run.awaitingStepExpiresAt || '');
    const when = Number.isFinite(deadline) ? new Date(deadline).toLocaleString() : null;
    // A refresh can change permissions without changing the run id.
    // Drop any visible token or pending confirmation when the target or access changes.
    const actionKey = JSON.stringify([run.journeyRunId || run.id, run.awaitingStepId, run.status, run.canEdit, run.canAct, run.dataHidden, !!onCancelled]);
    return (
        <section className="grid max-h-64 shrink-0 gap-2 overflow-auto border-b border-[var(--border-default)] bg-[var(--bg-secondary)] px-4 py-3 text-xs text-[var(--text-secondary)]">
            <p className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                <Clock size={15} aria-hidden />
                {run.status === 'awaiting_callback'
                    ? when ? t('automation_waits.expires', 'Waiting for a callback until {when}', { when })
                        : t('run_status.awaiting_callback', 'Waiting for an external callback')
                    : when ? t('automation_waits.resumes', 'Scheduled to resume at {when}', { when })
                        : t('run_status.awaiting_time', 'Waiting until the selected time')}
            </p>
            <WaitActions key={actionKey} run={run} onCancelled={onCancelled} />
        </section>
    );
}
