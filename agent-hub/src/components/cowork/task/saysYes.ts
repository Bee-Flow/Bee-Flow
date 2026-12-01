/**
 * A short, unmistakable yes to what Bee just asked ("yes", "yes, do it", "ja doe maar"): it answers the question that
 * is open on the page, without asking Bee what was meant. Only whole messages of words that mean yes count; "yes, but
 * shorter" is a new request.
 */
const YES: ReadonlySet<string> = new Set([
    'yes', 'yep', 'yeah', 'ok', 'okay', 'sure', 'do', 'it', 'that', 'please', 'go', 'ahead', 'save', 'and', 'test', 'fine', 'good', 'confirm', 'apply',
    'ja', 'jazeker', 'prima', 'goed', 'doe', 'dat', 'het', 'maar', 'graag', 'akkoord', 'opslaan', 'en', 'testen', 'bewaar', 'ga', 'je', 'gang', 'oké', 'bevestig',
]);
/** At least one of these: "that and it" is no answer. */
const AFFIRMS: ReadonlySet<string> = new Set(['yes', 'yep', 'yeah', 'ok', 'okay', 'oké', 'sure', 'do', 'go', 'save', 'confirm', 'apply', 'ja', 'jazeker', 'prima', 'goed', 'doe', 'akkoord', 'opslaan', 'bewaar', 'bevestig', 'ga', 'fine']);

export function saysYes(message: string): boolean {
    const words = message.toLocaleLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
    return words.length > 0 && words.length <= 6 && words.every((word) => YES.has(word)) && words.some((word) => AFFIRMS.has(word));
}
