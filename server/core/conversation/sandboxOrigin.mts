/**
 * Rich visual isolation: the separate sandbox origin and the explicitly trusted origins that may frame it.
 *
 * No imports on purpose: auth/login/currentUserRoutes.js reads sandboxOrigin() for the client's feature flags, and
 * the web app's typecheck follows that require; it must not pull in express or other server-only packages.
 */

type Env = Record<string, string | undefined>;
const MAX_FRAME_ANCESTORS = 16;

function parseOrigin(value: string): URL | null {
    if (value.length > 253 || !/^https?:\/\/(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::\d+)?\/?$/i.test(value)) return null;
    try {
        return new URL(value);
    } catch {
        return null;
    }
}

function loopback(url: URL): boolean {
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1';
}

/** Exact browser origins, supplied by the operator. Every ancestor of the sandbox must be trusted. */
export function sandboxFrameAncestors(env: Env = process.env): string[] {
    const host = (env.CLIENT_PUBLIC_HOST ?? '').trim();
    const app = host ? parseOrigin(`${env.CLIENT_PROTOCOL || 'https'}://${host}`) : null;
    const origins = new Set(app ? [app.origin] : []);
    for (const value of (env.SANDBOX_FRAME_ANCESTORS ?? '').split(',')) {
        const url = parseOrigin(value.trim());
        if (url && (url.protocol === 'https:' || loopback(url))) origins.add(url.origin);
        if (origins.size >= MAX_FRAME_ANCESTORS) break;
    }
    return [...origins];
}

/** The sandbox must have its own hostname. Loopback development can also use separate ports. */
export function sandboxOrigin(env: Env = process.env): string | null {
    const url = parseOrigin((env.SANDBOX_ORIGIN ?? '').trim());
    if (!url || (url.protocol !== 'https:' && !loopback(url))) return null;
    for (const ancestor of sandboxFrameAncestors(env)) {
        if (ancestor === url.origin || (!loopback(url) && new URL(ancestor).hostname === url.hostname)) return null;
    }
    return url.origin;
}
