// Stepping through the pages of a card in the chat (a deck's slides, a PDF's pages) with the keys, and asking for
// the card's content only once someone reaches for it.
import { useEffect, useState, type RefObject } from 'react';

/** Where a key takes the card: the arrows one slide or page, Home and End to either end; null for any other key. */
function slideFor(pressed: string, index: number, count: number): number | null {
    const keys: Record<string, number> = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: count - 1 };
    return Object.hasOwn(keys, pressed) ? keys[pressed] : null;
}

/** Keys pressed with the focus anywhere inside `target` (the whole document when null) step through the slides or pages. */
export function useSlideKeys(target: RefObject<HTMLElement | null> | null, active: boolean, index: number, count: number, onStep: (to: number) => void): void {
    useEffect(() => {
        const el: HTMLElement | Document | null = target ? target.current : document;
        if (!el || !active) return undefined;
        const onKey = (event: Event) => {
            const to = slideFor((event as KeyboardEvent).key, index, count);
            if (to === null) return;
            event.preventDefault();
            onStep(to);
        };
        el.addEventListener('keydown', onKey);
        return () => el.removeEventListener('keydown', onKey);
    });
}

/** Someone reaching for the card (the focus or the pointer comes into it) asks for what it shows. */
export function useReached(ref: RefObject<HTMLElement | null>): boolean {
    const [reached, setReached] = useState(false);
    useEffect(() => {
        const el = ref.current;
        if (!el || reached) return undefined;
        const reach = () => setReached(true);
        el.addEventListener('focusin', reach);
        el.addEventListener('pointerenter', reach);
        return () => { el.removeEventListener('focusin', reach); el.removeEventListener('pointerenter', reach); };
    }, [ref, reached]);
    return reached;
}
