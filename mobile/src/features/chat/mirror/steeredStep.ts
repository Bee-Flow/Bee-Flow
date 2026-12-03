// GENERATED from agent-hub/src/components/chat/MessageItem/steeredStep.ts by scripts/gen-shared-mirror.mjs — do not edit
// A step that steered the assistant the right way, which the person does not read as a failure: a guard's refusal that
// carries `steer: <kind>` (server core/tools/toolOutcome.mts: the person's own file is changed, not rebuilt; the document
// a source already has; the selection; a picture nobody pointed at; a per-turn cap), stored as `steered: <kind>` on the
// row, and a PDF render that kept the delivered version or reached the render limit before any PDF (`delivered: false`,
// `kept`, `renderLimit`). One calm line in the person's language,
// never the text written for the model. Pure, read live from the result and after a reload from the stored row.
import type { TranslateFn } from '@/core/i18n';

import { isPlainObject, say, str } from './stepText';

const LINES: Readonly<Record<string, [string, string]>> = Object.freeze({
    own_file: ['chat_file_steps.steer_own_file', 'Your own file is changed, not rebuilt'],
    existing_document: ['chat_file_steps.steer_existing_document', 'Existing document used'],
    selection: ['chat_file_steps.steer_selection', 'Kept to your selection'],
    picture: ['chat_file_steps.steer_picture', 'Picture left as it was'],
    cap: ['chat_file_steps.steer_cap', 'Limit for this answer reached'],
});

const kindOf = (value: unknown): string | null => {
    const kind = str(value);
    return kind && Object.hasOwn(LINES, kind) ? kind : null;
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

/**
 * A PDF download that made no new PDF: null when it delivered one; else the version that stays (null when unnamed)
 * and whether it is because no delivered PDF exists yet (`none`: the render limit came before any PDF).
 */
function keptPdf(name: string, result: unknown, preview: unknown): { version: number | null; none: boolean } | null {
    if (name !== 'document_download') return null;
    if (isPlainObject(result)) {
        if (result.delivered !== false) return null;
        const kept = isPlainObject(result.kept) ? result.kept : null;
        return { version: typeof kept?.version === 'number' ? kept.version : null, none: !kept && isPlainObject(result.renderLimit) };
    }
    const text = str(result) || str(preview);
    if (!text) return null;
    const tight = text.split(' ').join('');
    if (!tight.includes('"delivered":false')) return null;
    // kept follows renderLimit within the preview's first 200 characters, so a preview without it has none.
    return { version: keptVersionInText(text), none: tight.includes('"renderLimit":') && !tight.includes('"kept"') };
}

/** The calm line of a step that steered the assistant, or null for any other step. */
export function steeredLine(entry: { name?: unknown; steered?: unknown; resultPreview?: unknown } | null | undefined, result: unknown, t: TranslateFn | null): string | null {
    const kind = (isPlainObject(result) ? kindOf(result.steer) : null) ?? kindOf(entry?.steered);
    if (kind) {
        const [key, fallback] = LINES[kind] as [string, string];
        return say(t, key, fallback);
    }
    const kept = keptPdf(str(entry?.name) || '', result, entry?.resultPreview);
    if (!kept) return null;
    if (kept.none) return say(t, 'chat_file_steps.steer_cap', 'Limit for this answer reached');
    return kept.version === null
        ? say(t, 'chat_pdf_card.kept_delivered', 'The delivered PDF stays as it was')
        : say(t, 'chat_pdf_card.kept_version', 'Version {version} stays the delivered PDF', { version: kept.version });
}
