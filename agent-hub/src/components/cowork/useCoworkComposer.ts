/**
 * Shared state for "turn this brief into work": when it runs, how often, and
 * which agent does it. Used by both entry points so they behave identically —
 * the Cowork switch in the chat composer and the Cowork page's own composer.
 *
 * The user types one sentence. On send, the server reads that sentence and
 * works out the title, the runnable instruction and the schedule
 * ("elke ochtend" → daily at 08:00), so nobody has to translate their own
 * request into three chips before anything happens.
 *
 * Whatever the user set by hand wins. Each chip records that it was touched,
 * and a touched chip is never overwritten by the composer — the AI fills in
 * the blanks, it does not overrule a decision the user already made.
 *
 * With `confirm`, nothing is created on send: what was worked out waits as a
 * `draft`, shown as the review of "New assignment" (./assignments/AssignmentReview.tsx). `start()`
 * creates it, or what the card made of it (the Cowork home's card hands in the
 * draft with its owner's own choices: the name, the day, the apps, who it
 * sends to); `change()` puts it back into the chips to adjust, and the next
 * send keeps what the card showed unless a chip is changed. A send while a
 * draft waits reads the sentence again and replaces the draft.
 */
import { useCallback, useRef, useState } from 'react';
import { useCoworkAgents } from '@/api/queries/coworkReads';
import { composeCowork, listCoworkMailProviders } from '../../api/coworkApi';
import { SavedAssignment, useConfirmedCreate } from './useConfirmedCreate';
import { mailStartOf } from './coworkMailStart';
import type { CoworkRequestError } from '../../api/coworkApi';
import { MAIL_PROVIDERS, isMailTriggerReady, normaliseMailTrigger, describeMailTrigger } from './mailTrigger';
import {
    buildCoworkPayload, titleFromBrief, describeSchedule, resolveWhen,
    nextOccurrence, toDateInput, toTimeInput, WORK_DAYS,
} from './coworkSchedule';
import useTranslation from '../../hooks/useTranslation';
import { useEntitlements } from '../licensing/EntitlementsContext';
import type {
    CoworkAgent, CoworkItem, CoworkPayload, CoworkSpec, CoworkTriggerPayload, MailTrigger, WhenState,
} from '../../api/cowork.types';
import { messageOf } from '../../utils/caughtError';

export interface UseCoworkComposerOptions {
    enabled?: boolean;
    /** Start set to run every week on this weekday (0 Sunday … 6 Saturday), at 09:00: "You ask this every Monday". */
    weeklyOn?: number | null;
    onCreated?: (created: CoworkItem, payload: CoworkPayload | CoworkTriggerPayload, spec: CoworkSpec | null) => void;
    onExisting?: (id: string) => void;
    /** Show what was worked out for one confirmation (Start or Change) before anything is created. */
    confirm?: boolean;
    /** A sentence that could not be read is refused (Try again), instead of held as a draft that says nothing of it. */
    mustRead?: boolean;
}

/** A cowork worked out from a brief that waits for its one confirmation. */
export interface CoworkDraft {
    payload: CoworkPayload | CoworkTriggerPayload;
    spec: CoworkSpec | null;
    /** The sentence could not be read: what is missing here may well be said in it. */
    unread?: boolean;
}

/** The days and time a draft carried that the chips cannot show; kept for the next send until a chip changes. */
type Carried = Pick<CoworkPayload, 'daysOfWeek' | 'timeOfDay'> | null;

interface Touched {
    when: boolean;
    repeat: boolean;
    agent: boolean;
}

interface SubmitOptions {
    modelTier?: string;
    /** Only the home can opt into creating a fixed plan that is held for testing and approval. */
    prepareTest?: (draft: CoworkDraft) => CoworkPayload | null;
}

export interface UseCoworkComposerReturn {
    when: WhenState;
    setWhen: (value: WhenState) => void;
    repeatInterval: string;
    setRepeatInterval: (value: string) => void;
    agentId: string;
    setAgentId: (value: string) => void;
    enabledApps: string[] | null;
    setEnabledApps: (value: string[] | null) => void;
    /** Non-null while the item starts on a new email; it replaces the when/repeat pair. */
    mailTrigger: MailTrigger | null;
    setMailTrigger: (value: MailTrigger | null) => void;
    agents: CoworkAgent[];
    touched: Touched;
    submitting: boolean;
    error: string | null;
    setError: (value: string | null) => void;
    scheduleReady: boolean;
    summary: string;
    submit: (brief: string, opts?: SubmitOptions) => Promise<CoworkItem | null>;
    /** Forget everything, the reading on the go included: what it answers is dropped. */
    reset: () => void;
    /** With `confirm`: what waits for Start or Change; null otherwise. */
    draft: CoworkDraft | null;
    /** Create the draft, or `payload`: the draft as its card changed it. */
    start: (payload?: CoworkPayload | CoworkTriggerPayload) => Promise<CoworkItem | null>;
    /** Put the draft back into the chips to adjust it, and close the card. */
    change: () => void;
}

const DEFAULT_WHEN: WhenState = { presetId: 'now', date: '', time: '' };
const WEEK_TOKENS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** The first run of "every week on this day": the next such day at 09:00. Null for no weekday. */
function weeklyStart(weekday: number | null | undefined): WhenState | null {
    const token = typeof weekday === 'number' ? WEEK_TOKENS[weekday] : undefined;
    const first = token ? nextOccurrence('09:00', [token]) : null;
    return first ? { presetId: 'custom', date: toDateInput(first), time: toTimeInput(first) } : null;
}

const isTriggerPayload = (payload: CoworkPayload | CoworkTriggerPayload): payload is CoworkTriggerPayload => 'triggerKind' in payload && payload.triggerKind === 'app_event';

/** Only a confirmation form can fill in or correct the time of a dated request. */
function composedWhen(spec: CoworkSpec | null, repeat: string, days: string[] | null, fallback: WhenState, confirm: boolean): WhenState | null {
    if (!spec) return fallback;
    const { timeOfDay: time, firstRunDate: fromDate } = spec;
    if (!confirm && fromDate && (!time || fromDate < toDateInput(new Date()))) return null;
    if (!time) return fallback;
    const allowed = days?.length ? days : repeat === 'weekdays' ? WORK_DAYS : null;
    const first = nextOccurrence(time, allowed, { fromDate });
    if (!first) return confirm ? fallback : null;
    if (!confirm && (first.getTime() <= Date.now() || toTimeInput(first) !== time)) return null;
    return { presetId: 'custom', date: toDateInput(first), time: toTimeInput(first) };
}

const wasRead = (spec: CoworkSpec | null): boolean => !!spec && spec.composed !== false;

/** The when-chip of a draft's first run: now, or that moment. */
function whenOfDraft(payload: CoworkPayload | CoworkTriggerPayload): WhenState {
    if (!('nextRunAt' in payload) || payload.startNow) return DEFAULT_WHEN;
    const first = new Date(payload.nextRunAt);
    return Number.isNaN(first.getTime()) ? DEFAULT_WHEN : { presetId: 'custom', date: toDateInput(first), time: toTimeInput(first) };
}

/** What a create call refused, as the sentence under the box. */
function createError(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
    if ((err as CoworkRequestError)?.code === 'cowork_approval_unavailable') return t('cowork_guide.approval_failed', 'Bee cannot ask before sending right now. No assignment was created. Remove the recipients or check with your administrator.');
    return (err as CoworkRequestError)?.code === 'mail_not_connected'
        ? t('cowork.mail_trigger.error_not_connected', 'That mail account is not connected. Connect it in Settings → Connections and try again.')
        : messageOf(err, t('cowork.error.create_failed', 'Could not create this work'));
}

/** What this person may hand a task to: an agent (the beta the server gates POST on), and fixed steps. */
function useComposerRights(enabled: boolean) {
    const ent = useEntitlements() as { loading: boolean; can: (id: string) => boolean };
    const may = (id: string) => !!ent && !ent.loading && typeof ent.can === 'function' && ent.can(id);
    // Handing work to an agent is the same beta the server gates POST on — no
    // point offering the picker if the create call would 403. Fixed steps answer a mail when no agent does.
    return { agents: useCoworkAgents(enabled && may('agent_routines')), hasSteps: may('automations') };
}

/**
 * A brief about each new mail (./coworkMailStart.ts): the task that starts on one, or the spec with why it cannot
 * (the owner then picks a time). Null for any other brief.
 */
async function mailStartFor(spec: CoworkSpec | null, o: { text: string; agentId: string; steps: boolean; modelTier?: string; enabledApps: string[] | null }) {
    if (spec?.startsOn !== 'new_mail') return null;
    const providers = await listCoworkMailProviders().catch((): string[] => []);
    const mail = mailStartOf({ spec, providers, title: spec.title || titleFromBrief(o.text), prompt: spec.prompt || o.text,
        agentId: o.agentId, steps: o.steps, modelTier: o.modelTier || 'auto', enabledApps: o.enabledApps });
    if (!mail) return null;
    const mailProviders = MAIL_PROVIDERS.filter(p => providers.includes(p));
    return 'payload' in mail ? { payload: mail.payload, spec: { ...spec, mailProviders } } : { spec: { ...spec, mailStartGap: mail.gap } };
}

export default function useCoworkComposer({ enabled = true, weeklyOn = null, onCreated, onExisting, confirm = false, mustRead = false }: UseCoworkComposerOptions = {}): UseCoworkComposerReturn {
    // The two errors this hook raises itself are shown in the composer, so they
    // are copy like any other. A server-sent `err.message` is NOT translated
    // here — it is the server's sentence, and inventing a key per message would
    // silently swallow the real reason.
    const { t } = useTranslation();
    const { save, clear } = useConfirmedCreate();
    // A weekday handed over (./coworkHandedBrief.ts) is a choice the person already made: it counts as touched.
    const [weekly] = useState(() => weeklyStart(weeklyOn));
    const [when, setWhenState] = useState<WhenState>(weekly ?? DEFAULT_WHEN);
    const [repeatInterval, setRepeatState] = useState(weekly ? 'weekly' : '');
    const [agentId, setAgentState] = useState('');
    // Which apps this one item may touch. null until the user opens the Apps
    // picker — that keeps "I didn't choose" (inherit the workspace-wide list)
    // distinct from "I chose nothing" (an empty array, a real answer).
    const [enabledApps, setEnabledApps] = useState<string[] | null>(null);
    const [mailTrigger, setMailTrigger] = useState<MailTrigger | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // Which chips the user (or the surrounding chat) decided for themselves.
    const [touched, setTouched] = useState<Touched>({ when: !!weekly, repeat: !!weekly, agent: false });
    const [draft, setDraft] = useState<CoworkDraft | null>(null);
    const [carried, setCarried] = useState<Carried>(null);

    // Which reading is the current one: one that was stopped (reset) or overtaken answers nobody.
    const reading = useRef(0);

    const { agents, hasSteps } = useComposerRights(enabled);

    // Every setter the UI calls marks its chip as the user's choice. Seeding
    // the agent from an agent chat goes through setAgentId too, and that is
    // deliberate: if you are talking to an agent and delegate something, you
    // mean that agent — the composer must not reassign it.
    const setWhen = useCallback((value: WhenState) => {
        setWhenState(value);
        setCarried(null);
        setTouched(t => (t.when ? t : { ...t, when: true }));
    }, []);
    const setRepeatInterval = useCallback((value: string) => {
        setRepeatState(value);
        setCarried(null);
        setTouched(t => (t.repeat ? t : { ...t, repeat: true }));
    }, []);
    const setAgentId = useCallback((value: string) => {
        setAgentState(value);
        // A mail trigger is the agent's: without one there is nobody to answer the mail.
        if (!value) setMailTrigger(null);
        setTouched(t => (t.agent ? t : { ...t, agent: true }));
    }, []);

    const reset = useCallback(() => {
        reading.current += 1;
        clear();
        setSubmitting(false);
        setWhenState(DEFAULT_WHEN);
        setRepeatState('');
        setAgentState('');
        setEnabledApps(null);
        setMailTrigger(null);
        setTouched({ when: false, repeat: false, agent: false });
        setError(null);
        setDraft(null);
        setCarried(null);
    }, [clear]);

    /** Create what was worked out, or (`held`) keep it for its one confirmation. */
    const finish = useCallback(async (payload: CoworkPayload | CoworkTriggerPayload, spec: CoworkSpec | null, held = confirm) => {
        if (held) {
            setDraft({ payload, spec, ...(wasRead(spec) || isTriggerPayload(payload) ? {} : { unread: true }) });
            return null;
        }
        if (!confirm && spec?.clarification) {
            // The chat composer keeps the owner's brief in the box, ready to complete.
            setError(spec.clarification.question);
            return null;
        }
        let created;
        try {
            created = await save(payload);
        } catch (error) {
            if (!(error instanceof SavedAssignment) || !onExisting) throw error;
            reset();
            onExisting(error.id);
            return null;
        }
        reset();
        if (onCreated) onCreated(created, payload, spec);
        return created;
    }, [confirm, reset, onCreated, onExisting, save]);

    // 'custom' with empty inputs is the one unschedulable state — block send
    // rather than silently falling back to "now".
    const scheduleReady = mailTrigger
        ? !!agentId && isMailTriggerReady(mailTrigger)
        : !!resolveWhen(when.presetId, when);

    const submit = useCallback(async (brief: string, { modelTier, prepareTest }: SubmitOptions = {}) => {
        const text = String(brief || '').trim();
        if (!text || submitting || (mailTrigger && (!agentId || !isMailTriggerReady(mailTrigger)))) return null;

        const mine = ++reading.current;
        const stopped = () => reading.current !== mine;
        setSubmitting(true);
        setError(null);
        try {
            if (mailTrigger) {
                // The brief IS the task for each mail: no composing, no clock.
                const payload: CoworkTriggerPayload = {
                    title: titleFromBrief(text),
                    prompt: text,
                    repeatInterval: null,
                    modelTier: agentId ? 'auto' : modelTier || 'auto',
                    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
                    agentId,
                    triggerKind: 'app_event',
                    trigger: normaliseMailTrigger(mailTrigger),
                    ...(Array.isArray(enabledApps) ? { enabledApps } : {}),
                };
                return await finish(payload, null);
            }
            // A composer failure must never cost the user their work — fall
            // back to their own words, which is what they got before this
            // existed. The server already degrades this way; this catch covers
            // the network too.
            let spec: CoworkSpec | null = null;
            try {
                spec = await composeCowork(text);
            } catch (_) { spec = null; }
            if (stopped()) return null;
            if (mustRead && !wasRead(spec)) {
                // A failed correction must never leave the old, still-actionable preview behind.
                setDraft(null);
                setError(t('cowork_home_flow.unread', 'I could not read your request just now. Try again, or set it up yourself.'));
                return null;
            }

            const useRepeat = touched.repeat ? repeatInterval : (spec?.repeatInterval || '');
            const useAgent = touched.agent ? agentId : (spec?.agentId || '');
            // A missing mailbox must not turn a request about incoming mail into an unrelated timer.
            const mail = touched.when || touched.repeat ? null : await mailStartFor(spec, { text, agentId: useAgent, steps: hasSteps, modelTier, enabledApps });
            if (stopped()) return null;
            if (mail?.spec.mailStartGap === 'no_mail_app') {
                setDraft(null);
                setError(t('cowork_guide.mail_unavailable', 'I cannot use a mailbox for this assignment. Check your mailbox under Settings, Connections and your access to it in Cowork, or change your request.'));
                return null;
            }
            if (mail?.payload) return await finish(mail.payload, mail.spec, confirm || (mail.spec.mailProviders?.length ?? 0) > 1);
            if (mail?.spec) spec = mail.spec;
            const useDays = carried?.daysOfWeek ?? (touched.when ? null : (spec?.daysOfWeek || null));

            const useWhen = touched.when ? when : composedWhen(spec, useRepeat, useDays, when, confirm);
            if (!useWhen) { setError(t('cowork.error.pick_moment', 'Pick a date and time first.')); return null; }

            const payload = buildCoworkPayload({
                title: spec?.title || titleFromBrief(text),
                prompt: spec?.prompt || text,
                presetId: useWhen.presetId,
                date: useWhen.date,
                time: useWhen.time,
                repeatInterval: useRepeat,
                daysOfWeek: useDays,
                timeOfDay: carried?.timeOfDay ?? (!touched.when ? (spec?.timeOfDay || null) : null),
                // An agent brings its own model, so the tier is only meaningful
                // for agent-less work (the server ignores it otherwise).
                modelTier: useAgent ? 'auto' : modelTier,
                agentId: useAgent,
                enabledApps,
            });
            if (!payload) { setError(t('cowork.error.pick_moment', 'Pick a date and time first.')); return null; }

            // An hourly request starts one hour from now, just as when the member picks it in the form.
            if (useRepeat === 'hourly' && !touched.when && spec?.oneOff !== 'now') delete payload.startNow;
            const test = prepareTest?.({ payload, spec });
            if (test) {
                setDraft({ payload, spec });
                return await finish(test, spec, false);
            }
            return await finish(payload, spec);
        } catch (err) {
            setError(createError(err, t));
            return null;
        } finally {
            if (!stopped()) setSubmitting(false);
        }
    }, [when, repeatInterval, agentId, enabledApps, mailTrigger, touched, submitting, carried, finish, hasSteps, mustRead, confirm, t]);

    const start = useCallback(async (payload?: CoworkPayload | CoworkTriggerPayload) => {
        if (!draft || submitting) return null;
        setSubmitting(true);
        setError(null);
        try {
            return await finish(payload ?? draft.payload, draft.spec, false);
        } catch (err) {
            setError(createError(err, t));
            return null;
        } finally {
            setSubmitting(false);
        }
    }, [draft, submitting, finish, t]);

    // Back to the chips, holding what the card showed: the next send keeps it unless a chip is changed.
    const change = useCallback(() => {
        if (!draft) return;
        const { payload } = draft;
        const clock = !isTriggerPayload(payload);
        if (clock) {
            setWhenState(whenOfDraft(payload));
            setRepeatState(payload.repeatInterval || '');
            setCarried(payload.daysOfWeek || payload.timeOfDay ? { daysOfWeek: payload.daysOfWeek, timeOfDay: payload.timeOfDay } : null);
        }
        if (payload.agentId) setAgentState(payload.agentId);
        setTouched((was) => ({ when: was.when || clock, repeat: was.repeat || clock, agent: was.agent || !!payload.agentId }));
        setError(null);
        setDraft(null);
    }, [draft]);

    return {
        when, setWhen,
        repeatInterval, setRepeatInterval,
        agentId, setAgentId,
        enabledApps, setEnabledApps,
        mailTrigger, setMailTrigger,
        agents,
        touched,
        submitting, error, setError,
        scheduleReady,
        summary: mailTrigger ? describeMailTrigger(mailTrigger, t) : describeSchedule({ presetId: when.presetId, runAt: resolveWhen(when.presetId, when), repeatInterval }, { t }),
        submit, reset,
        draft, start, change,
    };
}
