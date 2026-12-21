/**
 * App Studio Builder: the save after a call that changed the draft (appStudio/builderTools.js
 * persistDraft). A save that found a newer version (a person, another tab or MCP saved in
 * between) applied the turn's unsaved calls again on it, and the tool result says so to the
 * model; or it stopped: the draft holds the newer version, the editor is shown it, and the turn
 * ends with the reason (appStudio/builderTools/persistence.js).
 */

import { draftEvent } from './draftEvent.mts';
import type { DraftWrapLike } from './draftEvent.mts';
import { rebaseHints } from '../../../appStudio/builderTools/definitionRebase.mts';

/** What persistDraft answers (persistence.js PersistResult). */
export interface PersistResult { error?: string; stopped?: true; [key: string]: unknown }

export interface SaveTurn { persistBroken: boolean }

export interface SaveCtx<D extends DraftWrapLike> {
    send: (event: string, data: unknown) => void;
    sendError: (code: string, message: string) => void;
    draftWrap: D;
}

/** Whether the save landed; when it did not, the reason the user was sent. */
export type SaveAfterCallOutcome = { saved: true } | { saved: false; error: string };

/** Save the draft. */
export async function saveAfterCall<D extends DraftWrapLike>(
    turn: SaveTurn,
    toolResult: unknown,
    ctx: SaveCtx<D>,
    persistDraft: (draftWrap: D) => Promise<PersistResult>,
): Promise<SaveAfterCallOutcome> {
    const { send, sendError, draftWrap } = ctx;
    const persisted = await persistDraft(draftWrap);
    if (persisted.staged) return { saved: true };
    if (persisted.error) {
        sendError('save_conflict', persisted.error);
        turn.persistBroken = true;
        if (persisted.stopped) send('draft', await draftEvent(draftWrap));
        return { saved: false, error: persisted.error };
    }
    const hints = rebaseHints(persisted);
    if (hints.length && toolResult && typeof toolResult === 'object') {
        const result = toolResult as { _hints?: unknown };
        result._hints = [...(Array.isArray(result._hints) ? result._hints : []), ...hints];
    }
    send('draft', await draftEvent(draftWrap));
    return { saved: true };
}
