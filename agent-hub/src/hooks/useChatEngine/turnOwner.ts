import { useCallback, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { detachStream } from '../streamRegistry';
import type { ContentFlusher } from './contentFlusher';

/**
 * Which turn the chat on screen shows. When another chat takes the screen
 * (another agent, another conversation, a new chat), the running turn lets go
 * of it: a stored conversation's answer finishes and is saved in the
 * background (hooks/streamRegistry), one nothing would store is stopped, the
 * composer is free at once, and none of the old turn's events, its end or its
 * error touch the chat now on screen.
 */

/** A turn: `persists` when the server stores it, `detached` once another chat took the screen. */
export interface TurnOwner { detached: boolean; persists: boolean }

interface TurnOwnerRefs {
    abortControllerRef: RefObject<AbortController | null>;
    streamKeyRef: RefObject<string | null>;
    activeFlusherRef: RefObject<ContentFlusher | null>;
    setIsLoading: Dispatch<SetStateAction<boolean>>;
}

export default function useTurnOwner({ abortControllerRef, streamKeyRef, activeFlusherRef, setIsLoading }: TurnOwnerRefs) {
    const activeTurnRef = useRef<TurnOwner | null>(null);

    /** A new turn takes the screen. */
    const claimTurn = useCallback((persists: boolean): TurnOwner => {
        const owner: TurnOwner = { detached: false, persists };
        activeTurnRef.current = owner;
        return owner;
    }, []);

    /** Another chat takes the screen: the running turn lets go of it. */
    const detachTurn = useCallback(() => {
        const owner = activeTurnRef.current;
        if (!owner) return;
        owner.detached = true;
        activeTurnRef.current = null;
        const c = abortControllerRef.current;
        if (c) {
            const key = streamKeyRef.current;
            const kept = key ? detachStream(key, { canDetach: owner.persists }) : false;
            if (!kept) c.abort();
            abortControllerRef.current = null;
        }
        streamKeyRef.current = null;
        activeFlusherRef.current?.cancel();
        activeFlusherRef.current = null;
        setIsLoading(false);
    }, [abortControllerRef, streamKeyRef, activeFlusherRef, setIsLoading]);

    return { claimTurn, detachTurn };
}
