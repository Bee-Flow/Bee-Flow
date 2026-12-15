import { apiFetch } from './typedRequest';
import type { AutomationApiError } from '@/hooks/useAutomationApi.types2';

const gateway = new Set([408, 502, 503, 504]);
const lookupDelays = [0, 300, 800, 1600];

export function interrupted(error: unknown): boolean {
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
export async function findStart(id: string, startRequestId: string, signal: AbortSignal): Promise<string | null> {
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
