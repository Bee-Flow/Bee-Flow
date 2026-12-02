// The focus stays in the file panel while a person works in it. Its content changes under the focus: a new version
// draws new pages, a restored version takes the banner with its button away, a preview turns into pages. Whatever
// held the focus is then gone, and the browser drops the focus on <body> (the top of the page for a keyboard user).
// When that happens while the focus was inside, it goes to the panel's heading instead. A press or a focus outside
// the panel lets go: the person moved on.
import { useEffect, useRef, type RefObject } from 'react';

const lost = () => {
    const active = document.activeElement;
    return !active || active === document.body || !active.isConnected;
};

export default function useFocusKept(section: RefObject<HTMLElement | null>, heading: RefObject<HTMLElement | null>): void {
    const inside = useRef(false);
    useEffect(() => {
        const el = section.current;
        if (!el) return undefined;
        const onIn = () => { inside.current = true; };
        const onOut = (e: FocusEvent) => {
            if (e.relatedTarget instanceof Node && !el.contains(e.relatedTarget)) inside.current = false;
        };
        const onDown = (e: Event) => {
            if (!(e.target instanceof Node) || !el.contains(e.target)) inside.current = false;
        };
        const keep = () => { if (inside.current && lost()) heading.current?.focus({ preventScroll: true }); };
        el.addEventListener('focusin', onIn);
        el.addEventListener('focusout', onOut);
        document.addEventListener('pointerdown', onDown, true);
        const watch = typeof MutationObserver === 'undefined' ? null : new MutationObserver(keep);
        watch?.observe(el, { childList: true, subtree: true });
        if (el.contains(document.activeElement)) inside.current = true;
        return () => {
            el.removeEventListener('focusin', onIn);
            el.removeEventListener('focusout', onOut);
            document.removeEventListener('pointerdown', onDown, true);
            watch?.disconnect();
        };
    }, [section, heading]);
}
