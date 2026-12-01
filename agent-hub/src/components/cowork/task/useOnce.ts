import { useCallback, useRef } from 'react';

/**
 * One press, one request: what is pressed again before the first answer is there does nothing. A button that waits for
 * its own "pending" to be drawn is too late for a double click.
 */
export function useOnce(): (act: () => Promise<unknown>) => void {
    const busy = useRef(false);
    return useCallback((act) => {
        if (busy.current) return;
        busy.current = true;
        const free = () => { busy.current = false; };
        // Whoever asked shows how it ended; here only that it did.
        act().then(free, free);
    }, []);
}
