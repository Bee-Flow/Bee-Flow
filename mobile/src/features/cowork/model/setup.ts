/**
 * What the confirmation of a new task sends with it (`setup` on POST /api/cowork, server usecases/coworkSetup.mts):
 * whether Cowork sets up fixed steps for it, who it sends to ("me" and e-mail addresses, only when the sentence asked
 * for it to be sent), and whether its owner sees each message to someone else first. Ports of the web's
 * `components/cowork/coworkConfirmModel.ts` (isAddress, withRecipient, the delivery of `confirmView`, the setup of
 * `startPayload`), pinned by setup.lockstep.test.ts. Addresses are matched by plain string checks, never a pattern.
 */

/** Who a task sends to: its owner ("Me"), and the addresses of other people. */
export interface Recipients {
    me: boolean;
    others: string[];
}

export interface CoworkSetup {
    steps: boolean;
    sendsTo: string[];
    askFirst?: boolean;
}

const BREAKS = ' \t\n\r,;:()<>"';
const ENDINGS = '.!?';

/** The words of a text, cut at blanks and brackets, without the full stop a sentence ends on. */
function wordsOf(text: string): string[] {
    const out: string[] = [];
    let word = '';
    for (const ch of `${text} `) {
        if (!BREAKS.includes(ch)) {
            word += ch;
            continue;
        }
        while (word && ENDINGS.includes(word.charAt(word.length - 1))) word = word.slice(0, -1);
        if (word) out.push(word);
        word = '';
    }
    return out;
}

/** An e-mail address: one @, a dotted host, no blanks. */
export function isAddress(value: string): boolean {
    const text = value.trim();
    if (!text || text.length > 320 || wordsOf(text)[0] !== text) return false;
    const at = text.indexOf('@');
    if (at <= 0 || at !== text.lastIndexOf('@')) return false;
    const host = text.slice(at + 1);
    const dot = host.lastIndexOf('.');
    return dot > 0 && dot < host.length - 1 && !host.includes('..');
}

const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** With one more address; the same list when it is there already or is no address. */
export function withRecipient(to: Recipients, address: string): Recipients {
    const next = address.trim();
    if (!isAddress(next) || to.others.some((o) => sameAddress(o, next))) return to;
    return { ...to, others: [...to.others, next] };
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
    const sendsTo = [...(recipients.me ? ['me'] : []), ...recipients.others];
    return { steps, sendsTo, ...(steps && recipients.others.length > 0 ? { askFirst: showFirst } : {}) };
}
