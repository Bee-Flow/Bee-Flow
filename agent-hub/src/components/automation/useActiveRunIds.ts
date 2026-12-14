import { useEffect, useState } from 'react';
import type useAutomationApi from '@/hooks/useAutomationApi';
import { subscribeRunEvents } from '@/components/admin/Studio/Executions/useRunStream';
import { logger } from '@/utils/logger';

type Api = ReturnType<typeof useAutomationApi>;
type ActivityApi = Pick<Api, 'getActiveRuns'> & Partial<Pick<Api, 'streamRuns'>>;
interface Entry { automationId: string; status?: string }

const ACTIVE_MS = 5000;
const RECONCILE_MS = 45_000;
const BURST_MS = 300;

function executing(entry: Entry) {
    return entry.automationId && (!entry.status || entry.status === 'running' || entry.status === 'queued');
}

function watchActivity(api: ActivityApi, changed: (ids: Set<string>) => void, refresh: () => Promise<void>) {
    let alive = true;
    let live = false;
    let pending = false;
    let incoming = false;
    let reload = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let previous: Set<string> | undefined;

    const schedule = (ms: number) => {
        clearTimeout(timer);
        if (alive && document.visibilityState !== 'hidden') timer = setTimeout(read, ms);
    };
    const snapshot = (entries: Entry[], updateSummary: boolean) => {
        const current = new Set(entries.filter(executing).map(entry => entry.automationId));
        const finished = previous && [...previous].some(id => !current.has(id));
        if (finished || previous?.size !== current.size) {
            previous = current;
            changed(current);
        }
        if (finished || updateSummary) void refresh();
    };
    function interval() {
        // Reconcile even a quiet open stream. A different server may have
        // processed the run. Spread returning tabs over the next five seconds.
        return live && !reload && !previous?.size ? RECONCILE_MS + Math.floor(performance.timeOrigin % ACTIVE_MS) : ACTIVE_MS;
    }
    async function read() {
        if (!alive || document.visibilityState === 'hidden') return;
        if (pending) { incoming = true; return; }
        pending = true;
        incoming = false;
        // A finish received during this read belongs to the NEXT snapshot.
        const updateSummary = reload;
        reload = false;
        try {
            const data = await api.getActiveRuns<{ active?: Entry[] }>();
            if (alive && Array.isArray(data?.active)) snapshot(data.active, updateSummary);
            else reload ||= updateSummary;
        } catch (err) {
            reload ||= updateSummary;
            logger.debug('Unable to check active automation runs', err);
        } finally {
            pending = false;
            schedule(incoming ? BURST_MS : interval());
        }
    }
    function queue(summary: boolean) {
        if (!alive || document.visibilityState === 'hidden') return;
        if (summary) reload = true;
        if (incoming) return;
        incoming = true;
        if (!pending) schedule(BURST_MS);
    }

    // Listen before the first snapshot. A start and finish inside one
    // interval must still update the result, even if /active never saw it.
    const unsubscribe = api.streamRuns && subscribeRunEvents(api.streamRuns, null, {
        emit(type) {
            if (type.startsWith('run.')) queue(type !== 'run.started');
        },
        report(state) {
            live = state === 'live';
            if (!pending && !incoming) schedule(interval());
        },
        resume: () => queue(true),
    });
    const visible = () => {
        clearTimeout(timer);
        if (document.visibilityState !== 'hidden') void read();
    };
    queueMicrotask(() => { void read(); });
    document.addEventListener('visibilitychange', visible);
    return () => {
        alive = false;
        unsubscribe?.();
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', visible);
    };
}

/** Running and queued runs pulse. Paused forms and approvals have their own waiting status. */
export function useActiveRunIds(automationApi: ActivityApi, refresh: () => Promise<void>, enabled = true): Set<string> {
    const [activeRunIds, setActiveRunIds] = useState(() => new Set<string>());
    useEffect(() => {
        if (enabled) return watchActivity(automationApi, setActiveRunIds, refresh);
    }, [automationApi, refresh, enabled]);
    return activeRunIds;
}
