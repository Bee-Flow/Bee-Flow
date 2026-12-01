// The first line of a notification as plain words, for its folded row: what Markdown marks (a heading, a list, a
// checkbox, bold, a link) is read by the opened row, not by a person skimming the list.

const LINE_MARKS = ['#', '>', '-', '*', '+', ' ', '\t'];
const CHECKBOXES = ['[ ] ', '[x] ', '[X] '];

/** Without the marks a Markdown line starts with: "- [ ] Call Sam" is "Call Sam". */
function withoutLineMarks(line: string): string {
    let text = line;
    while (text && LINE_MARKS.includes(text[0]) && !text.startsWith('**')) text = text.slice(1);
    const box = CHECKBOXES.find((b) => text.startsWith(b));
    return box ? text.slice(box.length) : text;
}

/** A link as its text: "[the notes](https://…)" is "the notes". */
function withoutLinks(text: string): string {
    let rest = text;
    let out = '';
    for (;;) {
        const open = rest.indexOf('[');
        const middle = open < 0 ? -1 : rest.indexOf('](', open);
        const close = middle < 0 ? -1 : rest.indexOf(')', middle);
        if (close < 0) return out + rest;
        out += rest.slice(0, open) + rest.slice(open + 1, middle);
        rest = rest.slice(close + 1);
    }
}

/** The first line that says something, without Markdown. */
export function plainPreview(message: string | null | undefined): string {
    for (const line of String(message ?? '').split('\n')) {
        const text = withoutLinks(withoutLineMarks(line.trim())).split('**').join('').split('`').join('').trim();
        if (text) return text;
    }
    return '';
}
