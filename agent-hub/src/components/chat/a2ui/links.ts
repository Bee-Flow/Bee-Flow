/**
 * The one local side effect an A2UI surface may start: `openUrl`, and only from a click (the core passes
 * `userActivated`). Only http, https and mailto addresses open, in a new tab without an opener or a referrer.
 */
const OPENABLE = new Set(['http:', 'https:', 'mailto:']);

/** The address to open, resolved against this page, or null when it may not be opened. */
export function openableUrl(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const value = raw.trim();
    if (!value) return null;
    try {
        const url = new URL(value, window.location.href);
        return OPENABLE.has(url.protocol) ? url.href : null;
    } catch {
        return null;
    }
}

/** Open an address from an A2UI button. */
export function openA2uiUrl(raw: string): void {
    const url = openableUrl(raw);
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
}
