import { useId } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { useIncidentHandler } from '@/api/queries/automation/incidents';
import { SELECT, type SettingsAutomation } from './settingsUi';

export default function IncidentSetting({ automation }: { automation: SettingsAutomation | null }) {
    if (!automation?.id || automation.accessVia !== 'owner') return null;
    return <HandlerPicker key={automation.id} automationId={automation.id} />;
}

function HandlerPicker({ automationId }: { automationId: string }) {
    const { t } = useTranslation();
    const id = useId();
    const { query, mutation } = useIncidentHandler(automationId);
    const { data } = query;
    if (!data) return query.isError ? (
        <div role="alert">
            {t('automation_control.incident.load', 'Could not load incident handlers.')}{' '}
            <button type="button" className="underline" onClick={() => void query.refetch()}>{t('automation_control.incident.retry', 'Try again')}</button>
        </div>
    ) : null;
    const value = data.unavailable ? 'unavailable' : data.targetId ?? '';
    return (
        <div className="flex flex-col gap-1.5 border-t border-[var(--border-default)] pt-3 text-[var(--text-secondary)]">
            <label htmlFor={id} className="font-medium text-[13px] text-[var(--text-primary)]">{t('automation_control.incident.title', 'Incident handler')}</label>
            <p id={id + '-about'}>{t('automation_control.incident.about', 'Start another automation once when a live run fails. Tests, retries and failures in incident handlers are excluded.')}</p>
            <select id={id} aria-describedby={id + '-about'} className={SELECT + ' self-start'} value={value}
                disabled={mutation.isPending || (!data.handlers.length && !data.unavailable)}
                onChange={event => mutation.mutate(event.currentTarget.value || null)}>
                {data.unavailable && <option value="unavailable" disabled>{t('automation_control.incident.unavailable', 'Handler unavailable')}</option>}
                <option value="">{t('automation_control.incident.none', 'Off')}</option>
                {data.handlers.map(handler => <option key={handler.id} value={handler.id}>{handler.title}</option>)}
            </select>
            {mutation.isPending && <span role="status">{t('automation_control.incident.saving', 'Saving…')}</span>}
            {mutation.isError && <p role="alert" className="text-[var(--error)]">{t('automation_control.incident.failed', 'Could not update the incident handler. Check the selection and try again.')}</p>}
            <p>{t('automation_control.incident.eligible', 'Choose an active automation you own in this organisation with a manual start and owner connections.')}</p>
            <p>{t('automation_control.incident.input', 'The handler receives only automationId, runId, rootRunId and category in trigger.output.')}</p>
        </div>
    );
}
