/**
 * Which documents an answer filled in from a template, read off the turn's
 * template-fill tool steps (the web's chat/MessageItem/templateFillResults.ts).
 * Every answer of those tools starts with `{"documentId":"…"`, so the id
 * survives both the live result and the short preview a saved turn keeps.
 * `revision` counts the results per document: a new one in a live turn makes
 * the form read the document again.
 */

const TEMPLATE_FILL_TOOLS = new Set(['template_fill_start', 'template_fill_set_values', 'template_fill_status', 'template_fill_finish']);
const ID_MARK = '"documentId":"';
const MAX_ID = 100;

export interface TemplateFillRef {
    documentId: string;
    revision: number;
}

/** A tool step as the chat keeps it: the whole result while live, the preview once saved. */
export interface FillToolStep {
    name: string;
    result?: unknown;
    resultPreview?: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function idInText(text: string): string | null {
    const at = text.indexOf(ID_MARK);
    if (at === -1) return null;
    const start = at + ID_MARK.length;
    const end = text.indexOf('"', start);
    if (end === -1 || end - start > MAX_ID || end === start) return null;
    return text.slice(start, end);
}

function documentIdOf(result: unknown): string | null {
    if (isObject(result)) return typeof result.documentId === 'string' && result.documentId ? result.documentId : null;
    return typeof result === 'string' ? idInText(result) : null;
}

export function templateFillRefs(steps: readonly FillToolStep[] | undefined): TemplateFillRef[] {
    const fills = (steps ?? []).filter((s) => TEMPLATE_FILL_TOOLS.has(s.name));
    // A live turn carries the whole results: they count when there are any.
    const live = fills.some((s) => s.result !== undefined);
    const ids = fills.map((s) => documentIdOf(live ? s.result : s.resultPreview));
    const byDoc = new Map<string, number>();
    for (const id of ids) if (id) byDoc.set(id, (byDoc.get(id) ?? 0) + 1);
    return [...byDoc].map(([documentId, revision]) => ({ documentId, revision }));
}
