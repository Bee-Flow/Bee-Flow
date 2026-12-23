import { useEffect, useLayoutEffect, useRef } from 'react';
import { render, type VNode } from 'vue';

/**
 * One renderer per DOM subtree. The caller supplies an empty, persistent host.
 * Patch before focus/scroll effects, including when a callback alone changed.
 */
export function useVueView(view: () => VNode) {
    const host = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (host.current) render(view(), host.current);
    });
    useEffect(() => {
        const node = host.current;
        return () => {
            // Suspense and Strict Mode can disconnect effects without removing
            // the host. Destroying those slots would discard unsaved drafts.
            if (node && !node.isConnected) render(null, node);
        };
    }, []);
    return host;
}
