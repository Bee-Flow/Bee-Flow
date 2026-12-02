// A presentation's outline as slides a person edits one by one, over the same
// text the document stores (the deck grammar; server: core/documents/
// deckParse.js reads it the same way). Nothing is lost: an edit writes the
// heading or the points it changes, and everything the form does not know (a
// chart, cards, a table, a layout comment, notes) stays as it stands.

export interface OutlinePoint { text: string; level: 0 | 1 }

export interface OutlineSlide {
    title: string;
    /** The slide's bullets; empty on a rich slide. */
    points: OutlinePoint[];
    /** The slide holds more than points (a chart, cards, a table, an image, running text): that part is edited as text. */
    rich: boolean;
}

interface Block extends OutlineSlide { head: string; body: string[] }

export interface Outline { preamble: string[]; blocks: Block[] }

const BULLET = /^(\s*)[-*]\s+(.*)$/;
const EMPTY_BULLET = /^\s*[-*]\s*$/;
const FENCE = /^\s*(`{3,}|~{3,})\s*([a-zA-Z0-9_-]*)\s*$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const H1 = /^#\s+(.*)$|^#\s*$/;
const H2 = /^##\s+(.*)$/;

const isPoint = (line: string) => !RULE.test(line) && (BULLET.test(line) || EMPTY_BULLET.test(line));

function pointOf(line: string): OutlinePoint | null {
    if (RULE.test(line)) return null;
    const m = BULLET.exec(line);
    if (m) return { text: m[2], level: m[1].length >= 2 || m[1].includes('\t') ? 1 : 0 };
    return EMPTY_BULLET.test(line) ? { text: '', level: 0 } : null;
}

/** Whether a slide holds more than points, with notes, comments and blank lines around them. */
function isRich(body: string[]): boolean {
    let comment = false;
    let notes = false;
    for (const line of body) {
        const text = line.trim();
        const opens = !comment && text.startsWith('<!--');
        // A bullet inside a note or a comment is no point of the slide.
        if ((comment || notes) && isPoint(line)) return true;
        if (comment || opens) { comment = !text.includes('-->'); continue; }
        if (/^(notes|notities):/i.test(text)) notes = true;
        if (notes || !text || RULE.test(line) || isPoint(line)) continue;
        return true;
    }
    return false;
}

/** A horizontal rule (three or more of one of - * _), in plain string work: the same test as RULE, without a regex on the text. */
function isRuleLine(line: string): boolean {
    const text = line.trim();
    return text.length >= 3 && ['-', '*', '_'].includes(text[0]) && [...text].every((c) => c === text[0]);
}

/** A slide heading without its one or two leading '#' and the space after them (plain string work: no regex on the text). */
function withoutHashes(head: string): string {
    let i = 0;
    while (i < 2 && head[i] === '#') i += 1;
    return i ? head.slice(i).trimStart() : head;
}

function blockOf(head: string, body: string[]): Block {
    const rich = isRich(body);
    const heading = isRuleLine(head) ? '' : withoutHashes(head);
    return { head, body, title: heading, rich, points: rich ? [] : body.map(pointOf).filter((p): p is OutlinePoint => !!p) };
}

/** The fence a line opens or closes, given the one that is open. */
function fenceAfter(line: string, open: string | null): string | null {
    const m = FENCE.exec(line);
    if (!m) return open;
    if (!open) return m[1];
    return m[1][0] === open[0] && m[1].length >= open.length && !m[2] ? null : open;
}

interface RawBlock { head: string; body: string[] }

/** A rule starts a slide only when something follows it before the next heading; else it is a line of the slide above. */
function joinBareRules(preamble: string[], raw: RawBlock[]): RawBlock[] {
    const out: RawBlock[] = [];
    for (const b of raw) {
        if (RULE.test(b.head) && b.body.every((line) => !line.trim())) {
            (out.length ? out[out.length - 1].body : preamble).push(b.head, ...b.body);
        } else out.push(b);
    }
    return out;
}

export function parseOutline(text: string): Outline {
    const preamble: string[] = [];
    const raw: RawBlock[] = [];
    let fence: string | null = null;
    let titled = false;
    for (const line of text.split('\n')) {
        const inFence: boolean = fence !== null;
        fence = fenceAfter(line, fence);
        const cover = !inFence && !titled && !raw.length && H1.test(line);
        if (cover) titled = true;
        const starts = !inFence && !cover && (H2.test(line) || RULE.test(line) || (H1.test(line) && line.trim() !== '#'));
        if (starts) raw.push({ head: line, body: [] });
        else (raw.length ? raw[raw.length - 1].body : preamble).push(line);
    }
    return { preamble, blocks: joinBareRules(preamble, raw).map((b) => blockOf(b.head, b.body)) };
}

export const serializeOutline = (o: Outline): string => [...o.preamble, ...o.blocks.flatMap((b) => [b.head, ...b.body])].join('\n');

const titleLine = (o: Outline) => o.preamble.findIndex((line) => H1.test(line));

/** The cover's title; '' while there is none. */
export function coverTitle(o: Outline): string {
    const at = titleLine(o);
    return at < 0 ? '' : o.preamble[at].replace(/^#\s*/, '');
}

export function setCoverTitle(o: Outline, title: string): Outline {
    const at = titleLine(o);
    const line = `# ${title}`;
    const preamble = at < 0 ? [line, '', ...(o.preamble[0]?.trim() === '' ? o.preamble.slice(1) : o.preamble)] : o.preamble.map((l, i) => (i === at ? line : l));
    return { ...o, preamble };
}

const replaceBlock = (o: Outline, index: number, next: Block): Outline => ({ ...o, blocks: o.blocks.map((b, i) => (i === index ? next : b)) });

export function setSlideTitle(o: Outline, index: number, title: string): Outline {
    const b = o.blocks[index];
    return replaceBlock(o, index, blockOf(`## ${title}`, b.body));
}

/** The points of a points slide, written where the first one stood; what is below them stays below. */
export function setPoints(o: Outline, index: number, points: OutlinePoint[]): Outline {
    const b = o.blocks[index];
    if (b.rich) return o;
    const lines = points.map((p) => `${p.level ? '  ' : ''}- ${p.text}`);
    const first = b.body.findIndex(isPoint);
    const rest = b.body.filter((line) => !isPoint(line));
    const at = first < 0 ? 0 : b.body.slice(0, first).filter((line) => !isPoint(line)).length;
    return replaceBlock(o, index, blockOf(b.head, [...rest.slice(0, at), ...lines, ...rest.slice(at)]));
}

export function addSlide(o: Outline, after: number): Outline {
    const blocks = o.blocks.slice();
    const before = blocks[after];
    if (before && before.body[before.body.length - 1]?.trim()) blocks[after] = blockOf(before.head, [...before.body, '']);
    const preamble = !blocks.length && o.preamble.length && o.preamble[o.preamble.length - 1].trim() ? [...o.preamble, ''] : o.preamble;
    blocks.splice(after + 1, 0, blockOf('## ', ['- ', '']));
    return { preamble, blocks };
}

export const removeSlide = (o: Outline, index: number): Outline => ({ ...o, blocks: o.blocks.filter((_, i) => i !== index) });

export function moveSlide(o: Outline, index: number, by: -1 | 1): Outline {
    const to = index + by;
    if (to < 0 || to >= o.blocks.length) return o;
    const blocks = o.blocks.slice();
    const [moved] = blocks.splice(index, 1);
    blocks.splice(to, 0, moved);
    return { ...o, blocks: blocks.map((b, i) => (i < blocks.length - 1 && b.body[b.body.length - 1]?.trim() ? blockOf(b.head, [...b.body, '']) : b)) };
}

/** Where a slide's heading ends in the text: the caret the preview scrolls to. */
export function slideCaret(o: Outline, index: number): number {
    const before = [...o.preamble, ...o.blocks.slice(0, index).flatMap((b) => [b.head, ...b.body])];
    const start = before.length ? before.join('\n').length + 1 : 0;
    return start + (o.blocks[index]?.head.length ?? 0);
}
