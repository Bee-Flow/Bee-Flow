import { useEffect, useReducer, useState } from 'react';

type Data = Record<string, unknown>;
type Load = (signal: AbortSignal) => Promise<unknown>;
type Result = { catalog: Data | null; catalogError: boolean };

function isCatalog(value: unknown): value is Data {
    return !!value && typeof value === 'object' && 'apps' in value && Array.isArray(value.apps);
}

/**
 * An account can lose or receive an app while another tab is open. Refresh
 * when returning to an older editor. Don't keep offering a stale catalog
 * when the server can no longer confirm access.
 */
export function useBuilderCatalog(load: Load, nonce: number) {
    const [attempt, retryCatalog] = useReducer((n: number) => n + 1, 0);
    const [result, setResult] = useState<Result>({ catalog: null, catalogError: false });
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        let fetching = false;
        let lastRead = 0;
        async function read() {
            fetching = true;
            try {
                const data = await load(signal);
                if (!isCatalog(data)) throw new Error('Incomplete automation catalog');
                if (!signal.aborted) setResult({ catalog: data, catalogError: false });
            } catch {
                if (!signal.aborted) setResult({ catalog: null, catalogError: true });
            } finally {
                lastRead = Date.now();
                fetching = false;
            }
        }
        function refresh() {
            if (!fetching && document.visibilityState === 'visible' && Date.now() - lastRead >= 30_000) void read();
        }
        void read();
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            controller.abort();
            window.removeEventListener('focus', refresh);
            document.removeEventListener('visibilitychange', refresh);
        };
    }, [load, nonce, attempt]);

    return { ...result, retryCatalog };
}
