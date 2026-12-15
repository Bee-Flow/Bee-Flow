import { useTranslation } from '@/hooks/useTranslation';
import { formWaitDefault, formWaitDuration } from '../timeSummary';
import AccordionSection from '../AccordionSection';
import { FormRow, inputClass } from './formPrimitives';

const FORM_WAIT_CHOICES = [900, 3600, 86400, 7 * 24 * 3600];

interface Props {
    waitSeconds?: number;
    onChange: (seconds: number | undefined) => void;
    forceOpen?: boolean;
}

/**
 * How long the run waits for the visitor on an input page before giving up.
 * Its own section key, not 'options': how long the automation waits for a
 * real person is a first-class decision, so it must not disappear behind the
 * advanced-density filter.
 */
export default function FormPageWaiting({ waitSeconds, onChange, forceOpen = false }: Props) {
    const { t } = useTranslation();
    const choices = waitSeconds && !FORM_WAIT_CHOICES.includes(waitSeconds)
        ? [...FORM_WAIT_CHOICES, waitSeconds].sort((a, b) => a - b) : FORM_WAIT_CHOICES;
    return (
        <AccordionSection stepType="form_page" sectionKey="waiting" title={t('automations.trigger_editors.waiting', 'Waiting')} defaultOpen forceOpen={forceOpen}>
            <FormRow label={t('automations.trigger_editors.wait_for_an_answer', 'Wait for an answer')} hint={t('automations.trigger_editors.after_this_the_automation_gives_up', 'After this the automation gives up and the run fails.')}>
                <select
                    aria-label={t('automations.trigger_editors.wait_for_an_answer', 'Wait for an answer')}
                    value={waitSeconds ?? ''}
                    onChange={(e) => onChange(e.target.value ? Number(e.target.value) : undefined)}
                    className={inputClass()}
                >
                    <option value="">{t('automations.trigger_editors.wait_default', 'Automatic')}</option>
                    {choices.map(seconds => <option key={seconds} value={seconds}>{formWaitDuration(seconds, t)}</option>)}
                </select>
                {waitSeconds == null && <p className="mt-1 text-xs text-[var(--text-secondary)]">{formWaitDefault(t)}</p>}
            </FormRow>
        </AccordionSection>
    );
}
