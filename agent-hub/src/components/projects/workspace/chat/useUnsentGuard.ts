import { useEffect } from 'react';

/** Closing or reloading the page while something typed is not sent yet: the browser asks first. */
export function useUnsentGuard(unsent: boolean): void {
    useEffect(() => {
        if (!unsent) return undefined;
        const ask = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
        window.addEventListener('beforeunload', ask);
        return () => window.removeEventListener('beforeunload', ask);
    }, [unsent]);
}
