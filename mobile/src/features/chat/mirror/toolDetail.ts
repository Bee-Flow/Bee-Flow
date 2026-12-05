// GENERATED from agent-hub/src/components/chat/MessageItem/toolDetail.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * The pure rules a tool-call row shares between the web and the phone: which
 * argument says what a call was about, and how a step title starts.
 */

import { isPlainObject } from './stepText';

/**
 * The argument keys worth a place on the row, most telling first. A search
 * has a `query`, a fetch a `url`, a file tool a `path`: one of these says what
 * the call was about; `limit: 10` does not.
 */
export const DETAIL_KEYS = [
    'query', 'q', 'search', 'url', 'path', 'file', 'filename', 'file_path', 'title', 'subject',
    'name', 'to', 'question', 'prompt', 'text', 'command', 'code', 'sql', 'expression', 'task',
];

export const DETAIL_MAX = 90;

/** The one argument that says what the call was about, cut to a line; `pick` reads a value as text or null. */
export function detailOfWith(args: unknown, pick: (v: unknown) => string | null): string {
    if (!isPlainObject(args)) return '';
    let value: string | null = null;
    for (const key of DETAIL_KEYS) {
        value = pick(args[key]);
        if (value) break;
    }
    if (!value) {
        const first = Object.entries(args).find(([k, v]) => !k.startsWith('_') && pick(v));
        value = first ? pick(first[1]) : null;
    }
    if (!value) return '';
    const line = value.replace(/\s+/g, ' ');
    return line.length > DETAIL_MAX ? `${line.slice(0, DETAIL_MAX - 1)}…` : line;
}

/** A step's title starts with a capital, unless it starts with a file's name ("brief.docx naast de chat geopend"). */
export function startCapital(title: string): string {
    const first = title.split(' ')[0] ?? '';
    const c = first.charAt(0);
    if (!c || first.includes('.') || c === c.toUpperCase()) return title;
    return c.toUpperCase() + title.slice(1);
}
