/**
 * Cowork scheduling on the phone. The maths (presets, the next occurrence of a repeat, the first moment of an
 * AI-composed schedule, the title from a brief) is the web's own, generated into ../mirror/coworkSchedule.ts: both
 * clients and the SERVER have to agree on what "every week" means, and a phone that computed it differently would
 * create schedules that fire at the wrong time. What stays here is the phone's: its labels in the app's language,
 * the sentence on the confirm sheet and the payload it builds.
 *
 * One deliberate omission: the web's `custom` preset ("Pick a moment…"), which needs date and time inputs. The phone
 * does not ship a date picker for this: the presets plus a composed time cover the cases, and editing the exact
 * moment is the detail screen's job.
 */

import { formatMoment, translate } from '@/core/i18n';

import {
    COWORK_REPEAT_OPTIONS as WEB_REPEAT_OPTIONS,
    advanceByRepeat,
    nextOccurrence,
    repeatLabel as webRepeatLabel,
    resolveWhen,
    titleFromBrief,
} from '../mirror/coworkSchedule';

export { advanceByRepeat, nextOccurrence, resolveWhen, titleFromBrief };

/** The label is a getter, so it is read in the language the app has NOW. */
export const COWORK_REPEAT_OPTIONS: { value: string; readonly label: string }[] = WEB_REPEAT_OPTIONS.map((option) => ({
    value: option.value,
    get label() {
        return translate(option.labelKey, option.label);
    },
}));

export function repeatLabel(value: string | null | undefined): string {
    return String(webRepeatLabel(value, translate));
}

/**
 * "Today at 14:30" / "Tomorrow at 09:00" / "12 Sep at 09:00", in the app's
 * language: core/i18n's `formatMoment`, the one helper the run and task
 * screens use too, rather than English around the phone's clock.
 */
export function describeMoment(
    value: Date | string | null | undefined,
    { now = new Date() }: { now?: Date } = {},
): string {
    return formatMoment(value, now.getTime());
}

/**
 * The one-line summary on the confirm sheet: "Now", "Now, then every week",
 * "Tomorrow at 09:00, every day". This sentence is the whole safety mechanism —
 * it is what the person reads before agreeing that something will run without
 * them, so it must describe the schedule that is about to be created rather
 * than the one they picked from.
 */
export function describeSchedule(
    {
        presetId,
        runAt,
        repeatInterval,
    }: { presetId: string; runAt: Date | string | null; repeatInterval: string | null },
    { now = new Date() }: { now?: Date } = {},
): string {
    const repeat = repeatInterval ? repeatLabel(repeatInterval).toLowerCase() : '';
    if (presetId === 'now') {
        return repeat
            ? translate('mobile.cowork.now_then', 'Now, then {repeat}', { repeat })
            : translate('cowork.when.chip_now', 'Now');
    }
    if (!runAt) return translate('cowork.when.chip_pick', 'Pick a moment');
    const moment = describeMoment(runAt, { now });
    return repeat ? translate('mobile.cowork.moment_repeat', '{moment}, {repeat}', { moment, repeat }) : moment;
}

export interface CoworkPayload {
    title: string;
    prompt: string;
    nextRunAt: string;
    repeatInterval: string | null;
    modelTier: string;
    timezone: string;
    daysOfWeek?: string[];
    timeOfDay?: string;
    agentId?: string;
    startNow?: true;
    /** What the confirmation adds: fixed steps or not, who it sends to, and whether its owner sees each message first. */
    setup?: { steps: boolean; sendsTo: string[]; askFirst?: boolean };
}

export interface CoworkDraft {
    title: string;
    prompt: string;
    presetId: string;
    repeatInterval?: string | null;
    modelTier?: string | null;
    agentId?: string | null;
    daysOfWeek?: string[] | null;
    timeOfDay?: string | null;
    /**
     * A concrete first-run moment that bypasses the presets — how a composed
     * "every morning at 08:00" becomes the next 08:00 that has not happened
     * yet (via nextOccurrence). The web reaches the same point through its
     * custom date/time inputs; the phone has no date picker, so the composed
     * moment arrives here directly.
     */
    runAt?: Date | null;
}

/** The first run to schedule, or null when the draft names no resolvable moment. */
function firstRun(draft: CoworkDraft, now: Date): Date | null {
    const resolved = draft.runAt ?? resolveWhen(draft.presetId, { now });
    if (!resolved) return null;
    if (draft.runAt || draft.presetId !== 'now') return resolved;
    return draft.repeatInterval || draft.daysOfWeek?.length ? advanceByRepeat(resolved, draft.repeatInterval, draft.daysOfWeek) : resolved;
}

/** The optional fields, present only when they carry something. */
function optionalFields(draft: CoworkDraft): Partial<CoworkPayload> {
    const days = Array.isArray(draft.daysOfWeek) && draft.daysOfWeek.length > 0 ? draft.daysOfWeek : null;
    return {
        ...(days ? { daysOfWeek: days } : {}),
        ...(draft.timeOfDay ? { timeOfDay: draft.timeOfDay } : {}),
        ...(draft.agentId ? { agentId: draft.agentId } : {}),
        ...(!draft.runAt && draft.presetId === 'now' ? { startNow: true as const } : {}),
    };
}

/**
 * Turn the composer state into the POST /api/cowork body.
 * Returns null when the schedule is not resolvable.
 *
 * "Run now" on a repeating item schedules the NEXT occurrence and asks the
 * server to fire the first run immediately (`startNow`), so the person gets a
 * result straight away without the series drifting an interval late.
 */
export function buildCoworkPayload(
    draft: CoworkDraft,
    { now = new Date(), timezone }: { now?: Date; timezone?: string } = {},
): CoworkPayload | null {
    const nextRun = firstRun(draft, now);
    if (!nextRun) return null;
    return {
        title: String(draft.title || '').trim(),
        prompt: String(draft.prompt || '').trim(),
        nextRunAt: nextRun.toISOString(),
        repeatInterval: draft.repeatInterval || null,
        modelTier: draft.modelTier || 'auto',
        timezone: timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        ...optionalFields(draft),
    };
}
