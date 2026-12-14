import { useEffect, useState } from 'react';
import type useAutomationApi from '@/hooks/useAutomationApi';
import { logger } from '@/utils/logger';

/**
 * One indicator per automation, even when it has concurrent runs. The poll
 * only supplies ids. Refresh the list when an id leaves so the last outcome
 * and its timestamp stay in sync with the indicator.
 */
export function useActiveRunIds(
    automationApi: Pick<ReturnType<typeof useAutomationApi>, 'getActiveRuns'>,
    refresh: () => Promise<void>,
): Set<string> {
    const [activeRunIds, setActiveRunIds] = useState(() => new Set<string>());
    useEffect(() => {
        let alive = true;
        let pending = false;
        let previous: Set<string> | undefined;
        const tick = async () => {
            // Long requests must be able to finish even on a slow connection.
            if (!alive || pending || document.visibilityState === 'hidden') return;
            pending = true;
            try {
                const r = await automationApi.getActiveRuns<{ active?: Array<{ automationId: string }> }>();
                if (!alive || !Array.isArray(r?.active)) return;
                const current = new Set(r.active.map(run => run.automationId).filter(Boolean));
                const finished = previous && [...previous].some(id => !current.has(id));
                if (!finished && previous?.size === current.size) return;
                previous = current;
                setActiveRunIds(current);
                if (finished) void refresh();
            } catch (err) {
                logger.debug('Unable to check active automation runs', err);
            } finally {
                pending = false;
            }
        };
        queueMicrotask(() => { void tick(); });
        const handle = setInterval(tick, 5000);
        document.addEventListener('visibilitychange', tick);
        return () => {
            alive = false;
            clearInterval(handle);
            document.removeEventListener('visibilitychange', tick);
        };
    }, [automationApi, refresh]);
    return activeRunIds;
}
