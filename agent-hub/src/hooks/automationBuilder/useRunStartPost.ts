import { useCallback, useEffect, useRef } from 'react';
import { findStart, interrupted } from '@/api/automationRunStart';
import { generateMessageId } from '@/utils/messageId';
import { useTranslation } from '@/hooks/useTranslation';
import type { RunRespond } from '../useAutomationApi.types2';

const lookupBudget = 6500;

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
