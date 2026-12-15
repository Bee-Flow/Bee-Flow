import { logger } from '../../../../utils/logger';
/**
 * Pure helpers for the visual schedule builder.
 *
 * The contract is the same 5-field cron grammar that
 * server/automation/cron.js accepts:
 *   minute hour day-of-month month day-of-week
 *   *    literal    N-M range    N,M list    * /STEP step
 *
 * We only generate strings the server's parser accepts. Anything else
 * the user types — including patterns we can't decompose into a preset —
 * is held in 'custom' mode and round-trips through unchanged.
 */

export type ScheduleMode = 'minute' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'custom';

/** One of the visual builder's presets; which fields are set depends on `mode`. */
export interface SchedulePreset {
    mode: ScheduleMode;
    everyN?: number;
    hour?: number;
    minute?: number;
    days?: number[];
    day?: number;
    cron?: string;
}

/** The app's `t(key, fallback, params)` translator. */
export type CronTranslate = (key: string, fallback: string, params?: Record<string, unknown>) => string;

interface DescribeCronOptions {
    t?: CronTranslate | null;
    tz?: string | null;
}

export const WEEKDAYS = Object.freeze([
    { id: 1, label: 'Mon' },
    { id: 2, label: 'Tue' },
    { id: 3, label: 'Wed' },
    { id: 4, label: 'Thu' },
    { id: 5, label: 'Fri' },
    { id: 6, label: 'Sat' },
    { id: 0, label: 'Sun' },
]);

/**
 * IANA timezone options. Modern browsers expose
 * Intl.supportedValuesOf('timeZone') which returns every TZ the engine
 * knows about. When that's unavailable we fall back to a curated short
 * list so the picker is never empty.
 */
export const TIMEZONE_OPTIONS: string[] = (() => {
    try {
        if (typeof Intl?.supportedValuesOf === 'function') {
            const list = Intl.supportedValuesOf('timeZone');
            if (Array.isArray(list) && list.length > 20) return ['UTC', ...list.filter((tz) => tz !== 'UTC')];
        }
    } catch (err) { logger.debug('fall through', err); }
    return [
        'UTC',
        'Europe/Amsterdam', 'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Europe/Madrid',
        'Europe/Rome', 'Europe/Warsaw', 'Europe/Athens', 'Europe/Istanbul',
        'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
        'America/Sao_Paulo',
        'Asia/Tokyo', 'Asia/Shanghai', 'Asia/Singapore', 'Asia/Kolkata', 'Asia/Dubai',
        'Australia/Sydney',
    ];
})();

/**
 * Try to decompose a cron string into one of our preset modes. Anything
 * that doesn't match falls back to 'custom' so the user can keep
 * editing the raw expression without losing fidelity.
 */
export function presetFromCron(cron: unknown): SchedulePreset {
    if (typeof cron !== 'string') return defaultPreset();
    const trimmed = cron.trim();
    if (!trimmed) return defaultPreset();
    const parts = trimmed.split(/\s+/);
    if (parts.length !== 5) return customPreset(trimmed);
    const [m, h, dom, mon, dow] = parts;

    // Every-N-minutes: */N * * * * (or every minute: * * * * *).
    if (mon === '*' && dom === '*' && dow === '*' && h === '*') {
        if (m === '*') return { mode: 'minute', everyN: 1 };
        const stepMatch = m.match(/^\*\/(\d+)$/);
        if (stepMatch) {
            const n = parseInt(stepMatch[1], 10);
            if (n >= 1 && n <= 59) return { mode: 'minute', everyN: n };
        }
    }

    // Hourly at minute M: M * * * *.
    if (mon === '*' && dom === '*' && dow === '*' && h === '*' && /^\d+$/.test(m)) {
        const mm = parseInt(m, 10);
        if (mm >= 0 && mm <= 59) return { mode: 'hourly', minute: mm };
    }

    // Daily at H:M — M H * * *.
    if (mon === '*' && dom === '*' && dow === '*' && /^\d+$/.test(m) && /^\d+$/.test(h)) {
        const mm = parseInt(m, 10);
        const hh = parseInt(h, 10);
        if (mm >= 0 && mm <= 59 && hh >= 0 && hh <= 23) {
            return { mode: 'daily', hour: hh, minute: mm };
        }
    }

    // An hour or minute out of range (`75 9 * * 1`) is not a preset: the
    // form would clamp it and write another schedule back on mount.
    const timed = /^\d+$/.test(m) && /^\d+$/.test(h) && parseInt(m, 10) <= 59 && parseInt(h, 10) <= 23;

    // Weekly: M H * * D[,D,...]  (DOM is *, DOW is restricted).
    if (mon === '*' && dom === '*' && timed && dow === '1-5') {
        return { mode: 'weekly', hour: Number(h), minute: Number(m), days: [...WEEKDAY_IDS] };
    }
    if (mon === '*' && dom === '*' && timed && /^[0-7](,[0-7])*$/.test(dow)) {
        const days = dow.split(',').map((d: string) => parseInt(d, 10) === 7 ? 0 : parseInt(d, 10));
        return { mode: 'weekly', hour: parseInt(h, 10), minute: parseInt(m, 10), days: [...new Set(days)] };
    }

    // Monthly on day D: M H D * *.
    if (mon === '*' && dow === '*' && timed && /^\d+$/.test(dom)) {
        const d = parseInt(dom, 10);
        if (d >= 1 && d <= 31) {
            return { mode: 'monthly', hour: parseInt(h, 10), minute: parseInt(m, 10), day: d };
        }
    }

    return customPreset(trimmed);
}

function defaultPreset(): SchedulePreset {
    return { mode: 'daily', hour: 9, minute: 0 };
}

function customPreset(cron: string): SchedulePreset {
    return { mode: 'custom', cron };
}

/**
 * Inverse of presetFromCron. Always produces a 5-field cron string the
 * server parser will accept. Defensive defaults so a half-filled form
 * still generates a valid expression.
 */
export function cronFromPreset(preset: SchedulePreset | null | undefined): string {
    if (!preset || typeof preset !== 'object') return '0 9 * * *';
    switch (preset.mode) {
        case 'minute': {
            const n = clampInt(preset.everyN, 1, 59, 1);
            return n === 1 ? '* * * * *' : `*/${n} * * * *`;
        }
        case 'hourly': {
            const m = clampInt(preset.minute, 0, 59, 0);
            return `${m} * * * *`;
        }
        case 'daily': {
            const m = clampInt(preset.minute, 0, 59, 0);
            const h = clampInt(preset.hour, 0, 23, 9);
            return `${m} ${h} * * *`;
        }
        case 'weekly': {
            const m = clampInt(preset.minute, 0, 59, 0);
            const h = clampInt(preset.hour, 0, 23, 9);
            const days = Array.isArray(preset.days) && preset.days.length
                ? Array.from(new Set(preset.days.map((d: number) => clampInt(d, 0, 6, 1)))).sort((a: number, b: number) => a - b)
                : [1];
            return `${m} ${h} * * ${days.join(',')}`;
        }
        case 'monthly': {
            const m = clampInt(preset.minute, 0, 59, 0);
            const h = clampInt(preset.hour, 0, 23, 9);
            const d = clampInt(preset.day, 1, 31, 1);
            return `${m} ${h} ${d} * *`;
        }
        case 'custom':
            return preset.cron ?? '';
        default:
            return '0 9 * * *';
    }
}

/**
 * Short, friendly description of the chosen pattern. Falls back to
 * "Custom schedule" for cron we couldn't decompose. The full
 * authoritative answer comes from the server preview endpoint — this
 * is for instant feedback while the user is still typing.
 *
 * `options.t` translates the sentence (the app's t(key, fallback, params));
 * without it the English fallback is used, so plain-JS callers (list rows,
 * view models) keep working. `options.tz` appends the time zone:
 * "Every weekday at 07:00 · Europe/Amsterdam".
 */
export function describeCron(cron: unknown, { t = null, tz = null }: DescribeCronOptions = {}): string {
    const tr: CronTranslate = (key: string, fallback: string, params?: Record<string, unknown>) => (typeof t === 'function' ? t(key, fallback, params) : fillParams(fallback, params));
    if (typeof cron !== 'string' || !cron.trim()) return tr('automations.schedule.choose', 'Choose when to run');
    const sentence = describeCronSentence(presetFromCron(cron), tr);
    return tz ? tr('automations.schedule.with_tz', '{sentence} · {tz}', { sentence, tz }) : sentence;
}

const WEEKDAY_IDS: number[] = [1, 2, 3, 4, 5];

function describeCronSentence(preset: SchedulePreset, tr: CronTranslate): string {
    const time = () => `${pad2(preset.hour)}:${pad2(preset.minute)}`;
    switch (preset.mode) {
        case 'minute':
            return preset.everyN === 1
                ? tr('automations.schedule.every_minute', 'Every minute')
                : tr('automations.schedule.every_n_minutes', 'Every {n} minutes', { n: preset.everyN });
        case 'hourly':
            return preset.minute === 0
                ? tr('automations.schedule.every_hour', 'Every hour, on the hour')
                : tr('automations.schedule.every_hour_at', 'Every hour at :{minute}', { minute: pad2(preset.minute) });
        case 'daily':
            return tr('automations.schedule.every_day_at', 'Every day at {time}', { time: time() });
        case 'weekly': {
            if (isWeekdaySchedule(preset)) {
                return tr('automations.schedule.every_weekday_at', 'Every weekday at {time}', { time: time() });
            }
            const labels = (preset.days as number[])
                .map((d: number) => WEEKDAYS.find((w: { id: number; label: string }) => w.id === d))
                .map((w: { id: number; label: string } | undefined) => (w ? tr(`automations.schedule.day_${w.label.toLowerCase()}`, w.label) : ''))
                .filter(Boolean)
                .join(', ');
            return tr('automations.schedule.weekly_on', 'Weekly on {days} at {time}', { days: labels, time: time() });
        }
        case 'monthly':
            return tr('automations.schedule.monthly_on', 'Monthly on day {day} at {time}', { day: preset.day, time: time() });
        case 'custom':
        default:
            // Never "cron" — see ScheduleBuilder's Advanced field.
            return tr('automations.schedule.custom', 'Custom schedule');
    }
}

function fillParams(text: string, params?: Record<string, unknown>): string {
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, (m: string, k: string) => (params[k] === undefined ? m : String(params[k])));
}

function pad2(n: unknown): string {
    const s = String(n);
    return s.length < 2 ? `0${s}` : s;
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    const i = Math.floor(n);
    if (i < min) return min;
    if (i > max) return max;
    return i;
}

export type Frequency = ScheduleMode | 'weekday' | '';

function isWeekdaySchedule(preset: SchedulePreset) {
    return preset.days?.length === WEEKDAY_IDS.length && WEEKDAY_IDS.every((d) => preset.days?.includes(d));
}

export function frequencyOf(cron: string, preset: SchedulePreset): Frequency {
    if (!cron.trim()) return '';
    return isWeekdaySchedule(preset) ? 'weekday' : preset.mode;
}

/** Only called on a deliberate selection. Never generate a time when opening an editor. */
export function scheduleFor(mode: string, prev: SchedulePreset): SchedulePreset {
    const time = { hour: prev.hour ?? 9, minute: prev.minute ?? 0 };
    switch (mode) {
        case 'minute': return { mode, everyN: prev.everyN ?? 5 };
        case 'hourly': return { mode, minute: time.minute };
        case 'daily': return { mode, ...time };
        case 'weekday': return { mode: 'weekly', ...time, days: [...WEEKDAY_IDS] };
        case 'weekly': return { mode, ...time, days: [1] };
        case 'monthly': return { mode, ...time, day: prev.day ?? 1 };
        default: return prev;
    }
}

export function withDayToggled(preset: SchedulePreset, id: number): SchedulePreset {
    const selected = new Set(preset.days ?? WEEKDAYS.map((d) => d.id));
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    if (!selected.size) return preset;
    const time = { hour: preset.hour, minute: preset.minute };
    if (selected.size === 7) return { mode: 'daily', ...time };
    return { mode: 'weekly', ...time, days: [...selected] };
}
