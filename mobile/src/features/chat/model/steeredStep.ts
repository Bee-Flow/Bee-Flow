/**
 * A step that steered the assistant the right way, which the person does not
 * read as a failure: the port of agent-hub/src/components/chat/MessageItem/
 * steeredStep.ts (pinned by toolDisplay.lockstep.test.ts). A guard's refusal
 * carries `steer: <kind>` (server core/tools/toolOutcome.mts), a saved row
 * `steered: <kind>`; a PDF render that kept the delivered version answers
 * `delivered: false`. One calm line, never the text written for the model.
 */

import type { TranslateFn } from '@/core/i18n';

import { say } from './officeSteps';

const LINES: Readonly<Record<string, [string, string]>> = Object.freeze({
    own_file: ['chat_file_steps.steer_own_file', 'Your own file is changed, not rebuilt'],
    existing_document: ['chat_file_steps.steer_existing_document', 'Existing document used'],
    selection: ['chat_file_steps.steer_selection', 'Kept to your selection'],
    picture: ['chat_file_steps.steer_picture', 'Picture left as it was'],
    cap: ['chat_file_steps.steer_cap', 'Limit for this answer reached'],
});

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

const kindOf = (value: unknown): string | null => {
    const kind = str(value);
    return kind && Object.prototype.hasOwnProperty.call(LINES, kind) ? kind : null;
};

/** The version number after `"kept":{…"version":` in a (possibly cut) JSON text, or null. */
function keptVersionInText(text: string): number | null {
    const kept = text.indexOf('"kept"');
    if (kept < 0) return null;
    const at = text.indexOf('"version":', kept);
    if (at < 0) return null;
    let digits = '';
    for (const c of text.slice(at + 10).trimStart()) {
        if (c < '0' || c > '9') break;
        digits += c;
    }
    return digits ? Number(digits) : null;
}

/** A PDF download that made no new PDF: null when it delivered one; else the version that stays (null when unnamed). */
function keptPdf(name: string, result: unknown, preview: unknown): { version: number | null } | null {
    if (name !== 'document_download') return null;
    if (isPlainObject(result)) {
        if (result.delivered !== false) return null;
        const kept = isPlainObject(result.kept) ? result.kept : null;
        return { version: typeof kept?.version === 'number' ? kept.version : null };
    }
    const text = str(result) || str(preview);
    if (!text || !text.split(' ').join('').includes('"delivered":false')) return null;
    return { version: keptVersionInText(text) };
}

/** The calm line of a step that steered the assistant, or null for any other step. */
export function steeredLine(
    entry: { name?: unknown; steered?: unknown; resultPreview?: unknown } | null | undefined,
    result: unknown,
    t: TranslateFn | null | undefined,
): string | null {
    const kind = (isPlainObject(result) ? kindOf(result.steer) : null) ?? kindOf(entry?.steered);
    if (kind) {
        const [key, fallback] = LINES[kind] as [string, string];
        return say(t, key, fallback);
    }
    const kept = keptPdf(str(entry?.name) || '', result, entry?.resultPreview);
    if (!kept) return null;
    return kept.version === null
        ? say(t, 'chat_pdf_card.kept_delivered', 'The delivered PDF stays as it was')
        : say(t, 'chat_pdf_card.kept_version', 'Version {version} stays the delivered PDF', { version: kept.version });
}
