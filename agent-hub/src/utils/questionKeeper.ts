import { logger } from './logger';
import { getCurrentUser, scopedKey } from './scopedStorage';

/** Where a chat keeps the question of a turn that has no stored answer yet. */
export interface QuestionKeeper {
    remember: (text: string, projectId?: string | null) => void;
    forget: () => void;
}

/**
 * The unsent question (utils/unsentQuestion) of a chat that belongs to one place,
 * the panel beside a page or a notebook: kept under that place, for this tab, so
 * it comes back in that panel and never in the field of another chat.
 */
export function placeQuestionKeeper(place: string): QuestionKeeper & { peek: () => string } {
    const withKey = (what: string, act: (key: string) => string | null | void): string => {
        const user = getCurrentUser();
        if (!user) return '';
        try { return act(scopedKey(user, `unsentQuestion:${place}`)) || ''; } catch (err) { logger.debug(`unsent question not ${what} (storage blocked or full)`, err); return ''; }
    };
    return {
        remember: (text) => { if (text.trim()) withKey('kept', (key) => sessionStorage.setItem(key, text.slice(0, 20_000))); },
        forget: () => { withKey('cleared', (key) => sessionStorage.removeItem(key)); },
        peek: () => withKey('read', (key) => sessionStorage.getItem(key)),
    };
}
