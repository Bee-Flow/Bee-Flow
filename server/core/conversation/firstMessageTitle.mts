/**
 * firstMessageTitle.mts: the title a chat gets from its first message.
 *
 * A new chat used to be "New Chat" until a title model had answered, and when
 * that model was not reachable it stayed "New Chat" for good: a sidebar full of
 * identical rows. Now the chat is named from the person's own first message the
 * moment it is sent, without any model call. A model title may still replace it
 * later (finalizeAftercare.scheduleTitle treats this title as replaceable).
 *
 * Plain string handling on purpose, no regular expressions: the input is
 * request text.
 */

/** What the store writes for a chat nobody has named yet. */
export const PLACEHOLDER_TITLE = 'New Chat';

/** The longest derived title, in characters, before the ellipsis. */
export const FIRST_MESSAGE_TITLE_MAX = 60;

/** True for a title that says nothing: empty, or the store's placeholder in any case. */
export function isPlaceholderTitle(title: unknown): boolean {
    if (typeof title !== 'string') return true;
    const trimmed = title.trim();
    return trimmed === '' || trimmed.toLowerCase() === PLACEHOLDER_TITLE.toLowerCase();
}

const WHITESPACE = new Set([' ', '\t', '\n', '\r', '\f', '\v', ' ']);
/** Markdown that opens a line and says nothing in a title: headings, quotes, bullets. */
const LEADING_MARKS = new Set(['#', '>', '-', '*', '+', '`']);

/** One line, single spaces. */
function collapseWhitespace(text: string): string {
    let out = '';
    let pendingSpace = false;
    for (const ch of text) {
        if (WHITESPACE.has(ch)) {
            pendingSpace = out.length > 0;
            continue;
        }
        if (pendingSpace) out += ' ';
        pendingSpace = false;
        out += ch;
    }
    return out;
}

/** The composer's hidden `[template:<id>]` line is not something the person wrote. */
function isTemplatePickLine(line: string): boolean {
    const trimmed = line.trim();
    return trimmed.startsWith('[template:') && trimmed.endsWith(']');
}

function stripLeadingMarks(line: string): string {
    let i = 0;
    while (i < line.length && (LEADING_MARKS.has(line[i]) || WHITESPACE.has(line[i]))) i += 1;
    return line.slice(i);
}

/** Cut at a word boundary when one is reasonably close, else at the limit. */
function shorten(text: string, max: number): string {
    const chars = Array.from(text);
    if (chars.length <= max) return text;
    const head = chars.slice(0, max).join('');
    const lastSpace = head.lastIndexOf(' ');
    const cut = lastSpace >= Math.floor(max * 0.6) ? head.slice(0, lastSpace) : head;
    return `${cut.trimEnd()}…`;
}

/**
 * The title for a chat whose first message is `text`, or null when the message
 * has no words to name it by (only an attachment, only a template pick).
 */
export function titleFromFirstMessage(text: unknown, max: number = FIRST_MESSAGE_TITLE_MAX): string | null {
    if (typeof text !== 'string') return null;
    const lines = text.split('\n').filter((line) => !isTemplatePickLine(line));
    const flat = collapseWhitespace(lines.map(stripLeadingMarks).join('\n'));
    if (!flat) return null;
    return shorten(flat, max);
}
