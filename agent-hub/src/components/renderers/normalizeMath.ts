import { escapeMoneyDollars } from './escapeMoneyDollars';

/**
 * Turns the other ways a model writes math into the `$…$` / `$$…$$` forms that
 * remark-math understands: `\( … \)`, `\[ … \]`, and LaTeX placed in plain
 * brackets or parentheses. Code (fenced and inline) is never touched, and
 * text that is cut off mid-formula (a streaming answer) is left as it is.
 * A `$` that is money rather than math ("$5 or $10") is escaped, so it stays
 * a plain dollar sign.
 */

/** A piece of the answer: code that must stay byte for byte, or prose to normalise. */
interface Segment {
    code: boolean;
    text: string;
}

const LATEX_MARKER = /\\(?:frac|dfrac|times|cdot|sqrt|sum|prod|int|left|right|text|approx|leq|geq|neq|pm|div|Delta|alpha|beta|pi|ln|log|exp|min|max)\b|\^\{|_\{|\{,\}/;
const LATEX_COMMAND = /\\[a-zA-Z]+/g;

const INDENTED = /^(?: {4}|\t)/;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;

/**
 * Tells, line by line, whether a line belongs to an indented code block: indented four spaces or a tab, after a
 * blank line (or at the start of the text), and the text before it is no list item, whose indented paragraphs
 * are prose.
 */
function indentedBlocks(): (line: string) => boolean {
    let inside = false;
    let afterBlank = true;
    let lastText = '';
    return (line) => {
        const blank = line.trim() === '';
        const opens = afterBlank && !LIST_ITEM.test(lastText) && !INDENTED.test(lastText);
        const inBlock = !blank && INDENTED.test(line) && (inside || opens);
        inside = inBlock || (inside && blank);
        afterBlank = blank;
        if (!blank && !inBlock) lastText = line;
        return inBlock;
    };
}

/**
 * Splits fenced code blocks, indented code blocks and inline code spans out of the text. An unclosed fence runs
 * to the end.
 */
function splitCode(text: string): Segment[] {
    const segments: Segment[] = [];
    const lines = text.split('\n');
    let prose: string[] = [];
    let fence: string | null = null;
    let code: string[] = [];
    const inIndentedBlock = indentedBlocks();
    const flushProse = () => {
        if (prose.length) segments.push(...splitInlineCode(prose.join('')));
        prose = [];
    };
    lines.forEach((line, index) => {
        const eol = index < lines.length - 1 ? '\n' : '';
        const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
        if (fence === null) {
            if (inIndentedBlock(line)) {
                flushProse();
                segments.push({ code: true, text: line + eol });
            } else if (open) {
                flushProse();
                fence = open[1];
                code = [line + eol];
            } else {
                prose.push(line + eol);
            }
            return;
        }
        code.push(line + eol);
        const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
        if (close && close[1][0] === fence[0] && close[1].length >= fence.length) {
            segments.push({ code: true, text: code.join('') });
            fence = null;
            code = [];
        }
    });
    if (fence !== null) segments.push({ code: true, text: code.join('') });
    flushProse();
    return segments;
}

function splitInlineCode(text: string): Segment[] {
    const joined = text;
    const out: Segment[] = [];
    const re = /(`+)([\s\S]*?[^`])\1(?!`)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(joined)) !== null) {
        if (m.index > last) out.push({ code: false, text: joined.slice(last, m.index) });
        out.push({ code: true, text: m[0] });
        last = m.index + m[0].length;
    }
    if (last < joined.length) out.push({ code: false, text: joined.slice(last) });
    return out;
}

/** True when the text between brackets is a formula, not a sentence. */
function looksLikeLatex(inner: string): boolean {
    if (!LATEX_MARKER.test(inner)) return false;
    const words = inner.replace(LATEX_COMMAND, ' ').replace(/\\text\{[^}]*\}/g, ' ').match(/[A-Za-zÀ-ÿ]{3,}(?:\s+[A-Za-zÀ-ÿ]{3,}){2,}/);
    return !words;
}

/** The index of the bracket that closes the one at `start`, or -1 (nesting of the same kind is counted). */
function matchingClose(text: string, start: number, open: string, close: string): number {
    let depth = 0;
    for (let i = start; i < text.length; i++) {
        if (text[i] === '\n' && text[i + 1] === '\n') return -1;
        if (text[i] === open) depth++;
        else if (text[i] === close && --depth === 0) return i;
    }
    return -1;
}

const PAIRS: Record<string, { close: string; delimiter: string }> = {
    '[': { close: ']', delimiter: '$$' },
    '(': { close: ')', delimiter: '$' },
};

/** Wraps the outermost bracket or parenthesis pair that holds a formula; a link destination stays. */
function wrapBrackets(text: string): string {
    let out = '';
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        if (c === '\\') {
            out += text.slice(i, i + 2);
            i += 2;
            continue;
        }
        const pair = PAIRS[c];
        const end = pair ? matchingClose(text, i, c, pair.close) : -1;
        if (!pair || end === -1 || (c === '(' && text[i - 1] === ']')) {
            out += c;
            i++;
            continue;
        }
        const inner = text.slice(i + 1, end);
        const isLink = c === '[' && text[end + 1] === '(';
        if (isLink || !looksLikeLatex(inner)) {
            out += c;
            i++;
            continue;
        }
        out += `${pair.delimiter}${inner.trim()}${pair.delimiter}`;
        i = end + 1;
    }
    return out;
}

function normaliseProse(text: string): string {
    const slashForms = text
        .replace(/\\\[([\s\S]+?)\\\]/g, (_m, body: string) => `$$${body.trim()}$$`)
        .replace(/\\\(([\s\S]+?)\\\)/g, (_m, body: string) => `$${body.trim()}$`);
    // Inside a `$…$` span the brackets are already math; those spans are skipped.
    return slashForms
        .split(/(\$\$[\s\S]*?\$\$|\$[^$\n]*\$)/)
        .map((part, index) => (index % 2 === 1 ? part : wrapBrackets(part)))
        .join('');
}

/** The answer text with every formula written as `$…$` or `$$…$$`; everything else unchanged. */
export function normalizeMath(text: string): string {
    if (typeof text !== 'string' || text.length === 0) return text;
    const hasFormula = text.includes('\\') || text.includes('{,}') || text.includes('^{') || text.includes('_{');
    if (!hasFormula && !text.includes('$')) return text;
    return splitCode(text)
        .map((segment) => (segment.code ? segment.text : escapeMoneyDollars(hasFormula ? normaliseProse(segment.text) : segment.text)))
        .join('');
}
