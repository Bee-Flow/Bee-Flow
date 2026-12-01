/**
 * On a page of Cowork the keyboard never starts again at the top because what had the focus is gone: a button that did
 * its work, a page that arrived in place of "Opening…". A button that only waits for its answer gets the focus back once
 * it can be pressed again; else what the page shows now takes it. A reader who clicked beside everything put it away
 * themselves, and what a dialog or a menu does with it is left alone.
 */
import { useEffect, type RefObject } from 'react';

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]';
/** What the page shows now, the most telling first: an opened part, the line above the orb, a step of the form, the tab. */
const NOW = ['[data-view-heading]', '[data-caption]', 'section h2[tabindex]', '[role="tab"][aria-selected="true"]', 'h1'];

const shown = (el: HTMLElement): boolean => el.isConnected && !el.closest('[hidden]');
const take = (el: HTMLElement): void => {
    if (!el.matches(FOCUSABLE)) el.tabIndex = -1;
    el.focus({ preventScroll: true });
};

/** What takes over from an element that is gone; a heading is followed by the heading that came in its place. */
function heirOf(page: HTMLElement, gone: HTMLElement): HTMLElement | undefined {
    const order = gone.tagName === 'H1' ? ['h1'] : NOW;
    return order.flatMap((selector) => [...page.querySelectorAll<HTMLElement>(selector)]).find(shown);
}

export default function useKeepFocus(root: RefObject<HTMLElement | null>, pageId: string | null): void {
    useEffect(() => {
        const page = root.current;
        if (!page || pageId === null) return undefined;
        let last: HTMLElement | null = null;
        const focused = ({ target }: FocusEvent) => { last = target instanceof HTMLElement && page.contains(target) ? target : null; };
        const pressed = ({ target }: Event) => { if (!(target instanceof Element && target.closest(FOCUSABLE))) last = null; };
        const look = () => {
            if (!last || document.activeElement !== document.body || document.querySelector('[aria-modal="true"]')) return;
            if (!shown(last)) { const heir = heirOf(page, last); if (heir) take(heir); return; }
            if (!last.matches(':disabled')) take(last);
        };
        const watch = new MutationObserver(look);
        watch.observe(page, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });
        document.addEventListener('focusin', focused);
        document.addEventListener('pointerdown', pressed);
        return () => {
            watch.disconnect();
            document.removeEventListener('focusin', focused);
            document.removeEventListener('pointerdown', pressed);
        };
    }, [root, pageId]);
}
