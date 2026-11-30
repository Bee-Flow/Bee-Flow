// Whether a page asks for the whole width: an open document (its editor, or the document beside a chat). The
// menu then folds to its icon rail, the way ChatGPT's canvas and Claude's artifacts do, and comes back when
// the document is closed (AgentHub: useCollapseForRail). A module store, like useStudioChrome: the editor
// that asks and the shell that obeys are far apart in the tree and neither owns the other. Counted, so two
// askers (a document page and a side panel during a hand-over) do not release each other.

import { useEffect, useSyncExternalStore } from 'react';

let askers = 0;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** True while something on screen asks for the whole width. */
export function useWorkFocused(): boolean {
    return useSyncExternalStore(subscribe, () => askers > 0, () => false);
}

/** Ask for the whole width while `on` holds; released when it stops or the asker unmounts. */
export function useAskForFocus(on: boolean): void {
    useEffect(() => {
        if (!on) return undefined;
        askers += 1;
        emit();
        return () => { askers -= 1; emit(); };
    }, [on]);
}
