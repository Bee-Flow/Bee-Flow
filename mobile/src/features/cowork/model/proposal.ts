/**
 * The brief-to-schedule derivation behind the composer's confirm sheet: this
 * is where "every Monday morning" either becomes next Monday 09:00 or quietly
 * becomes now, so it is kept pure and tested (cowork.test.ts).
 */

import { translate } from '@/core/i18n';

import { buildCoworkPayload, describeSchedule, nextOccurrence, titleFromBrief } from './schedule';
import { recipientsOf, type Recipients } from './setup';
import type { ComposedCowork } from './types';
import { WORK_DAYS, advanceByRepeat, toDateInput, toTimeInput } from '../mirror/coworkSchedule';

/** Everything the confirm sheet needs to show, and the payload it would send. */
export interface Proposal {
    title: string;
    prompt: string;
    scheduleSentence: string;
    repeat: string | null;
    correction?: string;
    payload: ReturnType<typeof buildCoworkPayload>;
    /** Who the sentence asked the result to be sent to; nobody when it did not ask. */
    recipients: Recipients;
}

/** The composer's answer with every gap filled: the brief's own words, no repeat, no agent. */
function settle(brief: string, spec: ComposedCowork | null) {
    return {
        title: spec?.title || titleFromBrief(brief),
        prompt: spec?.prompt || brief,
        repeat: spec?.repeatInterval || null,
        days: spec?.daysOfWeek ?? null,
        timeOfDay: spec?.timeOfDay ?? null,
        agentId: spec?.agentId ?? null,
    };
}

function requiredDateMissing({ firstRunDate, repeatInterval, daysOfWeek }: ComposedCowork): boolean {
    if (['monthly', 'quarterly', 'yearly'].includes(repeatInterval ?? '')) return !firstRunDate;
    return (repeatInterval === 'weekly' || repeatInterval === 'biweekly') && !daysOfWeek?.length;
}

/** A concrete date or time always wins over the default. Never let a missing reading trigger a live run. */
function firstMoment(spec: ComposedCowork | null, now: Date) {
    if (!spec || requiredDateMissing(spec)) return null;
    const { timeOfDay: time, repeatInterval: repeat, daysOfWeek: days, firstRunDate: date } = spec;
    if (date && !time) return null;
    if (date && time) {
        const first = new Date(date + 'T' + time);
        return first > now && toDateInput(first) === date && toTimeInput(first) === time ? first : null;
    }
    if (repeat === 'hourly') return advanceByRepeat(now, repeat);
    if (!time) return null;
    return nextOccurrence(time, days?.length ? days : repeat === 'weekdays' ? WORK_DAYS : null, { now });
}

function correctionOf(spec: ComposedCowork | null, runAt: Date | null) {
    if (!spec || spec.composed === false) return translate('cowork_guide.unread', 'Bee could not read the request. Your text is saved here. Try again.');
    if (spec.clarification?.question) return spec.clarification.question;
    if (spec.startsOn === 'new_mail') return translate('cowork_guide.mail_web', 'Open Cowork on the web to choose which mailbox starts this assignment.');
    if (spec.missingTarget) return translate('cowork_guide.target', 'Add the destination to your request so Bee knows where the result belongs.');
    if (!runAt && (spec.firstRunDate || spec.timeOfDay || spec.oneOff === 'scheduled' || spec.repeatInterval || spec.daysOfWeek?.length)) {
        return translate('cowork_guide.add_time', 'Add a valid date and time to your request, then try again.');
    }
    return undefined;
}

/** Turn a brief and its reading into one proposal. Only the displayed start can be scheduled. */
export function proposalFrom(brief: string, spec: ComposedCowork | null, now = new Date()): Proposal {
    const { title, prompt, repeat, days, timeOfDay, agentId } = settle(brief, spec);
    const runAt = firstMoment(spec, now);
    const correction = correctionOf(spec, runAt);

    const payload = correction ? null : buildCoworkPayload({
        title,
        prompt,
        presetId: runAt ? 'custom' : 'now',
        runAt,
        repeatInterval: repeat,
        daysOfWeek: days,
        timeOfDay,
        // The phone offers no tier picker here; an agent brings its own model
        // and agent-less work resolves server-side.
        modelTier: 'auto',
        agentId,
    }, { now });

    return {
        title,
        prompt,
        correction,
        scheduleSentence: correction ? '' : describeSchedule({ presetId: runAt ? '' : 'now', runAt, repeatInterval: repeat }, { now }),
        repeat,
        payload,
        recipients: recipientsOf(spec?.delivery, brief),
    };
}
