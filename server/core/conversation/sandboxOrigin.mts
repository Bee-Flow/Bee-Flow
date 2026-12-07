/**
 * The two origins of rich visuals in chat, read from the environment: SANDBOX_ORIGIN (the separate host the chat
 * loads its frames from, routes/sandboxFrame.mts) and the web app's own origin (the one page allowed to frame it).
 *
 * No imports on purpose: auth/login/currentUserRoutes.js reads sandboxOrigin() for the client's feature flags, and
 * the web app's typecheck follows that require; it must not pull in express or other server-only packages.
 */

type Env = Record<string, string | undefined>;

/** SANDBOX_ORIGIN as an origin (https, or http on localhost for a dev stack), or null when unset or not an origin. */
export function sandboxOrigin(env: Env = process.env): string | null {
    const raw = (env.SANDBOX_ORIGIN ?? '').trim();
    if (!raw) return null;
    try {
        const url = new URL(raw);
        const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
        if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
        if (url.pathname !== '/' || url.search || url.hash || url.username) return null;
        return url.origin;
    } catch {
        return null;
    }
}

/** The web app's own origin, the one page allowed to frame the sandbox; null when CLIENT_PUBLIC_HOST is unset. */
export function appOrigin(env: Env = process.env): string | null {
    const host = (env.CLIENT_PUBLIC_HOST ?? '').trim();
    if (!host) return null;
    try {
        return new URL(`${env.CLIENT_PROTOCOL || 'https'}://${host}`).origin;
    } catch {
        return null;
    }
}
