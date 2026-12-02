import { logger } from './logger';
import { getCurrentUser, scopedKey } from './scopedStorage';

/** Where a chat keeps the question of a turn that has no stored answer yet. */
export interface QuestionKeeper {
    remember: (text: string, projectId?: string | null) => void;
    forget: () => void;
    /**
     * A turn on this question started: until the returned function is called
     * (its stream ended, however), the question is being answered, also by a
     * stream that went on after its panel closed.
     */
    answering?: () => () => void;
}

/** Places with a turn still streaming, and how many. */
const live = new Map<string, number>();

function markAnswering(place: string): () => void {
    live.set(place, (live.get(place) ?? 0) + 1);
    let ended = false;
    return () => {
        if (ended) return;
        ended = true;
        const left = (live.get(place) ?? 1) - 1;
        if (left > 0) live.set(place, left); else live.delete(place);
    };
}

/**
 * The unsent question (utils/unsentQuestion) of a chat that belongs to one place,
 * the panel beside a page or a notebook: kept under that place, for this tab, so
 * it comes back in that panel and never in the field of another chat.
 */
export function placeQuestionKeeper(place: string): QuestionKeeper & { peek: () => string; isAnswering: () => boolean } {
    const withKey = (what: string, act: (key: string) => string | null | void): string => {
        const user = getCurrentUser();
        if (!user) return '';
        try { return act(scopedKey(user, `unsentQuestion:${place}`)) || ''; } catch (err) { logger.debug(`unsent question not ${what} (storage blocked or full)`, err); return ''; }
    };
    return {
        remember: (text) => { if (text.trim()) withKey('kept', (key) => sessionStorage.setItem(key, text.slice(0, 20_000))); },
        forget: () => { withKey('cleared', (key) => sessionStorage.removeItem(key)); },
        answering: () => markAnswering(place),
        isAnswering: () => live.has(place),
        /** Nothing while Bee is still answering it: it is not unsent. */
        peek: () => (live.has(place) ? '' : withKey('read', (key) => sessionStorage.getItem(key))),
    };
}
