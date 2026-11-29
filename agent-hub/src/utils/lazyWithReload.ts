import { createElement, lazy as reactLazy, useState, type ComponentType, type ExoticComponent } from 'react';
import { ensureI18nDefaults } from '../hooks/useTranslation';
import { logger } from './logger';

// After a redeploy, browsers that loaded the old index.html still hold
// references to the previous hashed chunk filenames (e.g. WorkspaceNotebook-
// CTWJba6H.js). When React.lazy() finally triggers the import, the file is
// gone from the CDN and the user sees a blank Suspense boundary plus a
// "Failed to fetch dynamically imported module" error in the console.
//
// `lazy` here is a drop-in replacement for React.lazy that:
//   1. retries the import once on the next tick (covers transient network
//      blips that are NOT a redeploy),
//   2. if the retry also fails with a chunk-load error, hard-reloads the
//      page once so the browser pulls the new index.html (with current
//      hashes) and tries again from a clean slate,
//   3. uses sessionStorage to break out of any reload loop — if the same
//      chunk fails twice in a single tab, we re-throw so the error boundary
//      can show a real message instead of reloading forever.
type PropsOf<T> = T extends ComponentType<infer P> ? P : never;

const RELOAD_FLAG = 'beeflow-chunk-reload';

const isChunkLoadError = (err: unknown) => {
    const msg = String((err as { message?: string } | null)?.message || err);
    return /Failed to fetch dynamically imported module|Loading chunk|Loading CSS chunk|Importing a module script failed|error loading dynamically imported module/i.test(msg);
};

/**
 * `lazy`, plus the English i18n catalogue.
 *
 * The EN defaults are no longer in the entry chunk (they were 55% of it —
 * see hooks/useTranslation.jsx). Any lazy surface whose tree calls t()
 * must be imported through THIS variant: it resolves the component chunk
 * and the catalogue together, so no frame can render with a raw translation
 * key. The two fetches run in parallel — this adds latency only if the
 * catalogue is slower than the component chunk, which same-origin never is
 * by more than the difference in file size.
 */
export function lazyWithI18n<T>(importer: () => Promise<{ default: T }>): ExoticComponent<PropsOf<T>>;
export function lazyWithI18n(importer: () => Promise<{ default: ComponentType }>): ExoticComponent {
    return lazy(() => Promise.all([importer(), ensureI18nDefaults()]).then(([m]) => m));
}

export function lazy<T>(importer: () => Promise<{ default: T }>): ExoticComponent<PropsOf<T>>;
export function lazy(importer: () => Promise<{ default: ComponentType }>): ExoticComponent {
    return reactLazy(() => importWithReload(importer));
}

/** A lazy page that can be loaded ahead (`preload`), so its first opening does not wait or flash a fallback. */
export type PreloadableComponent<P> = ComponentType<P> & { preload: () => Promise<unknown> };

/**
 * `lazy`, plus `preload()`: once the chunk is in, the page renders straight away instead of suspending, so a first
 * click on a menu item shows the page at once (Tom, 2026-11-29: the first click flickered, a second one did not).
 * React.lazy suspends on every first render, even of a chunk that is already loaded, because its promise settles a
 * tick later. Each mount decides once which of the two it renders, so a page never remounts halfway.
 */
export function preloadableLazy<P extends object>(importer: () => Promise<{ default: ComponentType<P> }>): PreloadableComponent<P> {
    let loaded: ComponentType<P> | null = null;
    const keep = (mod: { default: ComponentType<P> }) => { loaded ??= mod.default; return mod; };
    // Ahead of time: quietly. A chunk that fails here is simply loaded (with the retry and reload) when it is opened.
    const preload = () => importer().then(keep, (err: unknown) => { logger.debug('preload failed', err); });
    const Lazy = reactLazy(() => importWithReload(importer).then(keep));
    function Preloadable(props: P) {
        const [Direct] = useState(() => loaded);
        return Direct ? createElement(Direct, props) : createElement(Lazy, props);
    }
    return Object.assign(Preloadable, { preload });
}

/**
 * The import behind `lazy`, for a module loaded outside React.lazy (a component that
 * preloads its own chunk): the same retry, reload and loop guard.
 */
export async function importWithReload<M>(importer: () => Promise<M>): Promise<M> {
    try {
        const mod = await importer();
        try { sessionStorage.removeItem(RELOAD_FLAG); } catch (err) { logger.debug('private mode', err); }
        return mod;
    } catch (err) {
        if (!isChunkLoadError(err)) throw err;

        // One in-process retry before reaching for the reload hammer.
        try {
            await new Promise(res => setTimeout(res, 250));
            const mod = await importer();
            try { sessionStorage.removeItem(RELOAD_FLAG); } catch (err) { logger.debug('ignore', err); }
            return mod;
        } catch (retryErr) {
            if (!isChunkLoadError(retryErr)) throw retryErr;

            // Guard against an infinite reload loop on a genuinely broken
            // deploy: if we've already reloaded this tab once, give up.
            let alreadyReloaded = false;
            try { alreadyReloaded = !!sessionStorage.getItem(RELOAD_FLAG); } catch (err) { logger.debug('ignore', err); }
            if (alreadyReloaded) {
                try { sessionStorage.removeItem(RELOAD_FLAG); } catch (err) { logger.debug('ignore', err); }
                throw retryErr;
            }
            try { sessionStorage.setItem(RELOAD_FLAG, String(Date.now())); } catch (err) { logger.debug('ignore', err); }
            if (typeof window !== 'undefined') window.location.reload();
            // Hang the Suspense promise so the user sees the existing
            // fallback (not an error flash) while the reload runs.
            return new Promise<M>(() => {});
        }
    }
}
