import type { QueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { shouldResetCache } from '../utils/identityCache';

/**
 * Unmount the previous session before reusing its query client. Some queries
 * share a key across organisations. Clearing after mounting the next view
 * would let its first render and subscriptions observe the previous data.
 */
export function useIdentityCache(identity: string | null, client: QueryClient): boolean {
    const [active, setActive] = useState(identity);
    const switching = shouldResetCache(active, identity);
    // Initial sign-in and explicit logout have no previous cache to drain.
    if (!switching && active !== identity) setActive(identity);
    useEffect(() => {
        if (!switching) return;
        let current = true;
        const drained = client.cancelQueries();
        client.clear();
        // Cancelled requests may still be unwinding. A second identity change
        // during that interval must never reopen the intermediate session.
        void drained.then(() => {
            if (current) setActive(identity);
        });
        return () => { current = false; };
    }, [client, identity, switching]);
    return !switching;
}
