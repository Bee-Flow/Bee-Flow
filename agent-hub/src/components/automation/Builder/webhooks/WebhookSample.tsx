import { useContext, useRef, useState } from 'react';
import { ArrowUpRight, FlaskConical } from 'lucide-react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { WebhookActions } from './webhookContext';

function parseSample(text: string, t: TranslateFn): { value: object } | { error: string } {
    if (new TextEncoder().encode(text).length > 256 * 1024) {
        return { error: t('automation_webhook_log.sample.size', 'Use at most 256 KiB of JSON.') };
    }
    const invalid = () => ({ error: t('automation_webhook_log.sample.invalid', 'Enter a valid JSON object or array.') });
    try {
        const value: unknown = JSON.parse(text);
        return value && typeof value === 'object' ? { value } : invalid();
    } catch {
        // A parser error can quote part of the body. Keep it out of logs and alerts.
        return invalid();
    }
}

export default function WebhookSample({ id, disabled }: { id: string; disabled: boolean }) {
    const { t } = useTranslation();
    const editor = useContext(WebhookActions);
    const [text, setText] = useState('{\n  "order": "1042"\n}');
    const [error, setError] = useState('');
    const [started, setStarted] = useState('');
    const [sending, setSending] = useState(false);
    const input = useRef<HTMLTextAreaElement>(null);
    if (!editor?.canEdit) return null;
    const send = async () => {
        const parsed = parseSample(text, t);
        if ('error' in parsed) {
            setError(parsed.error);
            input.current?.focus();
            return;
        }
        setSending(true);
        setError('');
        setStarted('');
        try {
            const result = await editor.test(id, parsed.value);
            if (result.runId) setStarted(result.runId);
            else setError(result.message || t('automation_testing.start.another_run', 'Another run is still going. Wait for it, or stop it first.'));
        } catch {
            setError(t('automation_webhook_log.sample.failed', 'Could not confirm the test. Check the draft and run history before retrying.'));
        } finally {
            setSending(false);
        }
    };
    return <details className="rounded-lg border border-[var(--border-default)]">
        <summary className="cursor-pointer select-none p-2.5 font-medium text-[var(--text-primary)]">
            {t('automation_webhook_log.sample.title', 'Test with sample data')}
        </summary>
        <div className="flex flex-col gap-2 px-2.5 pb-2.5">
            <p>{t('automation_webhook_log.sample.hint', 'Test the draft steps with JSON. Reads may use real data. Writes are simulated. The sender and signature are checked only on real deliveries.')}</p>
            <label className="flex flex-col gap-1.5">
                <span>{t('automation_webhook_log.sample.body', 'JSON body')}</span>
                <textarea ref={input} rows={5} value={text} spellCheck={false} aria-invalid={!!error} readOnly={sending}
                    onChange={event => { setText(event.target.value); setError(''); setStarted(''); }}
                    onKeyDown={event => { if (event.key === 'Enter') event.stopPropagation(); }}
                    className="w-full min-w-0 resize-y rounded-md border border-[var(--border-default)] bg-[var(--bg-secondary)] px-2 py-1 font-mono text-xs text-[var(--text-primary)]" />
            </label>
            <p>{t('automation_webhook_log.sample.privacy', 'Saved in test history. Use fictitious data and leave out secrets.')}</p>
            {error && <p role="alert" className="text-[var(--error)]">{error}</p>}
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={send} disabled={disabled || editor.blocked || sending}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[var(--border-default)] px-2.5 font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-60">
                    <FlaskConical aria-hidden size={14} />{sending ? t('automation_webhook_log.sample.busy', 'Starting…') : t('automation_webhook_log.sample.send', 'Run test')}
                </button>
                {started && <button type="button" onClick={() => editor.openRun(started)} className="inline-flex min-h-8 items-center gap-1 font-semibold underline">
                    {t('automation_webhook_log.sample.view', 'View test run')}<ArrowUpRight aria-hidden size={14} />
                </button>}
            </div>
        </div>
    </details>;
}
