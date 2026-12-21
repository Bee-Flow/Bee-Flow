import { useTranslation } from '@/hooks/useTranslation';
import AccordionSection from '../../AccordionSection';
import { nodeHelp } from '../../nodeDefs';
import { controlSurfaceClass, FormRow } from '../formPrimitives';
import type { StepEditorProps } from '../collectionEditors.types';

const statuses = [200, 201, 202, 204, 400, 409, 422];

export default function WebhookResponseFields({ draft, set, errorSections }: StepEditorProps) {
    const { t } = useTranslation();
    const label = t('automation_webhooks.status', 'HTTP status');
    const code = t('automation_webhooks.code', 'Public code');
    const preview = t('automation_webhooks.preview', 'Response preview');
    const status = Number(draft.replyStatus) || 200;
    const value = draft.replyCode ?? '';
    const invalid = !/^[a-zA-Z0-9._-]{1,64}$/.test(value);
    const control = controlSurfaceClass('w-full px-2 py-1.5 text-sm');
    return <AccordionSection stepType="webhook_response" sectionKey="config" title={t('automation_webhooks.response', 'Response to the caller')} defaultOpen forceOpen={errorSections?.has('config')}>
        <p className="text-sm text-[var(--text-secondary)]">{nodeHelp('webhook_response', t)}</p>
        <FormRow label={label}>
            <select className={control} value={status} aria-label={label} onChange={event => set('replyStatus', Number(event.target.value))}>
                {statuses.map(number => <option key={number} value={number}>{number}</option>)}
            </select>
        </FormRow>
        {status === 204 ? <p>{t('automation_webhooks.noContent', 'This status sends an empty response.')}</p> :
            <FormRow label={code} required hint={t('automation_webhooks.codeHelp', 'Use 1–64 letters, numbers, dots, dashes or underscores. The sender sees this exact code. Leave out personal data and secrets.')}>
                <input className={control} value={value} aria-label={code} aria-invalid={invalid} maxLength={64}
                    spellCheck={false} onChange={event => set('replyCode', event.target.value)} />
            </FormRow>}
        {(status === 204 || !invalid) && <FormRow label={preview}>
            <output className="block break-all rounded-lg bg-[var(--bg-secondary)] p-2 font-mono text-xs" aria-label={preview}>
                {status}{status !== 204 && ' ' + JSON.stringify({ code: value })}
            </output>
        </FormRow>}
        {status >= 400 && <p className="text-xs text-[var(--warning)]">{t('automation_webhooks.retry', 'Some senders retry requests after a 4xx response. The run still continues.')}</p>}
        <p className="text-xs text-[var(--text-secondary)]">{t('automation_webhooks.dry', 'Test runs only preview the response.')}</p>
    </AccordionSection>;
}
