/** The id of the app's one <main>: the content column next to the sidebar (AgentHub). */
export const MAIN_ID = 'main';
/** Frames a new page is waited for (about a second): it may load before it draws its heading. */
const PAGE_FRAMES = 60;

/**
 * After a page was chosen with the keyboard in the menu: the focus goes to the new page's heading (its <h1> in the
 * <main>), so the next Tab is on the page, not in the menu. A page without a heading gets the <main>; somebody who
 * moved the focus meanwhile keeps it.
 */
export function focusPageHeading(frames = PAGE_FRAMES): void {
    if (typeof document === 'undefined') return;
    const from = document.activeElement;
    const before = document.getElementById(MAIN_ID)?.querySelector('h1') ?? null;
    const attempt = (left: number) => requestAnimationFrame(() => {
        if (document.activeElement !== from && document.activeElement !== document.body) return;
        const main = document.getElementById(MAIN_ID);
        const heading = main?.querySelector<HTMLHeadingElement>('h1') ?? null;
        const fresh = heading && heading !== before ? heading : null;
        const target = fresh ?? (left <= 1 ? heading ?? main : null);
        if (target) {
            if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
            target.focus({ preventScroll: true });
            return;
        }
        if (left > 1) attempt(left - 1);
    });
    attempt(frames);
}
