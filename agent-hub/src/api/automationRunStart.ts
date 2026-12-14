import { useCallback, useEffect, useRef } from 'react';
import { apiFetch } from './typedRequest';
import { generateMessageId } from '@/utils/messageId';
import { useTranslation } from '@/hooks/useTranslation';
import type { AutomationApiError, RunRespond } from '@/hooks/useAutomationApi.types2';

const gateway = new Set([408, 502, 503, 504]);
const lookupDelays = [0, 300, 800, 1600];
const lookupBudget = 6500;

function interrupted(error: unknown): boolean {
    if (!(error instanceof Error)) return false;
    const { status, code } = error as AutomationApiError;
    if (code === 'run_start_exists') return true;
    if (typeof status === 'number') return gateway.has(status);
    // A transport error or a truncated JSON reply after a successful POST.
    return error instanceof TypeError || error instanceof SyntaxError;
}

function waitForLookup(ms: number, signal: AbortSignal) {
    return new Promise<void>(resolve => {
        const finish = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', finish);
            resolve();
        };
        const timer = setTimeout(finish, ms);
        signal.addEventListener('abort', finish, { once: true });
    });
}

/** Read the receipt of ONE action. Never replay the POST or adopt a nearby run.
 * The first read can beat the INSERT. Stop on access loss or an old server. */
async function findStart(id: string, startRequestId: string, signal: AbortSignal): Promise<string | null> {
    for (const delay of lookupDelays) {
        if (delay && !signal.aborted) await waitForLookup(delay, signal);
        if (signal.aborted) return null;
        try {
            const response = await apiFetch('GET /api/automation/{id}/run-start', {
                params: { id }, query: { startRequestId }, init: { signal, cache: 'no-store' },
            });
            if (!response.ok) {
                if (gateway.has(response.status)) continue;
                return null;
            }
            const receipt = await response.json();
            if (signal.aborted || receipt?.startRequestId !== startRequestId) return null;
            if (typeof receipt.runId === 'string' && receipt.runId) return receipt.runId;
            if (receipt.runId !== null) return null;
        } catch (error) {
            if (!interrupted(error)) return null;
        }
    }
    return null;
}

type Send = <T>(method: string, path: string, body?: unknown) => Promise<T>;

/** The four start actions using the builder's 202 contract. A receipt goes
 * through the same cancellable run tracker as a normal response. */
export function useRunStartPost(send: Send) {
    const { t } = useTranslation();
    const active = useRef(new Set<AbortController>());
    useEffect(() => {
        const pending = active.current;
        return () => { for (const request of pending) request.abort(); };
    }, []);
    return useCallback(async <T>(id: string, path: string, body: { respond?: RunRespond } = {}): Promise<T> => {
        if (body.respond !== 'created') return send<T>('POST', path, body);
        const startRequestId = generateMessageId();
        const request = new AbortController();
        active.current.add(request);
        try {
            return await send<T>('POST', path, { ...body, startRequestId });
        } catch (error) {
            if (request.signal.aborted || !interrupted(error)) throw error;
            const timer = setTimeout(() => request.abort(), lookupBudget);
            try {
                const runId = await findStart(id, startRequestId, request.signal);
                // All respond: 'created' methods accept the same pending response.
                if (runId) return { accepted: true, pending: true, runId } as T;
                throw new Error(t('automation_testing.start.unconfirmed', 'Could not confirm whether the run started. Check run history before trying again.'), { cause: error });
            } finally { clearTimeout(timer); }
        } finally { active.current.delete(request); }
    }, [send, t]);
}
