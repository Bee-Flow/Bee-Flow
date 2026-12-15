import { useCallback, useLayoutEffect, useRef } from 'react';
import { refreshLocation, registerTraversalGuard, subscribeLocation } from '@/router/history';
import { registerNavigationGuard, type NavigationGuard } from '@/utils/unsavedNavigation';

function entry() {
    return { href: window.location.href, state: window.history.state, key: window.navigation?.currentEntry?.key };
}

/** Keep the original Back/Forward stack on browsers that expose history entry keys. */
function restore(previous: ReturnType<typeof entry>, stillCurrent: () => boolean) {
    const fallback = () => {
        if (stillCurrent()) window.history.pushState(previous.state, '', previous.href);
    };
    if (previous.key && window.navigation?.entries().some(e => e.key === previous.key)) {
        void window.navigation.traverseTo(previous.key).finished?.catch(fallback);
    } else fallback();
}

/**
 * A traversal moves the address before the shell hears about it. Hold the
 * editor open until its save or discard decision, then publish the chosen
 * address once. Only mounted editors intercept browser history.
 */
function watchHistory(leave: NavigationGuard) {
    let previous = entry();
    let sequence = 0;
    const unsubscribe = subscribeLocation(() => {
        previous = entry();
        sequence++;
    });
    const pop = (event: PopStateEvent) => {
        if (window.location.href === previous.href) return true;
        const requested = ++sequence;
        const allowed = leave(window.location.pathname + window.location.search);
        if (allowed === true) return true;
        event.stopImmediatePropagation();
        const stillCurrent = () => requested === sequence;
        const finish = (ok: boolean) => {
            if (!stillCurrent()) return;
            if (ok) refreshLocation();
            else restore(previous, stillCurrent);
        };
        if (allowed === false) finish(false);
        else void allowed.then(finish, () => finish(false));
        return false;
    };
    const unregister = registerTraversalGuard(pop);
    return () => {
        sequence++;
        unregister();
        unsubscribe();
    };
}

/** Local buttons, the global sidebar and browser history share a single decision. */
export default function useEditorNavigationGuard(check: NavigationGuard) {
    const current = useRef(check);
    const pending = useRef(false);
    useLayoutEffect(() => { current.current = check; }, [check]);
    const leave = useCallback<NavigationGuard>(target => {
        if (pending.current) return false;
        const result = current.current(target);
        if (typeof result === 'boolean') return result;
        pending.current = true;
        return result.finally(() => { pending.current = false; });
    }, []);
    useLayoutEffect(() => {
        const unregister = registerNavigationGuard(leave);
        const stop = watchHistory(leave);
        return () => { stop(); unregister(); };
    }, [leave]);
    return leave;
}
