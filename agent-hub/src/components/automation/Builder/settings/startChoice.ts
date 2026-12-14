/**
 * The start dialog's cards mapped onto the trigger kinds the runner knows.
 *
 *   manual    → kind 'manual'
 *   schedule  → kind 'schedule'                     (schedule.cron/tz/skipHolidays)
 *   file      → kind 'app_event' nextcloud.file.new
 *   form      → kind 'form'
 *   email     → kind 'app_event' <mail provider>.<mail event>
 *   app       → kind 'app_event', any other provider/event
 */
import { defaultTriggerLabel, isGeneratedTriggerLabel } from '../flow/triggerLabels';

export type StartCard = 'manual' | 'schedule' | 'file' | 'form' | 'email' | 'app';
export const START_CARDS: StartCard[] = ['manual', 'schedule', 'file', 'form', 'email', 'app'];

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

const isMailEvent = (event: string | undefined) => /mail/i.test(event || '');

/** Which card a stored trigger belongs to; null for kinds no card offers (webhook, agent, app action). */
export function cardFromTrigger(trigger: TriggerStep | null | undefined): StartCard | null {
    const kind = trigger?.kind || 'manual';
    if (kind === 'manual' || kind === 'schedule' || kind === 'form') return kind;
    if (kind === 'app_event') {
        const { provider, event } = trigger?.appEvent || {};
        if (provider === 'nextcloud' && event === 'file.new') return 'file';
        if (isMailEvent(event)) return 'email';
        return 'app';
    }
    return null;
}

interface MailProvider { id: string; events: string[] }

export interface ChoiceInput {
    card: StartCard;
    cron: string;
    tz: string;
    skipHolidays: boolean;
    /** The app-event providers this user can use, for the e-mail card. */
    providers?: MailProvider[];
    /** A fresh form declaration for the form card (injected: it lives in a React module). */
    defaultForm?: () => unknown;
}

type AppEvent = NonNullable<TriggerStep['appEvent']>;

function mailEvent(prev: TriggerStep, providers: MailProvider[] = []): AppEvent | null | undefined {
    if (cardFromTrigger(prev) === 'email') return prev.appEvent;
    const p = providers.find((x) => x.events.some(isMailEvent));
    return p
        ? { provider: p.id, event: p.events.find(isMailEvent), filter: null }
        : { provider: 'gmail', event: 'mail.new', filter: null };
}

function fileEvent(prev: TriggerStep): AppEvent {
    const same = prev.appEvent?.provider === 'nextcloud' && prev.appEvent?.event === 'file.new';
    return { provider: 'nextcloud', event: 'file.new', filter: same ? prev.appEvent?.filter ?? null : null };
}

/** The card-specific part of the trigger; everything else is nulled by the caller. */
function cardFields(prev: TriggerStep, input: ChoiceInput): Partial<TriggerStep> {
    switch (input.card) {
        case 'schedule':
            return { schedule: { ...(prev.schedule || {}), cron: input.cron, tz: input.tz, skipHolidays: input.skipHolidays } };
        case 'form':
            return { form: prev.kind === 'form' && prev.form ? prev.form : (input.defaultForm?.() ?? null) };
        case 'file':
            return { appEvent: fileEvent(prev) };
        case 'email':
            return { appEvent: mailEvent(prev, input.providers) };
        case 'app':
            // The app and its event are picked on the start card itself; keep
            // an app event that is already there.
            return { appEvent: cardFromTrigger(prev) === 'app' ? prev.appEvent : { provider: '', event: '', filter: null } };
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
