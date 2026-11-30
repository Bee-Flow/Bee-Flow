import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { embedPageAddress, handleLinkClick, inAppAddress } from './inAppLinks';

/**
 * A link to a place inside Bee Flow moves the address without a page load. Inside Nextcloud a page load of `/app/…`
 * is Nextcloud's "Page not found": opening an app from its card ended there.
 */

function link(href: string, attrs: Record<string, string> = {}): HTMLAnchorElement {
    const a = document.createElement('a');
    a.setAttribute('href', href);
    for (const [name, value] of Object.entries(attrs)) a.setAttribute(name, value);
    a.innerHTML = '<span>Open</span>';
    document.body.appendChild(a);
    return a;
}

/** Click the text inside the link, as a person does; returns whether the browser was told to stay. */
function click(a: HTMLAnchorElement, init: MouseEventInit = {}): boolean {
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
    let stayed = false;
    // After the page's own listeners: note the verdict, then keep jsdom from trying to load the address.
    const last = (seen: Event) => { stayed = seen.defaultPrevented; seen.preventDefault(); };
    window.addEventListener('click', last, { once: true });
    a.firstElementChild!.dispatchEvent(ev);
    return stayed;
}

beforeEach(() => {
    window.history.replaceState(null, '', '/app/apps');
    document.addEventListener('click', handleLinkClick);
});

afterEach(() => {
    document.removeEventListener('click', handleLinkClick);
    document.body.innerHTML = '';
});

describe('a link inside Bee Flow', () => {
    it('moves the address without a page load', () => {
        const stayed = click(link('/app/apps/app-1'));
        expect(stayed).toBe(true);
        expect(window.location.pathname).toBe('/app/apps/app-1');
    });

    it('keeps its query and fragment', () => {
        click(link('/app/settings/integrations?tab=mail#named-connections'));
        expect(window.location.pathname + window.location.search + window.location.hash).toBe('/app/settings/integrations?tab=mail#named-connections');
    });

    it('is left to the browser with Ctrl, in a new tab, or as a download', () => {
        expect(click(link('/app/apps/app-1'), { ctrlKey: true })).toBe(false);
        expect(click(link('/app/apps/app-1', { target: '_blank' }))).toBe(false);
        expect(click(link('/app/apps/app-1', { download: '' }))).toBe(false);
        expect(window.location.pathname).toBe('/app/apps');
    });

    it('is left alone when its own handler already took the click', () => {
        const a = link('/app/studio/automations');
        a.addEventListener('click', (ev) => ev.preventDefault());
        click(a);
        expect(window.location.pathname).toBe('/app/apps');
    });
});

describe('what counts as inside Bee Flow', () => {
    it('is an address under /app on this site', () => {
        expect(inAppAddress(link('/app/projects/p1'))).toBe('/app/projects/p1');
        expect(inAppAddress(link('/app'))).toBe('/app');
        expect(inAppAddress(link('/api/files/1'))).toBeNull();
        expect(inAppAddress(link('/application'))).toBeNull();
        expect(inAppAddress(link('https://example.org/app/projects'))).toBeNull();
        expect(inAppAddress(link('mailto:someone@example.org'))).toBeNull();
    });
});

describe('a new tab from inside Nextcloud', () => {
    const page = { origin: 'https://cloud.example.org', pathname: '/apps/app_api/embedded/bee_flow/main' };

    it('opens the Nextcloud page on that screen', () => {
        expect(embedPageAddress('/app/settings/integrations#named-connections', page))
            .toBe('https://cloud.example.org/apps/app_api/embedded/bee_flow/main?path=%2Fapp%2Fsettings%2Fintegrations');
    });

    it('is the address itself outside a Nextcloud page', () => {
        expect(embedPageAddress('/app/apps', null)).toBeNull();
        expect(embedPageAddress('/app/apps', { origin: 'https://bee.example.org', pathname: '/app/apps' })).toBeNull();
    });
});
