import { logger } from './logger';
import { getCurrentUser, scopedKey } from './scopedStorage';

/**
 * The question of a turn that has not been answered yet, kept for this tab.
 *
 * A turn can end without an answer being stored: a reload or a closed page while
 * a privacy question is open, a failed turn. The question was already cleared
 * from the composer, so it would be gone. It is written here when the turn starts,
 * dropped when the turn is answered or stopped, and offered back in the composer
 * the next time the app opens. It sits in sessionStorage, not localStorage: it may
 * hold the very text the Privacy Shield asked about, and it must not outlive the tab.
 */

const KEY = 'unsentQuestion';
const MAX_CHARS = 20_000;

function slot(): string | null {
    const user = getCurrentUser();
    return user ? scopedKey(user, KEY) : null;
}

/** Remember the question of the turn that just started. */
export function rememberUnsentQuestion(text: string): void {
    const key = slot();
    if (!key || !text.trim()) return;
    try { sessionStorage.setItem(key, text.slice(0, MAX_CHARS)); } catch (err) { logger.debug('unsent question not kept (storage blocked or full)', err); }
}

/** The turn was answered or stopped: nothing to bring back. */
export function forgetUnsentQuestion(): void {
    const key = slot();
    if (!key) return;
    try { sessionStorage.removeItem(key); } catch (err) { logger.debug('unsent question not cleared (storage blocked)', err); }
}

/** The question a turn left behind, or an empty string. Reading does not remove it. */
export function peekUnsentQuestion(): string {
    const key = slot();
    if (!key) return '';
    try { return sessionStorage.getItem(key) ?? ''; } catch (err) { logger.debug('unsent question not read (storage blocked)', err); return ''; }
}

/** Signing out: no question of anyone stays behind in this tab. */
export function forgetEveryUnsentQuestion(): void {
    try {
        for (const key of Object.keys(sessionStorage)) if (key.endsWith(KEY)) sessionStorage.removeItem(key);
    } catch (err) { logger.debug('unsent questions not cleared (storage blocked)', err); }
}
