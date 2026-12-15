import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useTriggerProvidersQuery } from '@/api/queries/automation/settings';
import { useTranslation } from '@/hooks/useTranslation';
import { START_CARDS, cardFromTrigger, eventChoices, isEventCard, resolveChoice, sameChoice } from './startChoice';
import type { EventCard, EventChoice, StartCard, TriggerStep } from './startChoice';

type Selection = Partial<Record<EventCard, EventChoice>>;

function changesFilter(choice: EventChoice | undefined, trigger: TriggerStep | null) {
    const saved = trigger?.appEvent;
    return !!(choice && saved?.filter && !sameChoice(saved, choice));
}

export function useStartEvents(open: boolean, card: StartCard | null, trigger: TriggerStep | null) {
    const [picked, setPicked] = useState<Selection>({});
    const query = useTriggerProvidersQuery({ enabled: open });
    // A stale grant must not be selectable while fetching or after a failed refresh.
    const ready = query.isSuccess && query.fetchStatus === 'idle';
    const providers = ready ? query.data : [];
    const cards = START_CARDS.filter(key => !isEventCard(key) || key === card || eventChoices(key, providers).length > 0);
    const key = isEventCard(card) ? card : null;
    const options = key ? eventChoices(key, providers) : [];
    const choice = key ? resolveChoice(key, options, trigger, picked[key]) : undefined;
    const unavailable = !!key && !choice && (!!picked[key] || (cardFromTrigger(trigger) === key && !!trigger?.appEvent?.provider));
    const select = (option?: EventChoice) => {
        if (key && option) setPicked(prev => ({ ...prev, [key]: option }));
    };
    return {
        cards, providers, options, choice, select, activeCard: key,
        error: query.isError, ready, retry: query.refetch,
        invalid: !!key && !choice, unavailable,
        changingFilter: changesFilter(choice, trigger),
    };
}

type StartEventsProps = ReturnType<typeof useStartEvents>;

function EventMenu({ activeCard: card, providers, options, choice, select }: StartEventsProps) {
    const { t } = useTranslation();
    const selected = options.findIndex(option => sameChoice(choice, option));
    return (
        <label className="flex flex-col gap-1.5 text-[13px] font-medium">
            {card === 'app'
                ? t('automations.settings.app_and_event', 'App and event')
                : t('automations.settings.source_app', 'Source app')}
            <select
                className="min-w-0 w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-3 py-2 font-normal text-[var(--text-primary)]"
                value={selected < 0 ? '' : String(selected)}
                onChange={e => select(options[Number(e.currentTarget.value)])}
            >
                <option disabled value="">{t('automations.settings.select_source', 'Choose a source…')}</option>
                {options.map((option, index) => {
                    const source = providers.find(p => p.id === option.provider);
                    const app = t(`automations.source_app.${option.provider}`, source?.label || option.provider);
                    const event = t(`automations.source_event.${option.event}`, source?.eventLabels[option.event] || option.event);
                    return (
                        <option key={JSON.stringify(option)} value={index}>
                            {card === 'app' ? `${app} · ${event}` : app}
                        </option>
                    );
                })}
            </select>
        </label>
    );
}

export function StartEventFields({ events }: { events: StartEventsProps }) {
    const { t } = useTranslation();
    if (events.error) {
        return (
            <div role="alert" className="flex items-center gap-3 text-[var(--text-secondary)]">
                {t('automations.settings.cannot_check_apps', 'Could not check which apps you can use.')}
                <button type="button" className="flex items-center gap-1 underline" onClick={() => void events.retry()}>
                    <RefreshCw size={13} aria-hidden />
                    {t('automations.library.retry', 'Try again')}
                </button>
            </div>
        );
    }
    if (!events.ready) return <p role="status">{t('automations.settings.checking_apps', 'Checking available apps…')}</p>;
    if (!events.activeCard) return null;
    return (
        <div className="flex flex-col gap-2 rounded-lg bg-[var(--bg-secondary)] p-3">
            {events.unavailable && (
                <p role="status" className="text-[var(--text-primary)]">
                    {t('automations.settings.unavailable_source', 'This source is unavailable. Choose a different start or cancel to keep the current settings.')}
                </p>
            )}
            {!!events.options.length && <EventMenu {...events} />}
            {events.changingFilter && (
                <p role="status">{t('automations.settings.replace_filter', 'Changing the event clears its filters. Set new filters on the start step in the editor.')}</p>
            )}
        </div>
    );
}
