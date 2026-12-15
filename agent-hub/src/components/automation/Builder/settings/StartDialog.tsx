import { CalendarClock, ClipboardList, FilePlus, Info, Mail, MousePointerClick, X, Zap } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { StartEventFields, useStartEvents } from './StartEvents';
import Modal from '@/components/shared/Modal';
import { defaultFormDeclaration } from '../flow/settings/formDeclarations';
import { ScheduleFields } from '../flow/ScheduleBuilder';
import { useSchedulePreview } from '../flow/SchedulePreview';
import { PRIMARY_BTN, SECONDARY_BTN } from './settingsUi';
import { cardFromTrigger, triggerFromChoice } from './startChoice';
import type { StartCard, TriggerStep } from './startChoice';
import { messageOf } from '@/utils/caughtError';

export const START_CARD_ICON: Record<StartCard, LucideIcon> = {
    manual: MousePointerClick, schedule: CalendarClock, file: FilePlus, form: ClipboardList, email: Mail, app: Zap,
};

interface Props {
    open: boolean;
    trigger: TriggerStep | null;
    onClose: () => void;
    /** Resolves when the new start is saved; a rejection keeps the dialog open. */
    onApply: (next: TriggerStep) => Promise<unknown> | unknown;
}

/** Card title + one-line hint per start (artboard 5e-2). */
function useStartCardText() {
    const { t } = useTranslation();
    return {
        manual: [t('automations.settings.start_manual', 'Manually'), t('automations.settings.start_manual_when', 'When someone starts it, for example with Test')],
        schedule: [t('automations.settings.start_schedule', 'At a set time'), t('automations.settings.start_schedule_hint', 'Every day, week or month')],
        file: [t('automations.settings.start_file', 'New file'), t('automations.settings.start_file_hint', 'When something lands in a folder')],
        form: [t('automations.settings.start_form', 'Form filled in'), t('automations.settings.start_form_hint', 'A form page people fill in')],
        email: [t('automations.settings.start_email', 'E-mail received'), t('automations.settings.start_inbox_hint', 'When a new message arrives')],
        app: [t('automations.settings.start_app', 'Something in an app'), t('automations.settings.start_event_hint', 'Choose an event in an available app')],
    } satisfies Record<StartCard, [string, string]>;
}

/** The configured source and its event are committed together with the start. */
export default function StartDialog({ open, trigger, onClose, onApply }: Props) {
    const { t } = useTranslation();
    const text = useStartCardText();
    const [card, setCard] = useState<StartCard | null>(() => cardFromTrigger(trigger));
    const [schedule, setSchedule] = useState(() => ({
        cron: trigger?.kind === 'schedule' ? (trigger.schedule?.cron ?? '') : '0 7 * * 1,2,3,4,5',
        tz: trigger?.schedule?.tz || 'Europe/Amsterdam',
        skipHolidays: !!trigger?.schedule?.skipHolidays,
    }));
    const preview = useSchedulePreview(schedule, open && card === 'schedule');
    const invalidSchedule = card === 'schedule' && preview.status !== 'ready';
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const events = useStartEvents(open, card, trigger);
    const group = useId();
    const blocked = invalidSchedule || saving || events.invalid;
    const close = () => { if (!saving) onClose(); };

    const apply = async () => {
        if (!card || blocked) return;
        setSaving(true);
        setError(null);
        try {
            await onApply(triggerFromChoice(trigger, {
                card, ...schedule, providers: events.providers, choice: events.choice, defaultForm: defaultFormDeclaration,
            }));
            onClose();
        } catch (e) {
            setError(messageOf(e, t('automations.settings.save_failed', 'Could not save this change.')));
        }
        setSaving(false);
    };

    return (
        <Modal
            open={open}
            onClose={close}
            size="auto"
            className="w-full max-w-[680px]"
            label={t('automations.settings.start_dialog_title', 'When should this start?')}
            variant="bare"
        >
            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] shadow-xl text-[13px] text-[var(--text-primary)] flex flex-col max-h-[90vh]">
                <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-default)]">
                    <h2 className="text-[15px] font-semibold">{t('automations.settings.start_dialog_title', 'When should this start?')}</h2>
                    <button type="button" disabled={saving} onClick={close} aria-label={t('common.close', 'Close')} className="p-1 rounded hover:bg-[var(--bg-tertiary)] text-[var(--text-secondary)]">
                        <X size={16} />
                    </button>
                </div>
                <div className="p-5 flex flex-col gap-4 overflow-y-auto" aria-busy={saving}>
                    <div className="@container/cards">
                        <div role="radiogroup" aria-label={t('automations.settings.start_dialog_title', 'When should this start?')} className={events.cards.length === 4 ? 'grid grid-cols-2 gap-2.5' : 'grid grid-cols-2 @[520px]/cards:grid-cols-3 gap-2.5'}>
                            {events.cards.map((key) => {
                                const Icon = START_CARD_ICON[key];
                                const selected = card === key;
                                return (
                                    <label
                                        key={key}
                                        className={`relative cursor-pointer rounded-[10px] border p-3 flex flex-col gap-1 transition
                                            focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--accent-primary)] ${selected
                                                ? 'border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)] bg-[color-mix(in_srgb,var(--accent-primary)_6%,var(--bg-card))]'
                                                : 'border-[var(--border-default)] hover:bg-[var(--bg-tertiary)]'}`}
                                    >
                                        <input
                                            type="radio"
                                            name={group}
                                            value={key}
                                            checked={selected}
                                            disabled={saving}
                                            onChange={() => { setCard(key); setError(null); }}
                                            className="absolute right-3 top-3 size-4 accent-[var(--accent-primary)]"
                                        />
                                        <Icon size={17} aria-hidden className="text-[var(--type-trigger)]" />
                                        <span className="font-semibold">{text[key][0]}</span>
                                        <span className="text-xs leading-5 text-[var(--text-secondary)]">{text[key][1]}</span>
                                    </label>
                                );
                            })}
                        </div>
                    </div>
                    {card === 'schedule' && (
                        <ScheduleFields value={schedule} preview={preview} onChange={setSchedule} />
                    )}
                    <StartEventFields events={events} />
                    {!card && (
                        <p className="text-[var(--text-secondary)]">
                            {t('automations.settings.start_other_note', 'This automation starts another way now (a webhook, an agent or an app action). Pick a card to replace it.')}
                        </p>
                    )}
                    {error && <div role="alert" className="text-[var(--error)]">{error}</div>}
                </div>
                <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-t border-[var(--border-default)]">
                    <span className="mr-auto inline-flex items-center text-xs gap-1.5 text-[var(--text-secondary)]">
                        <Info size={13} /> {t('automations.settings.start_canvas_note', 'The start card on the canvas changes too')}
                    </span>
                    <button type="button" className={SECONDARY_BTN} disabled={saving} onClick={close}>{t('common.cancel', 'Cancel')}</button>
                    <button type="button" className={PRIMARY_BTN} onClick={apply} disabled={!card || blocked}>
                        {t('automations.settings.set_start', 'Set start')}
                    </button>
                </div>
            </div>
        </Modal>
    );
}
