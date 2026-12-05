/**
 * What the confirmation of a new task sends with it (`setup` on POST /api/cowork, server usecases/coworkSetup.mts):
 * whether Cowork sets up fixed steps for it, who it sends to ("me" and e-mail addresses, only when the sentence asked
 * for it to be sent), and whether its owner sees each message to someone else first. Ports of the web's
 * `components/cowork/coworkConfirmModel.ts` (isAddress, withRecipient, the delivery of `confirmView`, the setup of
 * `startPayload`), pinned by setup.lockstep.test.ts. Addresses are matched by plain string checks, never a pattern.
 */

import { isAddress, sendsToList, withRecipient, type Recipients } from '../mirror/coworkRecipients';

export { isAddress, withRecipient };
export type { Recipients };

export interface CoworkSetup {
    steps: boolean;
    sendsTo: string[];
    askFirst?: boolean;
}

export const NO_RECIPIENTS: Recipients = { me: false, others: [] };

/** Who it sends to, as the sentence asked: only when the composer's quote of that request is in what was typed. */
export function recipientsOf(delivery: { quote: string; to: string[] } | null | undefined, sentence: string): Recipients {
    if (!delivery?.quote || !sentence.includes(delivery.quote)) return NO_RECIPIENTS;
    return delivery.to.reduce<Recipients>(withRecipient, { me: delivery.to.includes('me'), others: [] });
}

/**
 * The set-up Start sends. `steps`: Cowork sets up fixed steps and tests them (false where the organisation has none:
 * the AI then works it out every run). Only fixed steps can show a message first, so only then is it asked for.
 */
export function setupFor(recipients: Recipients, steps: boolean, showFirst: boolean): CoworkSetup {
    return { steps, sendsTo: sendsToList(recipients), ...(steps && recipients.others.length > 0 ? { askFirst: showFirst } : {}) };
}
