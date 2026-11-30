import { useEffect } from 'react';
import { isNextcloudEmbed } from '@/utils/helpers';
import { navigate } from './history';

/**
 * Links to a place inside Bee Flow move the address, they do not load a page.
 *
 * A plain `<a href="/app/…">` asks the browser for that address. On its own site that only costs a reload; inside
 * Nextcloud the app runs in a frame on Nextcloud's address, where `/app/…` is a page Nextcloud does not have, so the
 * link ended on Nextcloud's "Page not found". One listener for the signed-in app turns every such click into a move
 * of the in-house router: a link written as a link keeps working (copy the address, open in a new tab) and no screen
 * has to remember to wire its own handler.
 */

type ParentPage = Pick<Location, 'origin' | 'pathname'>;

/** The in-app address a link points at, or null when the link is the browser's (another site, a download). */
export function inAppAddress(anchor: HTMLAnchorElement, base: string = document.baseURI): string | null {
    if (anchor.hasAttribute('download')) return null;
    const raw = anchor.getAttribute('href');
    if (!raw) return null;
    let url: URL;
    try { url = new URL(raw, base); } catch { return null; }
    if (url.origin !== new URL(base).origin) return null;
    if (url.pathname !== '/app' && !url.pathname.startsWith('/app/')) return null;
    return url.pathname + url.search + url.hash;
}

/**
 * The Nextcloud page that opens Bee Flow on `to` (the connector reads `?path=` and hands it to the frame), for a new
 * tab from inside the frame. Null outside a Nextcloud page.
 */
export function embedPageAddress(to: string, parent: ParentPage | null): string | null {
    if (!parent || !parent.pathname.includes('/embedded/')) return null;
    // The connector accepts a path and its query, no fragment.
    return `${parent.origin}${parent.pathname}?path=${encodeURIComponent(to.split('#')[0])}`;
}

function parentPage(): ParentPage | null {
    try {
        return window.parent === window ? null : window.parent.location;
    } catch {
        // A frame on another site may not read its parent.
        return null;
    }
}

/** Where a new tab on `to` goes: the Nextcloud page inside Nextcloud, else the address itself. */
export function newTabAddress(to: string): string {
    return (isNextcloudEmbed() ? embedPageAddress(to, parentPage()) : null) ?? to;
}

function isPlainClick(ev: MouseEvent): boolean {
    return ev.button === 0 && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey;
}

/** One click on the page: a plain click on an in-app link moves the router; a new tab inside Nextcloud opens its page. */
export function handleLinkClick(ev: MouseEvent): void {
    if (ev.defaultPrevented || ev.button !== 0) return;
    const anchor = ev.target instanceof Element ? ev.target.closest<HTMLAnchorElement>('a[href]') : null;
    if (!anchor) return;
    const to = inAppAddress(anchor);
    if (!to) return;
    const sameTab = isPlainClick(ev) && (!anchor.target || anchor.target === '_self');
    if (sameTab) {
        ev.preventDefault();
        navigate(to);
        return;
    }
    const page = newTabAddress(to);
    if (page === to) return;
    ev.preventDefault();
    window.open(page, '_blank', 'noopener');
}

let mounts = 0;

/** Mounted by the signed-in app's route hook; however many read the route, the page has one listener. */
export function useInAppLinks(): void {
    useEffect(() => {
        if (mounts++ === 0) document.addEventListener('click', handleLinkClick);
        return () => { if (--mounts === 0) document.removeEventListener('click', handleLinkClick); };
    }, []);
}
