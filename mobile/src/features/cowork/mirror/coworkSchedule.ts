// GENERATED from agent-hub/src/components/cowork/coworkSchedule.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * Pure scheduling helpers for Cowork.
 *
 * Cowork's "When" picker is deliberately preset-first (Now / In an hour /
 * Tonight / Tomorrow / Next Monday / pick a moment) instead of the two bare
 * date+time inputs the old prompt-task editor had — the preset is what people
 * actually mean, and the raw inputs stay available behind "Pick a moment".
 *
 * `advanceByRepeat` mirrors aiTaskStore.advanceNextRun on the server so the
 * client can compute the *next* occurrence for a "start now + repeat" item
 * without a round-trip, and both sides agree on what "weekly" means.
 */

import { midSentence, momentInSentence, momentWords } from './coworkFormat';
import { interpolate } from './interpolate';
import type { TranslateFn } from '@/core/i18n';
import type { CoworkItem, CoworkPayload, RepeatOption, WhenPreset, WhenPresetId } from '@/features/cowork/model/webTypes';

interface ResolveWhenOptions {
    now?: Date;
    date?: string;
    time?: string;
}

interface BuildPayloadInput {
    title?: string | null;
    prompt?: string | null;
    presetId: string;
    date?: string;
    time?: string;
    repeatInterval?: string | null;
    modelTier?: string | null;
    agentId?: string | null;
    daysOfWeek?: string[] | null;
    timeOfDay?: string | null;
    enabledApps?: string[] | null;
}

/**
 * The presets. Each row carries its OWN translation key beside the English —
 * this module is pure (no hook, no `t` in scope), so the key has to travel as
 * data and the rendering component resolves it. `label`/`hint` stay the English
 * fallback so a caller without a `t` still prints something readable.
 *
 * The `hint` on tonight/tomorrow/next_week is a wall-clock time, not copy —
 * nothing to translate, so it carries no key.
 */
export const WHEN_PRESETS: WhenPreset[] = [
    { id: 'now', labelKey: 'cowork.when.preset_now', label: 'Run now', hintKey: 'cowork.when.preset_now_hint', hint: 'Starts the moment you send it' },
    { id: 'in_1h', labelKey: 'cowork.when.preset_in_1h', label: 'In an hour', hint: null },
    { id: 'tonight', labelKey: 'cowork.when.preset_tonight', label: 'Tonight', hint: '18:00' },
    { id: 'tomorrow', labelKey: 'cowork.when.preset_tomorrow', label: 'Tomorrow morning', hint: '09:00' },
    { id: 'next_week', labelKey: 'cowork.when.preset_next_week', label: 'Next Monday', hint: '09:00' },
    { id: 'custom', labelKey: 'cowork.when.preset_custom', label: 'Pick a moment…', hint: null },
];

// The full server VALID_REPEAT_INTERVALS set, in order. It has to be complete:
// the API, the `set_cowork` tool and the AI composer can all produce `hourly`
// or `yearly`, and a value missing from this list has no matching <option>, so
// the edit form's <select> falls back to the first entry and silently rewrites
// the schedule to "Once" the moment anything else is saved.
export const COWORK_REPEAT_OPTIONS: RepeatOption[] = [
    { value: '', labelKey: 'cowork.repeat.once', label: 'Once' },
    { value: 'hourly', labelKey: 'cowork.repeat.hourly', label: 'Every hour' },
    { value: 'daily', labelKey: 'cowork.repeat.daily', label: 'Every day' },
    { value: 'weekdays', labelKey: 'cowork.repeat.weekdays', label: 'Every weekday' },
    { value: 'weekly', labelKey: 'cowork.repeat.weekly', label: 'Every week' },
    { value: 'biweekly', labelKey: 'cowork.repeat.biweekly', label: 'Every 2 weeks' },
    { value: 'monthly', labelKey: 'cowork.repeat.monthly', label: 'Every month' },
    { value: 'quarterly', labelKey: 'cowork.repeat.quarterly', label: 'Every quarter' },
    { value: 'yearly', labelKey: 'cowork.repeat.yearly', label: 'Every year' },
];

/**
 * The label for a repeat interval. `t` is OPTIONAL and second on purpose: the
 * detail and the row already call `repeatLabel(value)` and must keep working
 * unchanged, and an interval the list does not know is still echoed raw (that
 * value is data from the server, not copy — see the "printed raw" pin).
 */
export function repeatLabel(value: string, t?: TranslateFn | null): string;
export function repeatLabel(value: string | null | undefined, t?: TranslateFn | null): string | null | undefined;
export function repeatLabel(value: string | null | undefined, t: TranslateFn | null = null): string | null | undefined {
    const opt = COWORK_REPEAT_OPTIONS.find(o => o.value === (value || ''));
    if (!opt) return value;
    return typeof t === 'function' ? t(opt.labelKey, opt.label) : opt.label;
}

/**
 * The weekdays of a spec in the reader's own locale, in week order (never the order the array arrived in), by their
 * full names: "Monday and Tuesday". Noon on the anchor dates, so a DST jump at midnight names no wrong day.
 */
function dayNames(days: readonly string[], locale?: string): string {
    const set = new Set(days.map(d => String(d).toLowerCase().slice(0, 3)));
    const picked = WEEK_DAYS.map((tok, i) => (set.has(tok) ? new Date(2024, 0, 8 + i, 12) : null)).filter((d): d is Date => d !== null);
    const long = new Intl.DateTimeFormat(locale, { weekday: 'long' });
    return new Intl.ListFormat(locale, { type: 'conjunction' }).format(picked.map(d => long.format(d)));
}

/** The days a weekly item runs on: its own list, or the weekday of its next run for a plain "every week". */
function runDays(item: Pick<CoworkItem, 'repeatInterval' | 'daysOfWeek' | 'nextRunAt' | 'timezone'>): string[] | null {
    if (Array.isArray(item.daysOfWeek) && item.daysOfWeek.length > 0) return item.daysOfWeek;
    if ((item.repeatInterval === 'weekly' || item.repeatInterval === 'biweekly') && item.nextRunAt) {
        const next = new Date(item.nextRunAt);
        if (Number.isNaN(next.getTime())) return null;
        try {
            const day = new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: item.timezone || undefined }).format(next);
            return [day.toLowerCase()];
        } catch {
            // Older tasks can name an unknown zone. Fall back to the local clock as clockWords does.
            return [DOW_TOKENS[next.getDay()] as string];
        }
    }
    return null;
}

/**
 * How a repeating item runs, in one line with its day and time: "Every Tuesday 06:30", "Every Tuesday and Thursday 06:30",
 * "Every 2 weeks on Monday", "Every day 08:00". Shared by the list row (./CoworkRow.tsx) and the detail (./CoworkBrief.tsx).
 * A weekday list wins over the interval, as on the server (aiTaskStore.advanceNextRun): those days, every week.
 */
export function cadenceLine(item: Pick<CoworkItem, 'repeatInterval' | 'daysOfWeek' | 'nextRunAt' | 'timeOfDay' | 'timezone'>, t: TranslateFn, locale?: string): string {
    const days = runDays(item);
    let label: string;
    if (days && item.repeatInterval === 'biweekly') {
        label = t('cowork.repeat.biweekly_on', 'Every 2 weeks on {days}', { days: dayNames(days, locale || undefined) });
    } else if (days) {
        label = t('cowork.repeat.every_day_name', 'Every {day}', { day: dayNames(days, locale || undefined) });
    } else {
        label = repeatLabel(item.repeatInterval, t) || '';
    }
    return item.timeOfDay ? `${label} ${item.timeOfDay}` : label;
}

/** `YYYY-MM-DD` in local time — the value shape an <input type="date"> wants. */
export function toDateInput(d: Date): string {
    return d.toLocaleDateString('sv-SE');
}

/** `HH:MM` in local time — the value shape an <input type="time"> wants. */
export function toTimeInput(d: Date): string {
    return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function atLocalTime(base: Date, hour: number, minute: number): Date {
    const d = new Date(base);
    d.setHours(hour, minute, 0, 0);
    return d;
}

/**
 * Resolve a preset (+ optional custom date/time) to a concrete Date.
 * Returns null when 'custom' is picked but the inputs aren't filled in yet.
 */
export function resolveWhen(presetId: Exclude<WhenPresetId, 'custom'>, opts?: ResolveWhenOptions): Date;
export function resolveWhen(presetId: string, opts?: ResolveWhenOptions): Date | null;
export function resolveWhen(presetId: string, { now = new Date(), date = '', time = '' }: ResolveWhenOptions = {}): Date | null {
    switch (presetId) {
        case 'now':
            return new Date(now);
        case 'in_1h':
            return new Date(now.getTime() + 60 * 60 * 1000);
        case 'tonight': {
            const tonight = atLocalTime(now, 18, 0);
            // Already past 18:00 → the user means tomorrow evening.
            if (tonight <= now) tonight.setDate(tonight.getDate() + 1);
            return tonight;
        }
        case 'tomorrow': {
            const d = atLocalTime(now, 9, 0);
            d.setDate(d.getDate() + 1);
            return d;
        }
        case 'next_week': {
            const d = atLocalTime(now, 9, 0);
            // 1 = Monday. Always lands on the *coming* Monday, never today.
            const delta = ((1 - d.getDay()) + 7) % 7 || 7;
            d.setDate(d.getDate() + delta);
            return d;
        }
        case 'custom': {
            if (!date || !time) return null;
            const d = new Date(`${date}T${time}`);
            return Number.isNaN(d.getTime()) ? null : d;
        }
        default:
            return null;
    }
}

export const WORK_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
export const WEEK_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const DOW_TOKENS: string[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** `from` moved one day at a time until it lands on a permitted weekday. */
function nextPermittedDay(from: Date, daysOfWeek: unknown[], alternating: boolean): Date | null {
    const d = new Date(from);
    const allowed = new Set(daysOfWeek.map(day => String(day).toLowerCase().slice(0, 3)));
    for (let i = 0; i < 7; i += 1) {
        d.setDate(d.getDate() + 1);
        if (allowed.has(DOW_TOKENS[d.getDay()] as string)) {
            if (alternating && i + 1 + (from.getDay() + 6) % 7 >= 7) d.setDate(d.getDate() + 7);
            return d;
        }
    }
    return null;
}

/**
 * Next occurrence after `from` for a repeat interval. Mirrors the server's
 * aiTaskStore.advanceNextRun. Returns null for a non-repeating interval.
 */
export function advanceByRepeat(from: Date | string | number, interval: string | null | undefined, daysOfWeek: unknown[] | null = null): Date | null {
    const d = new Date(from);
    if (Number.isNaN(d.getTime())) return null;
    // Day-of-week mode, as on the server: it wins over the interval, and it
    // repeats without one.
    if (Array.isArray(daysOfWeek) && daysOfWeek.length > 0) return nextPermittedDay(d, daysOfWeek, interval === 'biweekly');
    switch (interval) {
        case 'hourly': d.setTime(d.getTime() + 3_600_000); break;
        case 'daily': d.setDate(d.getDate() + 1); break;
        case 'weekdays':
            do { d.setDate(d.getDate() + 1); }
            while (d.getDay() === 0 || d.getDay() === 6);
            break;
        case 'weekly': d.setDate(d.getDate() + 7); break;
        case 'biweekly': d.setDate(d.getDate() + 14); break;
        case 'monthly': d.setMonth(d.getMonth() + 1); break;
        case 'quarterly': d.setMonth(d.getMonth() + 3); break;
        case 'yearly': d.setFullYear(d.getFullYear() + 1); break;
        default: return null;
    }
    return d;
}

function localDay(fromDate: string | undefined, now: Date) {
    if (!fromDate) return now;
    const start = resolveWhen('custom', { date: fromDate, time: '12:00' });
    return start && toDateInput(start) === fromDate ? start : null;
}

/** Without a start date take the next future match. With one take the first matching day from that
 * local date, including the date itself. Callers must reject expired times instead of moving a dated request. */
export function nextOccurrence(timeOfDay: unknown, daysOfWeek: unknown[] | null = null, { now = new Date(), fromDate }: { now?: Date; fromDate?: string } = {}): Date | null {
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- anchored, fixed length: linear
    if (typeof timeOfDay !== 'string' || !/^([01]\d|2[0-3]):([0-5]\d)$/.test(timeOfDay)) return null;
    const [hh = 0, mm = 0] = timeOfDay.split(':').map(Number);

    const start = localDay(fromDate, now);
    if (!start) return null;
    const allowed = new Set((Array.isArray(daysOfWeek) ? daysOfWeek : []).map(d => String(d).toLowerCase().slice(0, 3)));
    // Include a full week when today's time is already past.
    for (let i = 0; i <= 7; i += 1) {
        const d = new Date(start);
        d.setDate(d.getDate() + i);
        d.setHours(hh, mm, 0, 0);
        if (!fromDate && d <= now) continue;
        if (allowed.size && !allowed.has(DOW_TOKENS[d.getDay()] as string)) continue;
        return d;
    }
    return null;
}

/** `t` when there is one; otherwise the English fallback with its placeholders filled in. */
function say(t: TranslateFn | null | undefined, key: string, fallback: string, params: Record<string, string>): string {
    return typeof t === 'function' ? t(key, fallback, params) : interpolate(fallback, params);
}

/** "Today at 14:30" / "Tomorrow at 09:00" / "12 Sep at 09:00", in the reader's language when `t` is given. */
export function describeMoment(value: Date | string | number | null | undefined, { now = new Date(), t = null }: { now?: Date; t?: TranslateFn | null } = {}): string {
    if (!value) return '—';
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return '—';
    const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (d.toDateString() === now.toDateString()) return say(t, 'cowork.when.moment_today', 'Today at {time}', { time });
    if (d.toDateString() === tomorrow.toDateString()) return say(t, 'cowork.when.moment_tomorrow', 'Tomorrow at {time}', { time });
    const date = d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    return say(t, 'cowork.when.moment_date', '{date} at {time}', { date, time });
}

/**
 * The one-line summary shown on the composer's When chip and in the confirm
 * toast: "Now", "Now, then every week", "Tomorrow at 09:00, every day".
 */
export function describeSchedule({ presetId, runAt, repeatInterval }: { presetId: string; runAt?: Date | string | null; repeatInterval?: string | null }, { now = new Date(), t = null }: { now?: Date; t?: TranslateFn | null } = {}): string {
    const repeat = repeatInterval ? (repeatLabel(repeatInterval, t) as string).toLowerCase() : '';
    if (presetId === 'now') return repeat ? say(t, 'cowork.when.summary_now_then', 'Now, then {repeat}', { repeat }) : say(t, 'cowork.when.chip_now', 'Now', {});
    if (!runAt) return say(t, 'cowork.when.chip_pick', 'Pick a moment', {});
    const moment = describeMoment(runAt, { now, t });
    return repeat ? say(t, 'cowork.when.summary_repeat', '{moment}, {repeat}', { moment, repeat }) : moment;
}

/**
 * Turn the composer state into the POST /api/cowork body.
 * Returns null when the schedule isn't resolvable yet (custom, no inputs).
 *
 * "Run now" on a repeating item schedules the *next* occurrence and asks the
 * server to fire the first run immediately (`startNow`), so the user gets a
 * result straight away without the series drifting an interval late.
 */
export function buildCoworkPayload({
    title, prompt, presetId, date, time, repeatInterval, modelTier, agentId,
    daysOfWeek = null, timeOfDay = null, enabledApps = null,
}: BuildPayloadInput, { now = new Date(), timezone }: { now?: Date; timezone?: string } = {}): CoworkPayload | null {
    const resolved = resolveWhen(presetId, { now, date, time });
    if (!resolved) return null;
    const startNow = presetId === 'now';
    const days = Array.isArray(daysOfWeek) && daysOfWeek.length > 0 ? daysOfWeek : null;
    // "Repeating" includes a days-only spec ("every Monday"), which carries no
    // interval: the server keeps it on the scheduler after the immediate run,
    // so a nextRunAt of "now" would fire it a second time on the next tick.
    const nextRun = startNow && (repeatInterval || days)
        ? advanceByRepeat(resolved, repeatInterval, days)
        : resolved;
    if (!nextRun) return null;
    return {
        title: String(title || '').trim(),
        prompt: String(prompt || '').trim(),
        nextRunAt: nextRun.toISOString(),
        repeatInterval: repeatInterval || null,
        modelTier: modelTier || 'auto',
        timezone: timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        ...(days ? { daysOfWeek: days } : {}),
        ...(timeOfDay ? { timeOfDay } : {}),
        ...(agentId ? { agentId } : {}),
        // Only sent once the user has actually touched the Apps picker. Absent
        // means "no per-item restriction" — the workspace-wide list decides,
        // which is what every cowork did before the picker existed.
        ...(Array.isArray(enabledApps) ? { enabledApps } : {}),
        ...(startNow ? { startNow: true } : {}),
    };
}

/**
 * Derive a title from the brief the user typed. The old editor made "Task
 * name" a separate required field, which is the main reason creating a prompt
 * task felt like paperwork — in Cowork the first line *is* the name.
 */
export function titleFromBrief(text: string | null | undefined, { maxLength = 60 }: { maxLength?: number } = {}): string {
    const firstLine = String(text || '')
        .trim()
        .split('\n')
        .map(l => l.trim())
        .find(Boolean) || '';
    // Strip leading markdown/list noise so "- Send the weekly digest" reads well.
    const cleaned = firstLine.replace(/^[-*#>\s]+/, '').trim();
    if (!cleaned) return 'Untitled cowork';
    if (cleaned.length <= maxLength) return cleaned;
    const cut = cleaned.slice(0, maxLength);
    const lastSpace = cut.lastIndexOf(' ');
    return `${(lastSpace > 20 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

type ScheduleFacts = Pick<CoworkItem, 'repeatInterval' | 'daysOfWeek' | 'nextRunAt' | 'timeOfDay' | 'timezone' | 'triggerKind'> & Partial<Pick<CoworkItem, 'isActive' | 'inactiveReason'>>;

/**
 * When it runs next, on its own clock, in the words of every other planned moment: "Tomorrow, 09:00", with the zone
 * named where that is not the reader's own: "Tue 2 Dec, 09:00 (Europe/Amsterdam)". Null when nothing is planned.
 */
export function nextRunLine(item: Pick<CoworkItem, 'nextRunAt' | 'timezone'>, t: TranslateFn, locale: string, { now = new Date() }: { now?: Date } = {}): string | null {
    const at = item.nextRunAt ? new Date(item.nextRunAt) : null;
    if (!at || Number.isNaN(at.getTime()) || at <= now) return null;
    return clockWords(at, item.timezone, t, locale, now);
}

/** Past and future runs must be shown on the same clock as the schedule. */
export function clockWords(at: Date, timezone: string | null | undefined, t: TranslateFn, locale: string, now: Date): string {
    const own = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const zone = timezone || own;
    if (zone === own) return momentWords(at, t, locale, now);
    const options: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
    try {
        const year = new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: zone });
        if (year.format(at) !== year.format(now)) options.year = 'numeric';
        return `${new Intl.DateTimeFormat(locale, { ...options, timeZone: zone }).format(at)} (${zone})`;
    } catch { return momentWords(at, t, locale, now); }
}

/** Its owner paused it: approving its steps starts nothing, so nothing of when it runs is promised with it. */
export const staysPaused = (item: Pick<ScheduleFacts, 'isActive' | 'inactiveReason'>): boolean => item.isActive === false && item.inactiveReason === 'owner';

/**
 * What approving does, on its button: "Approve and run every weekday 09:00", "Approve and run today, 09:00".
 * Approving runs nothing by itself; the clock does. A task started by an event, or that stays paused, says only Approve.
 */
export function approveLabel(item: ScheduleFacts | null | undefined, t: TranslateFn, locale: string, { now = new Date() }: { now?: Date } = {}): string {
    const plain = t('cowork_task.tested.approve', 'Approve');
    if (!item || staysPaused(item) || (item.triggerKind && item.triggerKind !== 'schedule')) return plain;
    const repeats = !!item.repeatInterval || (Array.isArray(item.daysOfWeek) && item.daysOfWeek.length > 0);
    if (repeats) return t('cowork_task.tested.approve_repeat', 'Approve and run {cadence}', { cadence: midSentence(cadenceLine(item, t, locale)) });
    const next = nextRunLine(item, t, locale, { now });
    if (!next) return plain;
    const own = momentWords(new Date(item.nextRunAt ?? ''), t, locale, now) === next;
    return t('cowork_task.tested.approve_moment', 'Approve and run {moment}', { moment: own ? momentInSentence(new Date(item.nextRunAt ?? ''), t, locale, now) : next });
}
