/**
 * A link in an answer that points at a file of the conversation ("[Offer.pdf](Offer.pdf)", "[the deck](/files/Deck.pptx)")
 * leads nowhere: the file's card is the way to it. Such a link is drawn as its plain text. A file counts when a card
 * in the conversation carries its name (the answer's own cards and those of earlier answers). Pure, so it is tested
 * without a DOM.
 */

interface CardLike { name?: unknown; officeOf?: { name?: unknown } | null }
interface MessageLike { files?: unknown }

const nameKey = (value: string): string => value.trim().toLowerCase();

/** The names of every file that has a card in these messages, lower case. */
export function cardFileNames(messages: readonly MessageLike[]): Set<string> {
    const names = new Set<string>();
    for (const m of messages) {
        if (!Array.isArray(m?.files)) continue;
        for (const card of m.files as CardLike[]) {
            if (typeof card?.name === 'string' && card.name.trim()) names.add(nameKey(card.name));
            const of = card?.officeOf?.name;
            if (typeof of === 'string' && of.trim()) names.add(nameKey(of));
        }
    }
    return names;
}

/** The text of a link without the marks around it (`Offer.pdf`, **Offer.pdf**). */
function bareText(text: string): string {
    let s = text.trim();
    for (const mark of ['**', '__', '`', '*', '_']) {
        if (s.length > mark.length * 2 && s.startsWith(mark) && s.endsWith(mark)) s = s.slice(mark.length, -mark.length).trim();
    }
    return s;
}

/** The last part of a link's target, decoded, without its query or fragment ("/a/Offer%20v2.pdf?x=1" → "Offer v2.pdf"). */
function targetName(target: string): string {
    let t = target.trim();
    if (t.startsWith('<') && t.endsWith('>')) t = t.slice(1, -1);
    const space = t.indexOf(' ');
    if (space > 0) t = t.slice(0, space);
    for (const cut of ['#', '?']) {
        const at = t.indexOf(cut);
        if (at >= 0) t = t.slice(0, at);
    }
    const last = t.slice(t.lastIndexOf('/') + 1);
    try { return decodeURIComponent(last); } catch { return last; }
}

/** Where the link that starts at `open` ("[") ends: its text and target, or null when it is not a link. */
function linkAt(text: string, open: number): { label: string; target: string; end: number } | null {
    const close = text.indexOf('](', open + 1);
    if (close < 0 || text.slice(open + 1, close).includes('\n')) return null;
    const end = text.indexOf(')', close + 2);
    if (end < 0 || text.slice(close + 2, end).includes('\n')) return null;
    return { label: text.slice(open + 1, close), target: text.slice(close + 2, end), end };
}

/** One line of prose with the links to a file of the conversation turned into their text. */
function unlinkLine(line: string, names: ReadonlySet<string>): string {
    let out = '';
    let i = 0;
    while (i < line.length) {
        const open = line.indexOf('[', i);
        if (open < 0) break;
        const link = line[open - 1] === '!' ? null : linkAt(line, open);
        if (!link) { out += line.slice(i, open + 1); i = open + 1; continue; }
        const label = bareText(link.label);
        const toFile = names.has(nameKey(label)) || names.has(nameKey(targetName(link.target)));
        out += line.slice(i, open) + (toFile ? link.label : line.slice(open, link.end + 1));
        i = link.end + 1;
    }
    return out + line.slice(i);
}

/** A line that is nothing but a link to a file of the conversation (a list mark before it at most): its card says it. */
function onlyFileLink(line: string, names: ReadonlySet<string>): boolean {
    let s = line.trim();
    for (const mark of ['- ', '* ', '• ']) if (s.startsWith(mark)) s = s.slice(mark.length).trim();
    const bare = bareText(s);
    if (!bare.startsWith('[')) return false;
    const link = linkAt(bare, 0);
    if (!link || link.end !== bare.length - 1) return false;
    return names.has(nameKey(bareText(link.label))) || names.has(nameKey(targetName(link.target)));
}

/**
 * The answer's Markdown with every link to a file of the conversation drawn as its text, and a line that is only
 * such a link left out (the file's card stands under the answer); code blocks are left alone.
 */
export function withoutFileLinks(markdown: string, names: ReadonlySet<string>): string {
    if (!names.size || !markdown.includes('](')) return markdown;
    let inCode = false;
    const out: string[] = [];
    for (const line of markdown.split('\n')) {
        if (line.trimStart().startsWith('```')) { inCode = !inCode; out.push(line); continue; }
        if (inCode) out.push(line);
        else if (!onlyFileLink(line, names)) out.push(unlinkLine(line, names));
    }
    return out.join('\n');
}
