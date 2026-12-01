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
/** The project a private chat was started in, so the question is offered back inside it. */
const PROJECT_KEY = 'unsentQuestionProject';
const MAX_CHARS = 20_000;

/** The slot of `userId`, or of the registered user. The first render of the app runs before the registered user is set, so a caller that knows the account passes it. */
function slot(userId?: string | null, name = KEY): string | null {
    const user = userId || getCurrentUser();
    return user ? scopedKey(user, name) : null;
}

/** Remember the question of the turn that just started. */
export function rememberUnsentQuestion(text: string, projectId?: string | null): void {
    const key = slot();
    if (!key || !text.trim()) return;
    try {
        sessionStorage.setItem(key, text.slice(0, MAX_CHARS));
        const projectKey = slot(null, PROJECT_KEY) as string;
        if (projectId) sessionStorage.setItem(projectKey, projectId);
        else sessionStorage.removeItem(projectKey);
    } catch (err) { logger.debug('unsent question not kept (storage blocked or full)', err); }
}

/** The turn was answered or stopped: nothing to bring back. */
export function forgetUnsentQuestion(userId?: string | null): void {
    const key = slot(userId);
    if (!key) return;
    try {
        sessionStorage.removeItem(key);
        sessionStorage.removeItem(slot(userId, PROJECT_KEY) as string);
    } catch (err) { logger.debug('unsent question not cleared (storage blocked)', err); }
}

/** The question a turn left behind, or an empty string. Reading does not remove it. */
export function peekUnsentQuestion(userId?: string | null): string {
    const key = slot(userId);
    if (!key) return '';
    try { return sessionStorage.getItem(key) ?? ''; } catch (err) { logger.debug('unsent question not read (storage blocked)', err); return ''; }
}

/** The project the question was asked in, or null. */
export function peekUnsentProject(userId?: string | null): string | null {
    const key = slot(userId, PROJECT_KEY);
    if (!key) return null;
    try { return sessionStorage.getItem(key) || null; } catch (err) { logger.debug('unsent question project not read (storage blocked)', err); return null; }
}
