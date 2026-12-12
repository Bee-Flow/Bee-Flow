import { useState } from 'react';
import FormField from '@/components/shared/FormField';
import useTranslation from '@/hooks/useTranslation';
import { INPUT_CLS } from '../inspector/panels/kit';
import { useActionChoices } from '../inspector/ThenAlsoRun';
import type { AppDefinition } from '../inspector/appDefinition';
import type { Measure } from '../measures/measuresModel';
import { addThresholdMail, type ReportMail, type ThresholdSetup } from '../state/reportDeliveryOps';
import { definitionTriggers, newThresholdTrigger, setTriggers, type TriggerSchedule } from '../state/serverTriggerOps';
import ReportMailFields, { useReportMail, type ReportMailState } from './ReportMailFields';

const OPERATORS = ['gt', 'gte', 'lt', 'lte'] as const;
const MAIL = '__mail__';
const BTN = 'rounded-md px-3 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50';

function browserZone(): string {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

/** The limit as typed (a comma as the decimal mark too), NaN when it is no number. */
function limitOf(text: string): number {
    return text.trim() === '' ? Number.NaN : Number(text.replace(',', '.'));
}

function scheduleOf(check: 'hour' | 'day'): TriggerSchedule {
    return check === 'day' ? { cron: '0 8 * * *', tz: browserZone() } : { everyMinutes: 60 };
}

/** The definition with the threshold added: with a new mailing action (`to` is the mail), or on an existing action (`to` is its id). Null while the mail is incomplete. */
function withThreshold(definition: AppDefinition, setup: ThresholdSetup, to: ReportMail | null | string): AppDefinition | null {
    if (typeof to === 'string') {
        const taken = definitionTriggers(definition);
        return setTriggers(definition, [...taken, newThresholdTrigger(taken, to, setup)]);
    }
    return to ? addThresholdMail(definition, setup, to) : null;
}

/** The limit, asked: empty until the owner writes it, with a word when it is no number. */
function LimitField({ text, onChange, disabled }: { text: string; onChange: (text: string) => void; disabled: boolean }) {
    const { t } = useTranslation();
    const wrong = text.trim() !== '' && !Number.isFinite(limitOf(text));
    return (
        <FormField label={t('studio_reports.trigger.limit', 'The limit')} hint={wrong ? t('studio_reports.threshold.value_not_number', 'Write the limit as a number.') : undefined}>
            <input
                type="text" inputMode="decimal" className={INPUT_CLS} value={text} disabled={disabled}
                placeholder={t('studio_reports.threshold.value_placeholder', 'For example 20000')}
                onChange={(e) => onChange(e.target.value)}
                aria-label={t('studio_reports.trigger.limit', 'The limit')}
            />
        </FormField>
    );
}

export interface ThresholdDraftProps {
    appId: string | null;
    definition: AppDefinition;
    onCommit: (definition: AppDefinition) => void;
    measures: Measure[];
    initialMeasure?: string;
    /** The addresses and mailbox of a report set up next to it; left out, the draft asks for them itself. */
    mailFrom?: ReportMailState;
    onDone?: () => void;
    disabled?: boolean;
}

/**
 * A new threshold on a measure, every field with its label: the measure, whether it rises above or falls
 * below, the limit (asked, never made up), how often it is checked and what then happens. "Mail a warning"
 * comes first and makes the action that mails the measure and its value (send_view, content "threshold"),
 * so a threshold never waits for a flow built elsewhere. Nothing is committed until the limit is given.
 */
export default function ThresholdDraft({ appId, definition, onCommit, measures, initialMeasure, mailFrom, onDone, disabled = false }: ThresholdDraftProps) {
    const { t } = useTranslation();
    const choices = useActionChoices(definition);
    const ownMail = useReportMail(appId);
    const mailState = mailFrom ?? ownMail;
    const [measure, setMeasure] = useState(initialMeasure || measures[0]?.key || '');
    const [op, setOp] = useState<string>('lt');
    const [valueText, setValueText] = useState('');
    const [check, setCheck] = useState<'hour' | 'day'>('hour');
    const [target, setTarget] = useState(MAIL);
    const value = limitOf(valueText);
    const valueOk = Number.isFinite(value);
    const mailing = target === MAIL;
    const next = measure && valueOk ? withThreshold(definition, { measure, op, value, schedule: scheduleOf(check) }, mailing ? mailState.mail : target) : null;
    const add = () => {
        if (!next) return;
        onCommit(next);
        onDone?.();
    };

    return (
        <div className="flex flex-col gap-3 rounded-md border border-[var(--border-default)] p-3" data-testid="threshold-draft">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <FormField label={t('studio_reports.trigger.measure_pick', 'Measure to watch')}>
                    <select className={INPUT_CLS} value={measure} disabled={disabled} onChange={(e) => setMeasure(e.target.value)} aria-label={t('studio_reports.trigger.measure_pick', 'Measure to watch')}>
                        {measures.map((m) => <option key={m.key} value={m.key}>{m.name || m.key}</option>)}
                    </select>
                </FormField>
                <FormField label={t('studio_reports.threshold.op_label', 'Warn when it')}>
                    <select className={INPUT_CLS} value={op} disabled={disabled} onChange={(e) => setOp(e.target.value)} aria-label={t('studio_reports.threshold.op_label', 'Warn when it')}>
                        {OPERATORS.map((o) => <option key={o} value={o}>{t(`studio_reports.trigger.op_${o}`, o)}</option>)}
                    </select>
                </FormField>
                <LimitField text={valueText} onChange={setValueText} disabled={disabled} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField label={t('studio_reports.threshold.check', 'Check')}>
                    <select className={INPUT_CLS} value={check} disabled={disabled} onChange={(e) => setCheck(e.target.value === 'day' ? 'day' : 'hour')} aria-label={t('studio_reports.threshold.check', 'Check')}>
                        <option value="hour">{t('studio_reports.threshold.check_hour', 'Every hour')}</option>
                        <option value="day">{t('studio_reports.threshold.check_day', 'Every morning at 8:00')}</option>
                    </select>
                </FormField>
                <FormField label={t('studio_reports.threshold.then', 'Then')}>
                    <select className={INPUT_CLS} value={target} disabled={disabled} onChange={(e) => setTarget(e.target.value)} aria-label={t('studio_reports.threshold.then', 'Then')}>
                        <option value={MAIL}>{t('studio_reports.threshold.mail_new', 'Mail a warning')}</option>
                        {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                    </select>
                </FormField>
            </div>
            {mailing && !mailFrom ? <ReportMailFields state={ownMail} disabled={disabled} /> : null}
            {mailing ? <p className="text-xs text-[var(--text-tertiary)]">{t('studio_reports.threshold.mail_hint', 'The mail names the measure and its value, once each time it crosses the limit, for the people who may see that measure.')}</p> : null}
            <div className="flex justify-end gap-2">
                {onDone ? <button type="button" className={`${BTN} text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]`} onClick={onDone}>{t('studio_reports.delivery_ui.cancel', 'Cancel')}</button> : null}
                <button type="button" className={`${BTN} bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]`} disabled={disabled || !next} onClick={add}>
                    {t('studio_reports.threshold.add', 'Add the warning')}
                </button>
            </div>
        </div>
    );
}
