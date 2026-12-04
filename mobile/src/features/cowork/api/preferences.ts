/**
 * Cowork preferences, only ever about the signed-in person: the morning e-mail with what needs them
 * (GET/PUT /api/cowork/daily-mail, server routes/coworkDailyMailRoutes.js) and "Suggest an assignment when I repeat a
 * question" (GET/PUT /api/cowork/habits, routes/coworkHabitRoutes.js; switching it off forgets what was noted).
 */

import { api } from '@/core/api/client';
import { field, shapeOf } from '@/core/api/contract';

export interface DailyMail {
    enabled: boolean;
    timeZone: string;
    /** This Bee Flow can send e-mail at all. */
    available: boolean;
}

export interface Habits {
    on: boolean;
    /** The organisation allows it. */
    allowed: boolean;
}

const readDailyMail: (raw: unknown) => DailyMail = shapeOf({ enabled: field.bool(false), timeZone: field.str('UTC'), available: field.bool(false) });
const readHabits: (raw: unknown) => Habits = shapeOf({ on: field.bool(false), allowed: field.bool(false) });

/** The phone's own time zone: the morning of the e-mail is computed in it. */
export const phoneTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export async function getDailyMail(signal?: AbortSignal): Promise<DailyMail> {
    return readDailyMail(await api.get<unknown>('/api/cowork/daily-mail', { signal }));
}

export async function setDailyMail(enabled: boolean): Promise<DailyMail> {
    return readDailyMail(await api.put<unknown>('/api/cowork/daily-mail', { enabled, timeZone: phoneTimeZone() }));
}

export async function getHabits(signal?: AbortSignal): Promise<Habits> {
    return readHabits(await api.get<unknown>('/api/cowork/habits', { signal }));
}

/** The answer carries only `on`; whether it is allowed did not change by switching it. */
export async function setHabits(on: boolean): Promise<boolean> {
    return field.bool(on)((await api.put<{ on?: unknown }>('/api/cowork/habits', { on }))?.on);
}
