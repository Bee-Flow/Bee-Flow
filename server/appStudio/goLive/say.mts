/**
 * The sentences of the check before publication as a key with values, so the editor shows them
 * in the person's language (namespace studio_golive), and the same sentence in English for the
 * tools, the logs and the audit. The English comes from the dictionary itself
 * (i18n/defaults/en/): one source of truth for both.
 *
 * A value is text, a number, a sentence of its own (a role "everyone who can open the app", a
 * verb, a kind word), which the editor translates first, or a list of those, joined with ", ".
 * Pure.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type MsgValue = string | number | Msg | MsgValue[];
export type Msg = { key: string; values?: Record<string, MsgValue> };
/** A sentence: its English text and the key with values the editor shows. */
export type Said = { text: string; msg: Msg };

let dictionary: Record<string, string> | null = null;
function english(): Record<string, string> {
    // Every namespace: a nested word may come from another one (a field type of the tables panel).
    if (!dictionary) dictionary = (nodeRequire('../../i18n/defaults/en/index.js') as { GUI_DEFAULTS: Record<string, string> }).GUI_DEFAULTS;
    return dictionary;
}

export function msg(key: string, values?: Record<string, MsgValue>): Msg {
    return values && Object.keys(values).length ? { key, values } : { key };
}

const isMsg = (v: unknown): v is Msg => v !== null && typeof v === 'object' && typeof (v as Msg).key === 'string';

/** `{name}` in `template` replaced by each value; an unknown placeholder stays as it is. */
function fill(template: string, values: Record<string, string>): string {
    let out = '';
    let at = 0;
    while (at < template.length) {
        const open = template.indexOf('{', at);
        if (open < 0) break;
        const close = template.indexOf('}', open + 1);
        if (close < 0) break;
        const name = template.slice(open + 1, close);
        out += template.slice(at, open) + (Object.hasOwn(values, name) ? values[name] : template.slice(open, close + 1));
        at = close + 1;
    }
    return out + template.slice(at);
}

function valueText(v: MsgValue): string {
    if (Array.isArray(v)) return v.map(valueText).join(', ');
    return isMsg(v) ? englishOf(v) : String(v);
}

/** The English sentence of a message (nested messages first); an unknown key reads as itself. */
export function englishOf(m: Msg): string {
    const values: Record<string, string> = {};
    for (const [k, v] of Object.entries(m.values ?? {})) values[k] = valueText(v);
    const template = Object.hasOwn(english(), m.key) ? english()[m.key] : m.key;
    return fill(template, values);
}

/** A sentence by key: its English text and the message. */
export function say(key: string, values?: Record<string, MsgValue>): Said {
    const m = msg(key, values);
    return { text: englishOf(m), msg: m };
}
