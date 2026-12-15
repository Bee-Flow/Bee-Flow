/**
 * The start dialog's cards mapped onto the trigger kinds the runner knows.
 *
 *   manual    → kind 'manual'
 *   schedule  → kind 'schedule'                     (schedule.cron/tz/skipHolidays)
 *   file      → kind 'app_event' <file provider>.file.new
 *   form      → kind 'form'
 *   email     → kind 'app_event' <mail provider>.mail.new
 *   app       → kind 'app_event', any other provider/event
 */
import { defaultTriggerLabel, isGeneratedTriggerLabel } from '../flow/triggerLabels';

export type StartCard = 'manual' | 'schedule' | 'file' | 'form' | 'email' | 'app';
export const START_CARDS: StartCard[] = ['manual', 'schedule', 'form', 'file', 'email', 'app'];

export interface TriggerStep {
    id?: string;
    type?: string;
    kind?: string;
    label?: string;
    schedule?: { cron?: string; tz?: string; skipHolidays?: boolean } | null;
    appEvent?: { provider?: string; event?: string; filter?: unknown } | null;
    form?: unknown;
    [key: string]: unknown;
}

export type EventCard = 'file' | 'email' | 'app';

export function isEventCard(card: StartCard | null): card is EventCard {
    return card === 'file' || card === 'email' || card === 'app';
}

function eventCard(event?: string): EventCard {
    if (event === 'file.new') return 'file';
    if (event === 'mail.new') return 'email';
    return 'app';
}

/** Which card a stored trigger belongs to; null for kinds no card offers (webhook, agent, app action). */
export function cardFromTrigger(trigger: TriggerStep | null | undefined): StartCard | null {
    const kind = trigger?.kind || 'manual';
    if (kind === 'manual' || kind === 'schedule' || kind === 'form') return kind;
    if (kind === 'app_event') return eventCard(trigger?.appEvent?.event);
    return null;
}

interface EventSource { id: string; events: string[] }
export interface EventChoice { provider: string; event: string }

export function eventChoices(card: EventCard, providers: EventSource[] = []): EventChoice[] {
    return providers.flatMap(({ id: provider, events }) => events
        .filter(event => provider && event && eventCard(event) === card)
        .map(event => ({ provider, event })));
}

export function sameChoice(a: TriggerStep['appEvent'], b: EventChoice): boolean {
    return a?.provider === b.provider && a.event === b.event;
}

/** Never silently replace a saved or explicitly chosen connection after a grant changes. */
export function resolveChoice(
    card: EventCard, options: EventChoice[], prev?: TriggerStep | null, selected?: EventChoice,
): EventChoice | undefined {
    const target = selected ?? (cardFromTrigger(prev) === card ? prev?.appEvent : null);
    if (target) return options.find(option => sameChoice(target, option));
    return options.length === 1 ? options[0] : undefined;
}

export interface ChoiceInput {
    card: StartCard;
    cron: string;
    tz: string;
    skipHolidays: boolean;
    providers?: EventSource[];
    choice?: EventChoice;
    /** A fresh form declaration for the form card (injected: it lives in a React module). */
    defaultForm?: () => unknown;
}

/** The card-specific part of the trigger; everything else is nulled by the caller. */
function cardFields(prev: TriggerStep, input: ChoiceInput): Partial<TriggerStep> {
    switch (input.card) {
        case 'schedule':
            return { schedule: { ...(prev.schedule || {}), cron: input.cron, tz: input.tz, skipHolidays: input.skipHolidays } };
        case 'form':
            return { form: prev.kind === 'form' && prev.form ? prev.form : (input.defaultForm?.() ?? null) };
        case 'file':
        case 'email':
        case 'app': {
            const options = eventChoices(input.card, input.providers);
            const chosen = resolveChoice(input.card, options, prev, input.choice);
            if (!chosen) throw new Error('Choose an available app event.');
            const keep = prev.kind === 'app_event' && sameChoice(prev.appEvent, chosen);
            return { appEvent: keep ? prev.appEvent : { ...chosen, filter: null } };
        }
        default:
            return {};
    }
}

/** The trigger step after choosing a card; keeps what still applies, nulls the rest. */
export function triggerFromChoice(base: TriggerStep | null | undefined, input: ChoiceInput): TriggerStep {
    const prev: TriggerStep = base && typeof base === 'object' ? base : { id: 'trigger', type: 'trigger' };
    const kind = input.card === 'manual' || input.card === 'schedule' || input.card === 'form' ? input.card : 'app_event';
    const next: TriggerStep = { ...prev, type: 'trigger', kind, schedule: null, appEvent: null, form: null, ...cardFields(prev, input) };
    if (isGeneratedTriggerLabel(prev.label)) next.label = defaultTriggerLabel(kind);
    return next;
}
