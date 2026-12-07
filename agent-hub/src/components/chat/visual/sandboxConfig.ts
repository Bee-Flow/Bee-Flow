/**
 * Where visual frames are drawn. By default in srcdoc frames, which have no network at all. When the operator set
 * SANDBOX_ORIGIN (a separate host, docs/docs/self-hosting/env.md), the server says so at sign-in
 * (`featureFlags.sandboxOrigin`) and frames load the sandbox proxy page there (server/routes/sandboxFrame.mts), which
 * can also give an MCP App the network it declared.
 */
import type { DeclaredNetwork } from './frameDocument';

let origin: string | null = null;

/** An https origin (http only on localhost) other than the page's own, or null. */
function validOrigin(raw: unknown): string | null {
    if (typeof raw !== 'string' || !raw) return null;
    try {
        const url = new URL(raw);
        const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
        if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
        if (url.origin === window.location.origin) return null;
        return url.origin;
    } catch {
        return null;
    }
}

/** Set from the signed-in user's feature flags (authedApp/useAuthSession.ts). */
export function setSandboxOrigin(raw: unknown): void {
    origin = validOrigin(raw);
}

export function sandboxOrigin(): string | null {
    return origin;
}

/** The proxy page's address on the sandbox host, with the declared network as its query. */
export function sandboxFrameUrl(base: string, network: DeclaredNetwork | null): string {
    const url = new URL('/api/sandbox/frame', base);
    if (network?.connectDomains.length) url.searchParams.set('connect', network.connectDomains.join(','));
    if (network?.resourceDomains.length) url.searchParams.set('resource', network.resourceDomains.join(','));
    return url.href;
}
