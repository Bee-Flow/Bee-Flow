import { useState } from 'react';
import FormField from '@/components/shared/FormField';
import Modal from '@/components/shared/Modal';
import useTranslation from '@/hooks/useTranslation';
import { INPUT_CLS } from '../inspector/panels/kit';
import type { AppDefinition, AppScreen } from '../inspector/appDefinition';
import useMeasureModel from '../measures/useMeasureModel';
import { measuresOf } from '../measures/measuresModel';
import {
    DEFAULT_PLAN, LAST_MONTH_DAY, cronToPlan, planToCron, removeScreenDelivery, screenDelivery, setScreenDelivery,
    type DeliveryPlan, type Every,
} from '../state/reportDeliveryOps';
import ReportMailFields, { useReportMail } from './ReportMailFields';
import ThresholdDraft from './ThresholdDraft';

const BTN = 'rounded-md px-3 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50';
/** Monday first, as a person reads a week; the numbers are the cron's (0 is Sunday). */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];
const EVERY: Every[] = ['day', 'week', 'month'];

function browserZone(): string {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

/** How often, in words: every day, week or month, on which day, at what time. */
function PlanFields({ plan, onChange }: { plan: DeliveryPlan; onChange: (plan: DeliveryPlan) => void }) {
    const { t } = useTranslation();
    return (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField label={t('studio_reports.delivery_ui.every', 'How often')}>
                <select className={INPUT_CLS} value={plan.every} onChange={(e) => onChange({ ...plan, every: e.target.value as Every })} aria-label={t('studio_reports.delivery_ui.every', 'How often')}>
                    {EVERY.map((e) => <option key={e} value={e}>{t(`studio_reports.delivery_ui.every_${e}`, e)}</option>)}
                </select>
            </FormField>
            {plan.every === 'week' ? (
                <FormField label={t('studio_reports.delivery_ui.weekday', 'On')}>
                    <select className={INPUT_CLS} value={plan.weekday} onChange={(e) => onChange({ ...plan, weekday: Number(e.target.value) })} aria-label={t('studio_reports.delivery_ui.weekday', 'On')}>
                        {WEEKDAYS.map((d) => <option key={d} value={d}>{t(`studio_reports.delivery_ui.day_${d}`, String(d))}</option>)}
                    </select>
                </FormField>
            ) : null}
            {plan.every === 'month' ? (
                <FormField label={t('studio_reports.delivery_ui.month_day', 'On day')}>
                    <select className={INPUT_CLS} value={plan.monthDay} onChange={(e) => onChange({ ...plan, monthDay: Number(e.target.value) })} aria-label={t('studio_reports.delivery_ui.month_day', 'On day')}>
                        {Array.from({ length: LAST_MONTH_DAY }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                </FormField>
            ) : null}
            <FormField label={t('studio_reports.delivery_ui.time', 'At')}>
                <input type="time" className={INPUT_CLS} value={plan.time} onChange={(e) => onChange({ ...plan, time: e.target.value || DEFAULT_PLAN.time })} aria-label={t('studio_reports.delivery_ui.time', 'At')} />
            </FormField>
        </div>
    );
}

export interface ReportDeliveryDialogProps {
    open: boolean;
    onClose: () => void;
    appId: string | null;
    screen: AppScreen;
    definition: AppDefinition;
    onCommit: (definition: AppDefinition) => void;
}

/**
 * "Mail this report" on a screen: who gets it, from which mailbox, how often in words. Underneath it is
 * the send_view step in an action and a schedule trigger (state/reportDeliveryOps.ts), the same the Logic
 * tab shows; a warning on a measure crossing a limit is set up here too (ThresholdDraft).
 */
export default function ReportDeliveryDialog({ open, onClose, appId, screen, definition, onCommit }: ReportDeliveryDialogProps) {
    const { t } = useTranslation();
    return (
        <Modal
            open={open}
            onClose={onClose}
            size="lg"
            title={t('studio_reports.delivery_ui.title', 'Mail “{screen}” as a report', { screen: screen.name || t('app_studio.screens.untitled', 'Screen') })}
            description={t('studio_reports.delivery_ui.desc', 'Each person gets the totals this screen shows, read with their own access. Everyone can switch the mails off for themselves.')}
        >
            {open ? <DeliveryForm appId={appId} screenId={String(screen.id)} definition={definition} onCommit={onCommit} onClose={onClose} /> : null}
        </Modal>
    );
}

function DeliveryForm({ appId, screenId, definition, onCommit, onClose }: { appId: string | null; screenId: string; definition: AppDefinition; onCommit: (definition: AppDefinition) => void; onClose: () => void }) {
    const { t } = useTranslation();
    const existing = screenDelivery(definition, screenId);
    const mail = useReportMail(appId, existing?.mail);
    const known = existing ? cronToPlan(existing.cron) : null;
    const [plan, setPlan] = useState<DeliveryPlan>(known ?? DEFAULT_PLAN);
    const [warning, setWarning] = useState(false);
    const measures = measuresOf(useMeasureModel(appId).data);

    const save = () => {
        if (!mail.mail) return;
        onCommit(setScreenDelivery(definition, screenId, mail.mail, { cron: planToCron(plan), tz: existing?.tz || browserZone() }));
        onClose();
    };
    const stop = () => {
        onCommit(removeScreenDelivery(definition, screenId));
        onClose();
    };

    return (
        <div className="flex flex-col gap-4" data-testid="report-delivery-form">
            <ReportMailFields state={mail} />
            {existing && !known ? <p className="text-xs text-[var(--text-tertiary)]">{t('studio_reports.delivery_ui.custom_schedule', 'This report is mailed on times set in the Logic tab. Saving here replaces them.')}</p> : null}
            <PlanFields plan={plan} onChange={setPlan} />
            <p className="text-xs text-[var(--text-tertiary)]">{t('studio_reports.delivery_ui.publish_note', 'The mails start once the app is published.')}</p>
            <div className="flex flex-wrap justify-end gap-2">
                {existing ? <button type="button" className={`${BTN} text-[var(--error)] hover:bg-[var(--bg-tertiary)]`} onClick={stop}>{t('studio_reports.delivery_ui.stop', 'Stop mailing')}</button> : null}
                <button type="button" className={`${BTN} text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]`} onClick={onClose}>{t('studio_reports.delivery_ui.cancel', 'Cancel')}</button>
                <button type="button" className={`${BTN} bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]`} disabled={!mail.mail} onClick={save}>
                    {t('studio_reports.delivery_ui.save', 'Mail it on this schedule')}
                </button>
            </div>
            {measures.length ? (
                <section className="flex flex-col gap-2 border-t border-[var(--border-default)] pt-4" data-testid="report-delivery-threshold">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">{t('studio_reports.threshold.title', 'Warn when a number crosses a limit')}</h3>
                    {warning
                        ? <ThresholdDraft appId={appId} definition={definition} onCommit={onCommit} measures={measures} mailFrom={mail} onDone={() => setWarning(false)} />
                        : (
                            <button type="button" className={`${BTN} self-start border border-dashed border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]`} onClick={() => setWarning(true)}>
                                {t('studio_reports.threshold.start', 'Add a warning')}
                            </button>
                        )}
                </section>
            ) : null}
        </div>
    );
}
