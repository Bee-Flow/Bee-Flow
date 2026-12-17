import { useEffect, useEffectEvent, useState } from 'react';
import useAutomationApi from '@/hooks/useAutomationApi';
import { logger } from '@/utils/logger';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';

/** An open stream can also be checking history during a server-side gap. */
export type RunStreamState = 'connecting' | 'live' | 'polling' | 'paused';

/** What the polling fallback reads from a recent run. */
interface PolledRun {
    id: string;
    status: string;
    automationId?: string;
    triggerKind?: string | null;
    automationTitle?: string | null;
    automationKind?: string | null;
    startedAt?: string | null;
    durationMs?: number | null;
    mode?: string;
    isTest?: boolean;
}

interface UseRunStreamOptions {
    enabled?: boolean;
    automationId?: string | null;
    onEvent?: (type: string, data: unknown) => void;
    /** Reload the current selection after a gap the server cannot replay. */
    onResume?: () => void;
}

/** The run.* event a polled run whose status moved stands for. */
function polledEvent(r: PolledRun): [type: string, data: unknown] {
    if (r.status === 'running' || r.status === 'queued') {
        return ['run.started', { runId: r.id, automationId: r.automationId, status: r.status, triggerKind: r.triggerKind, title: r.automationTitle, kind: r.automationKind, at: r.startedAt, mode: r.mode, isTest: r.isTest }];
    }
    if (r.status === 'error') {
        return ['run.failed', { runId: r.id, automationId: r.automationId, status: 'error', durationMs: r.durationMs }];
    }
    const type = r.status.startsWith('awaiting_') ? 'run.waiting' : 'run.finished';
    return [type, { runId: r.id, automationId: r.automationId, status: r.status, durationMs: r.durationMs }];
}

type Api = ReturnType<typeof useAutomationApi>;
type Emit = (type: string, data: unknown) => void;
type Report = (state: RunStreamState) => void;

// Redis can reconnect while the browser socket stays healthy. Refresh the
// actual selection, spreading readers out across replicas after an outage.
// The library already checks /active while it is in the polling state.
function watchDelivery(report: Report, resume: () => void, poll: boolean) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let online = true;
    const stop = () => {
        clearTimeout(timer);
        timer = undefined;
    };
    const refresh = () => {
        timer = !online && poll ? setTimeout(refresh, 15_000) : undefined;
        resume();
    };
    return {
        stop,
        update(data: unknown) {
            const live = (data as { live?: boolean } | null)?.live === true;
            if (timer && online === live) return;
            stop();
            online = live;
            // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_insecure_random_generator -- reconnect jitter
            timer = setTimeout(refresh, 500 + Math.random() * 4000);
            report(live ? 'live' : 'polling');
        },
    };
}

function pollRuns(api: Api, automationId: string | null, emit: Emit, report: Report, resume: () => void) {
    let retired = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last: Map<string, string> | null = null;
    const tick = async () => {
        try {
            // Personal history is owner-scoped. A shared editor's test
            // runs as the owner, so only the role-checked workflow history
            // can tell its starter that the test has finished.
            const res = await (automationId
                ? api.listRuns(automationId, { limit: 25 })
                : api.listRecentRuns({ limit: 25, automationId: undefined })) as { runs?: PolledRun[] };
            if (retired) return;
            const runs = res.runs || [];
            report('polling');
            // Seed quietly. Refresh the actual view once to include filtered
            // and older results that a recent-runs sample cannot reconstruct.
            if (!last) resume();
            else for (const r of runs) {
                if (last.get(r.id) !== r.status) emit(...polledEvent(r));
            }
            last = new Map(runs.map(r => [r.id, r.status]));
        } catch (error) {
            if (retired) return;
            report('connecting');
            logger.debug('Will retry loading recent runs', error);
        }
        if (!retired) timer = setTimeout(tick, 5000);
    };
    void tick();
    return () => {
        retired = true;
        if (timer) clearTimeout(timer);
    };
}

// The library reconciles from /active already and never needs a second
// polling loop downloading whole history pages on a network interruption.
export function subscribeRunEvents(streamRuns: Api['streamRuns'], id: string | null, callbacks: {
    emit: Emit;
    report: Report;
    resume: () => void;
}, pollApi?: Api) {
    const { emit, report, resume } = callbacks;
    const delivery = watchDelivery(report, resume, !!pollApi);
    let connection: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopPolling: (() => void) | null = null;
    let failures = 0;
    let gap = document.hidden;

    const stop = () => {
        if (timer) clearTimeout(timer);
        delivery.stop();
        stopPolling?.();
        stopPolling = null;
        const previous = connection;
        connection = null;
        previous?.abort();
    };

    const schedule = () => {
        failures++;
        gap = true;
        if (failures >= 3) {
            // Keep the five-second checks going until a probe actually opens.
            if (!stopPolling) {
                report('polling');
                if (pollApi) stopPolling = pollRuns(pollApi, id, emit, report, resume);
            }
            timer = setTimeout(connect, 60_000);
            return;
        }
        report('connecting');
        // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_insecure_random_generator -- reconnect jitter
        timer = setTimeout(connect, 1000 * 2 ** (failures - 1) * (0.7 + Math.random() * 0.6));
    };

    const connect = async () => {
        if (document.hidden || connection) return;
        const current = new AbortController();
        connection = current;
        const onOpen = () => {
            if (connection !== current) return;
            stopPolling?.();
            stopPolling = null;
            report('live');
            if (gap) resume();
            gap = false;
        };
        const onEvent = (type: string, data: unknown) => {
            if (connection !== current) return;
            if (type === 'runs.delivery') return delivery.update(data);
            failures = 0;
            emit(type, data);
        };
        try {
            await streamRuns({ automationId: id, signal: current.signal, onOpen, onEvent });
        } catch (err) {
            if (connection !== current) return;
            logger.debug('Run updates interrupted', err);
        }
        // Both a rejected request and a stream closed without data count.
        if (connection !== current) return;
        delivery.stop();
        connection = null;
        schedule();
    };

    const visibility = () => {
        stop();
        failures = 0;
        gap = true;
        report(document.hidden ? 'paused' : 'connecting');
        if (!document.hidden) void connect();
    };
    document.addEventListener('visibilitychange', visibility);
    void connect();
    return () => {
        document.removeEventListener('visibilitychange', visibility);
        stop();
    };
}

const startState = (enabled: boolean): RunStreamState => enabled && !document.hidden ? 'connecting' : 'paused';

/** A single subscription per active view. Handler edits never reconnect it. */
export default function useRunStream({ enabled = true, automationId = null, onEvent, onResume }: UseRunStreamOptions) {
    const api = useAutomationApi();
    const [state, setState] = useState<RunStreamState>(() => startState(enabled));
    useAdjustOnChange([enabled, automationId], () => setState(startState(enabled)));
    const emit = useEffectEvent((type: string, data: unknown) => { onEvent?.(type, data); });
    const resume = useEffectEvent(() => { onResume?.(); });
    useEffect(() => {
        if (enabled) return subscribeRunEvents(api.streamRuns, automationId, { emit, report: setState, resume }, api);
    }, [enabled, automationId, api]);
    return { state };
}
