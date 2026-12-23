import { isNextcloudEmbed } from './helpers';

const MAIN = '/apps/app_api/embedded/bee_flow/main';
const HUB = /\/(?:apps\/app_api\/proxy\/bee_flow\/index\.html|exapps\/bee_flow\/)$/;
const FILE_IDS = /^[1-9][0-9]{0,18}(?:,[1-9][0-9]{0,18}){0,19}$/;

type Surface =
    | { kind: 'files'; frame: Element; links: string }
    | { kind: 'onespace'; frame: Element; top: Window; compact?: boolean; issuer?: string };

interface Workspace {
    issuer: string;
    active: () => boolean;
    paused?: () => boolean;
    kind: string;
    compact?: boolean;
    ids?: string;
    root?: string;
}

function isChatPath(path: string) {
    const route = path.endsWith('/') ? path.slice(0, -1) : path;
    if (route === '/app') return true;
    if (!route.startsWith('/app/d/')) return false;
    const id = route.slice('/app/d/'.length);
    return /^[a-zA-Z0-9_-]{1,8}$/.test(id)
        || /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id);
}

function validIssuer(issuer: string) {
    const url = new URL(issuer);
    return url.origin === issuer && (url.protocol === 'https:' || issuer === 'http://localhost:8081' || issuer === 'http://127.0.0.1:8081');
}

// The native loader installs this in memory after a successful signed exchange.
// Neither URL parameters nor messages from a framing site are credentials.
function nativeSurface(client: Window, workspace: Workspace): Surface | null {
    const { issuer, ids, root } = workspace;
    if (client === client.parent || issuer === client.location.origin || !workspace.active() || !validIssuer(issuer)) return null;
    const frame = client.document.documentElement;
    if (workspace.kind === 'onespace') {
        if (client.parent === client.top || !isChatPath(client.location.pathname)) return null;
        return { kind: 'onespace', frame, top: client.parent, issuer, compact: workspace.compact === true };
    }
    if (workspace.kind !== 'files' || client.parent !== client.top || typeof root !== 'string'
        || !/^(?:\/[A-Za-z0-9_.-]+)*$/.test(root) || root.includes('..') || !ids) return null;
    return files(frame, issuer + root, ids);
}

function files(frame: Element, root: string, ids: string | null): Surface | null {
    if (!ids || ids.length > 399 || !FILE_IDS.test(ids)) return null;
    const links = [...new Set(ids.split(','))].map(id => root + '/f/' + id).join('\n');
    return links.length <= 8000 ? { kind: 'files', frame, links } : null;
}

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
        const native = (client as Window & { __beeFlowWorkspace?: Workspace }).__beeFlowWorkspace;
        if (native) return nativeSurface(client, native);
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
        return files(frame, root, frame.getAttribute('data-nc-file-ids'));
    } catch {
        // Browser-enforced isolation (for example a cross-origin ancestor).
        return null;
    }
}

// Transport identity is stable across a temporary pause. Permission to
// send or receive still requires resolveNcDraftSurface on every exchange.
export function workspacePanel(): Workspace | undefined {
    if (typeof window === 'undefined') return undefined;
    const surface = (window as Window & { __beeFlowWorkspace?: Workspace }).__beeFlowWorkspace;
    return surface?.kind === 'onespace' ? surface : undefined;
}

export function ncDraftSurface(): Surface | null {
    if (typeof window === 'undefined' || window === window.parent || !isNextcloudEmbed()) return null;
    return resolveNcDraftSurface(window);
}
