import { isNextcloudEmbed } from './helpers';

const MAIN = '/apps/app_api/embedded/bee_flow/main';
const HUB = /\/(?:apps\/app_api\/proxy\/bee_flow\/index\.html|exapps\/bee_flow\/)$/;
const FILE_IDS = /^[1-9][0-9]{0,18}(?:,[1-9][0-9]{0,18}){0,19}$/;

type Surface =
    | { kind: 'files'; frame: Element; links: string }
    | { kind: 'onespace'; frame: Element; top: Window; compact?: boolean };

function currentFrame(client: Window): { frame: Element; root: string } | null {
    const page = client.parent;
    const frame = client.frameElement;
    const origin = client.location.origin;
    if (!frame || page === client || origin === 'null' || page.location.origin !== origin) return null;
    const route = page.location.pathname.replace(/\/$/, '');
    if (!route.endsWith(MAIN) || new URLSearchParams(page.location.search).has('path')) return null;
    if (page.document.querySelector('#content > iframe') !== frame) return null;
    const src = new URL(frame.getAttribute('src') || '', origin);
    if (src.origin !== origin || !HUB.test(src.pathname) || src.search) return null;
    return { frame, root: origin + route.slice(0, -MAIN.length) };
}

/**
 * The connector frames the Hub from its AppAPI main entry, for both HaRP and the
 * PHP proxy. The Hub rewrites its own address when it opens a conversation, so
 * identify the original frame, not the current chat URL or a referring site.
 */
export function resolveNcDraftSurface(client: Window): Surface | null {
    try {
        const active = currentFrame(client);
        if (!active) return null;
        const { frame, root } = active;
        const page = client.parent;
        const top = client.top;
        if (top && page !== top && page.parent === top && top.location.origin === client.location.origin
            && page.frameElement?.getAttribute('data-onespace-bee-flow') === 'true') {
            // Only this host owns a persistent source, permission and stop button.
            // A direct Hub tab and the original panel keep their own controls.
            const compact = page.frameElement.getAttribute('data-onespace-bee-ui') === 'compact-v1';
            return { kind: 'onespace', frame, top, compact };
        }
        // Files actions carry numbers only. Internal links do not grant access
        // to the file, and the composer has no reason to fetch its contents.
        const ids = frame.getAttribute('data-nc-file-ids');
        if (!ids || ids.length > 399 || !FILE_IDS.test(ids)) return null;
        const links = [...new Set(ids.split(','))].map(id => root + '/f/' + id).join('\n');
        return links.length <= 8000 ? { kind: 'files', frame, links } : null;
    } catch {
        // Browser-enforced isolation (for example a cross-origin ancestor).
        return null;
    }
}

export function ncDraftSurface(): Surface | null {
    if (typeof window === 'undefined' || window === window.parent || !isNextcloudEmbed()) return null;
    return resolveNcDraftSurface(window);
}
