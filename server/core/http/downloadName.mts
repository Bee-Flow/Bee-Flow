/**
 * The name a stored file downloads under. The storage key of a copy carries a stamp in front of the
 * person's file name ("1796247207565_7e2d97_Brief.docx", "upload_1796247171294_1430ff16_Deck.pptx",
 * "9f8e7d6c5b4a3210--logo.png"): it keeps copies apart in storage and means nothing to the person.
 */

const isDigits = (s: string | undefined, min: number, max: number): boolean => !!s && s.length >= min && s.length <= max && [...s].every((c) => c >= '0' && c <= '9');
const isHex = (s: string | undefined, min: number, max: number): boolean => !!s && s.length >= min && s.length <= max && [...s].every((c) => (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'));
const isWord = (s: string | undefined): boolean => !!s && [...s].every((c) => c >= 'a' && c <= 'z');

/** The file name inside a storage key's last segment: the stamp is removed, anything else is kept as it is. */
export function plainStoredName(base: string): string {
    if (base.length > 18 && base.slice(16, 18) === '--' && isHex(base.slice(0, 16), 16, 16)) return base.slice(18);
    const parts = base.split('_');
    const at = isWord(parts[0]) && parts.length > 3 ? 1 : 0;
    if (isDigits(parts[at], 10, 14) && isHex(parts[at + 1], 4, 16)) {
        const rest = parts.slice(at + 2).join('_');
        if (rest) return rest;
    }
    return base;
}

/** The name to download under: the one asked for (cleaned), else the stored name without its stamp. */
export function chosenDownloadName(wanted: unknown, storedBase: string): string {
    const asked = typeof wanted === 'string'
        ? [...wanted].map((c) => ('\\/'.includes(c) || c < ' ' || c === '\x7f' ? ' ' : c)).join('').split(' ').filter(Boolean).join(' ').slice(0, 200)
        : '';
    return asked || plainStoredName(storedBase) || 'download';
}
