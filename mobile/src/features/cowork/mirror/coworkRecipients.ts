/**
 * Who a task sends to: the addresses of other people, read by plain string checks (never a pattern on what a person
 * typed), and the list of them. Pure and light, so the phone mirrors it.
 */

/** Who a task sends to: its owner ("Me"), and the addresses of other people. */
export interface Recipients { me: boolean; others: string[] }

const BREAKS = ' \t\n\r,;:()<>"';
const ENDINGS = '.!?';

/** The words of a text, cut at blanks and brackets, without the full stop a sentence ends on. Plain string walking. */
function wordsOf(text: string): string[] {
    const out: string[] = [];
    let word = '';
    for (const ch of text + ' ') {
        if (!BREAKS.includes(ch)) { word += ch; continue; }
        while (word && ENDINGS.includes(word.charAt(word.length - 1))) word = word.slice(0, -1);
        if (word) out.push(word);
        word = '';
    }
    return out;
}

/** An e-mail address, by plain string checks (never a pattern on what a person typed): one @, a dotted host, no blanks. */
export function isAddress(value: string): boolean {
    const text = value.trim();
    if (!text || text.length > 320 || wordsOf(text)[0] !== text) return false;
    const at = text.indexOf('@');
    if (at <= 0 || at !== text.lastIndexOf('@')) return false;
    const host = text.slice(at + 1);
    const dot = host.lastIndexOf('.');
    return dot > 0 && dot < host.length - 1 && !host.includes('..');
}

export const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** With one more address; the same list when it is there already or is no address. */
export function withRecipient(to: Recipients, address: string): Recipients {
    const next = address.trim();
    if (!isAddress(next) || to.others.some((o) => sameAddress(o, next))) return to;
    return { ...to, others: [...to.others, next] };
}

/** What a task's set-up says it sends to: "me", then the addresses. */
export const sendsToList = (to: Recipients): string[] => [...(to.me ? ['me'] : []), ...to.others];
