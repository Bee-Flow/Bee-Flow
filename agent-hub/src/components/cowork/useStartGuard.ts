import { useEffect, useReducer } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import type { CoworkTriggerPayload } from '@/api/cowork.types';
import type { SchedulePart } from './coworkConfirmModel';

type Start = (SchedulePart & { timezone?: string }) | CoworkTriggerPayload | null;

/** A single wake-up when a reviewed moment passes. Browser timers wrap after about 24 days. */
export function useRefreshAt(at: number | null) {
    const [, refresh] = useReducer((n: number) => n + 1, 0);
    useEffect(() => {
        if (at === null || !Number.isFinite(at) || at <= Date.now()) return;
        let timer: ReturnType<typeof setTimeout>;
        const update = () => {
            const remaining = at - Date.now();
            if (remaining <= 0) refresh();
            else timer = setTimeout(update, Math.min(remaining, 2_000_000_000));
        };
        update();
        return () => clearTimeout(timer);
    }, [at]);
    return refresh;
}

function deadline(start: Start) {
    if (!start || !('nextRunAt' in start) || start.startNow) return null;
    return Date.parse(start.nextRunAt);
}

function clockMatches(at: number, time: string, timeZone?: string) {
    try {
        return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(at) === time;
    } catch { return false; }
}

/** A date can be valid while typing but expire during review, or normalize to a different hour at a DST gap. */
export function startProblem(start: Start, now = Date.now()) {
    const at = deadline(start);
    if (at === null) return null;
    if (!Number.isFinite(at)) return 'invalid';
    if (start && 'timeOfDay' in start && start.timeOfDay && !clockMatches(at, start.timeOfDay, start.timezone)) return 'invalid';
    return at <= now ? 'past' : null;
}

export function useStartGuard(start: Start) {
    const { t } = useTranslation();
    const refresh = useRefreshAt(deadline(start));
    const problem = startProblem(start);
    const check = () => {
        if (!startProblem(start)) return true;
        refresh();
        return false;
    };
    const warning = problem === 'past' ? t('cowork_home_flow.when.past', 'That moment has passed. Choose a later date or time.')
        : problem === 'invalid' ? t('cowork_guide.invalid_time', 'That time does not exist on this date. Choose a different time.') : null;
    return { warning, check };
}
