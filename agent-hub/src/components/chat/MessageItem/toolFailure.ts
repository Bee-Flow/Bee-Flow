/**
 * Did a tool call fail, and what may a member read of why. Read off the result, because the stream marks nothing
 * as failed: a refusal arrives as an ordinary result (a `{ error }` object, the guard's "[Tool blocked …]"
 * string, or a stored preview that starts that way). A stored row also carries the server's own verdict
 * (`failed: true`), so a result cut at 200 characters reads the same as the live one.
 *
 * A member never reads an engine's wording ("Operations 1 and 4 both change <w:color> …"): the row says it in
 * its own plain words unless the reason is a plain statement of what happened.
 */
import { isPlainObject, str } from './stepText';

const NOTHING_FOUND = 'search returned 0 results';

/** Text without any white space, for comparing JSON however it was spaced. */
const squeezed = (text: string): string => [...text].filter(c => c.trim() !== '').join('');

/** The value of `"error":"…"` at the start of a (possibly cut) JSON text, escaped quotes included, or null. */
function errorInJson(text: string): string | null {
    const tight = squeezed(text.slice(0, 40));
    if (!tight.startsWith('{"error":"')) return null;
    const open = text.indexOf('"', text.indexOf('"error"') + 7);
    let out = '';
    for (let i = open + 1; i < text.length; i += 1) {
        const c = text[i];
        if (c === '\\' && i + 1 < text.length) { out += text[i + 1] === 'n' ? ' ' : text[i + 1]; i += 1; continue; }
        if (c === '"') break;
        out += c;
    }
    return out;
}

/**
 * Did the tool fail? Returns the reason, or null for a result that reads as success.
 */
export function errorOf(result: unknown, preview?: unknown): string | null {
    if (isPlainObject(result)) {
        const e = str(result.error);
        if (e) return e;
        if (result.ok === false) return str(result.message) || str(result.reason) || JSON.stringify(result).slice(0, 120);
        return null;
    }
    const text = str(result) || str(preview);
    if (!text) return null;
    const lower = text.toLowerCase();
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- anchored brackets: linear
    if (lower.startsWith('[tool blocked') || lower.startsWith('[tool input blocked')) return text.replace(/^\[|\]$/g, '');
    if (lower.startsWith('error:')) return text;
    const reason = errorInJson(text);
    if (reason !== null) return reason;
    return squeezed(text).startsWith('{"ok":false') ? text.slice(0, 120) : null;
}

/** A result that says a search ran and found nothing: that is an answer, not a failure. */
export function foundNothing(result: unknown, preview?: unknown): boolean {
    if (isPlainObject(result)) return result.noResults === true || (str(result.error) || '').toLowerCase().startsWith(NOTHING_FOUND);
    const text = str(result) || str(preview);
    if (!text) return false;
    const tight = squeezed(text);
    return tight.startsWith(`{"error":"${squeezed('Search returned 0 results')}`) || tight.includes('"noResults":true');
}

/** Words that mark a sentence as advice to the model rather than a statement of what happened. */
const MODEL_ADVICE = /\b(do not|don't|pass|try:|retry|you (should|must|can)|instead)\b/i;
/** A sentence that opens with an instruction to the model ("Say which file: …", "Name the pages …"). */
const COMMAND_OPENERS = new Set(['say', 'name', 'use', 'choose', 'call', 'leave', 'ask', 'pick', 'give', 'try', 'check', 'send', 'repeat', 'start', 'make', 'put', 'read', 'look']);

/** Text only an engine writes: markup, ids, argument names, numbered operations. */
function soundsLikeEngine(sentence: string): boolean {
    if ([...sentence].some(c => '<>{}@`[]'.includes(c))) return true;
    if (sentence.split(' ').some(w => w.length > 2 && w.includes('_') && !w.startsWith('_'))) return true;
    const words = sentence.toLowerCase().split(' ');
    if ((words[0] === 'operation' || words[0] === 'operations') && words[1] && words[1][0] >= '0' && words[1][0] <= '9') return true;
    return COMMAND_OPENERS.has((words[0] ?? '').replace(/[^a-z]/g, ''));
}

/**
 * The part of an error a member may read: the first sentence, when it only says what happened. Results stored
 * before the advice moved to its own field still carry it behind the first sentence or a dash; a first sentence
 * that is itself advice, or that an engine wrote, yields null, and the caller says it in its own plain words.
 */
export function memberSafeError(error: string | null): string | null {
    if (!error) return null;
    const first = error.split(/\s[—–-]\s|(?<=[.!?])\s+/)[0].trim();
    if (!first || MODEL_ADVICE.test(first) || first.startsWith('[') || first.length > 160 || soundsLikeEngine(first)) return null;
    return first;
}
