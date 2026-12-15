/**
 * A pushed Nextcloud `mail.new` for one subscription (dispatch.js, the
 * Nextcloud fan-out): delivered only when the Mail account is the
 * subscriber's own (ncMailVisibility.mts, asked as them, whoever the actor
 * was and whatever the filter says), and never a message the subscription
 * was already handed (ncMailCursor.mts: the poller may have read it first).
 * A push never advances the poll cursor. Pushed messages can arrive out
 * of order. The shared delivery receipt suppresses a retry or a later poll.
 */
import { alreadyHandedOut } from './ncMailCursor.mts';
import type { NcVisibility, VisibilityMemo } from './ncVisibility.mts';

type Payload = Record<string, unknown>;

export interface MailDeliveryArgs {
    sub: { id?: string, userId: string, lastCursor?: string | null };
    payload: Payload;
    ncVisibility: NcVisibility | null;
    memo: VisibilityMemo;
    log: { info: (...a: unknown[]) => void, warn: (...a: unknown[]) => void };
}

/** The subscriber's payload, or null for "do not deliver". */
export async function ncMailDeliveryFor({ sub, payload, ncVisibility, memo, log }: MailDeliveryArgs): Promise<Payload | null> {
    if (!ncVisibility) return null;
    if (alreadyHandedOut(sub.lastCursor, payload.mailboxId, payload.messageId)) return null;
    const decision = await ncVisibility.check(sub.userId, 'mail.new', payload, memo);
    if (!decision?.visible) {
        log.info(`[TriggerBus] sub ${sub.id} skipped nextcloud.mail.new: not a Mail account of its owner`);
        return null;
    }
    return { ...payload, ...(decision.overrides || {}), isOwn: false, isOwnAction: false };
}
