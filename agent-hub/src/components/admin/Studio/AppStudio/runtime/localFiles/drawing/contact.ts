// Match the legal suffix from the start of a token only. A long dotted
// identifier must not be rescanned at every punctuation boundary.
const contact =
    /(?:https?:\/\/|www\.|[\w.+-]{1,64}@[\w.-]{1,180}\.[a-z]{2,20}|\b(?:telephone|tel|phone|fax|mobiel)\b|\+\d[\d ()-]{7,}|\b(?:copyright|all rights reserved|property of|eigen(?:dom|aar) van|unauthou?ri[sz]ed use)\b|(?<![\p{L}\d.-])[.-]*[\p{L}\d][\p{L}\d.-]*\s+(?:B\.?V\.?|GmbH|Ltd|Inc\.?|N\.?V\.?)\b|\b(?:droits réservés|alle rechten voorbehouden|urheberrecht|propriété de|eigentum von|use of this document is illegal)\b)/iu;

const notice =
    /(?:copyright|rights reserved|property of|eigen(?:dom|aar) van|unauthou?ri[sz]ed use|droits réservés|alle rechten voorbehouden|urheberrecht|propriété de|eigentum von|use of this document is illegal|\b(?:GmbH|B\.?V\.?|Ltd|Inc\.?|N\.?V\.?)\b)/iu;
export function contactKind(text: string) {
    if (!contact.test(text)) return;
    return notice.test(text) ? 'notice' : 'contact';
}

// Avoid matching a unit in the middle of a domain or identifier. Attached
// units (12mm) and spaced units (12 mm) are equally common in CAD files.
export const protectedText =
    /(?:[±°×]|[Øø]\s*\d|(?<![\w.@])[-+]?\d+(?:[.,]\d+)?\s*(?:[±°×]|\+\s*\/\s*-|[xX](?=\s*\d)|(?:mm|cm|inch|kg|µm|μm)\b)|(?<![\w.@-])(?:ISO|DIN|NEN|ANSI|material|scale|mm|inch|tolerance)(?![\w.@-])|(?<![\w.@-])(?:M|Ra|R)\s*\d+(?![\w@-]))/iu;
export function hasTechnicalText(text: string) {
    return protectedText.test(text);
}

export const normalize = (s: string) => s.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
const email = /\b[\w.+-]{1,64} ?@ ?[\w.-]{1,180} ?\. ?[a-z]{2,20}\b/gi;
const web = /\b(?:www ?\. ?|https?: ?\/\/ ?)[\w.-]{2,180}(?: ?\. ?[a-z]{2,20})?/gi;
const phone = /(?:\+ ?[1-9]|\b(?:phone|telephone|telefoon|tel|fax|mob)\b\.? ?:?)[\d+(). -]{5,32}\d\b/gi;

// Shared with the phrase index. Keep one iterable per pattern so its
// marker can consume matches in order without losing split-word hits.
function* validContacts(text: string, pattern: RegExp) {
    for (const match of text.matchAll(pattern)) {
        if (pattern === phone && match[0].replace(/\D/g, '').length < 7) continue;
        yield match;
    }
}
export function commonContacts(text: string) {
    return [email, web, phone].map((pattern) => validContacts(text, pattern));
}
export function firstContact(text: string) {
    let found: RegExpExecArray | null = contact.exec(text);
    for (const hits of commonContacts(text)) {
        const first = hits.next().value;
        if (first && (!found || first.index < found.index)) found = first;
    }
    return found;
}
// Only use whitespace separating a contact from technical data. A fused
// glyph run must be checked by the reviewer instead of guessed at.
export function contactBoundary(text: string, semantic = false) {
    const technical = protectedText.exec(text);
    const identifying = firstContact(text);
    if (!technical || (!identifying && !semantic)) return;
    const suffix = !!identifying && technical.index < identifying.index;
    const split = suffix ? identifying.index : technical.index;
    if (!split || text[split - 1].trim()) return;
    const selected = suffix ? text.slice(split) : text.slice(0, split);
    if (protectedText.test(selected) || (!semantic && !firstContact(selected))) return;
    return { prefix: text.slice(0, split).trimEnd(), suffix };
}
