// @typecheck strict
/**
 * A2UI Express: the text before it is read, and the literal arguments of the lifecycle lines.
 *
 * prepareText    blanks out `<a2ui>` / `</a2ui>` sentinel tags and a Markdown fence around the whole text (the
 *                characters become spaces, so every line and column stays where the AI wrote it)
 * readCallArgs   the arguments of surface(...) / deleteSurface(...), which are literals only
 */

import { ExpressError } from './expressLex.mjs';
import { hasOwn } from './util.mjs';

/** @typedef {import('./expressParse.mjs').ExprNode} ExprNode */

/**
 * @param {string} text
 * @param {number} from
 * @param {number} to
 */
function blank(text, from, to) {
    let spaces = '';
    for (let i = from; i < to; i++) spaces += text[i] === '\n' ? '\n' : ' ';
    return text.slice(0, from) + spaces + text.slice(to);
}

/** @param {string} ch */
const isSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';

/**
 * The text with sentinel tags and a surrounding fence replaced by spaces.
 * @param {string} text
 */
export function prepareText(text) {
    let out = text;
    let start = 0;
    while (start < out.length && isSpace(out[start])) start++;
    if (out.startsWith('```', start)) {
        const eol = out.indexOf('\n', start);
        out = blank(out, start, eol === -1 ? out.length : eol);
    }
    let end = out.length;
    while (end > 0 && isSpace(out[end - 1])) end--;
    if (end >= 3 && out.slice(end - 3, end) === '```') out = blank(out, end - 3, end);
    const open = out.indexOf('<a2ui>');
    if (open !== -1 && out.slice(0, open).trim() === '') out = blank(out, open, open + 6);
    const close = out.lastIndexOf('</a2ui>');
    if (close !== -1 && out.slice(close + 7).trim() === '') out = blank(out, close, close + 7);
    return out;
}

/**
 * The literal arguments of a lifecycle call, positional in `names` order or named.
 * @param {Extract<ExprNode, { type: 'call' }>} call
 * @param {string[]} names
 * @param {string} what
 * @returns {Record<string, unknown>}
 */
export function readCallArgs(call, names, what) {
    /** @type {Record<string, unknown>} */
    const out = {};
    call.args.forEach((arg, i) => {
        const name = arg.name ?? names[i];
        if (!name || !names.includes(name)) throw new ExpressError(arg.line, arg.col, `${what}(...) takes ${names.join(', ')}.`);
        if (hasOwn(out, name)) throw new ExpressError(arg.line, arg.col, `${what}(...) gets ${name} twice.`);
        if (arg.value.type === 'skip') return;
        if (arg.value.type !== 'lit') throw new ExpressError(arg.line, arg.col, `The arguments of ${what}(...) are literals, such as "order_42" or true.`);
        out[name] = arg.value.value;
    });
    return out;
}
