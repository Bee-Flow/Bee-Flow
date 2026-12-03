/**
 * The image references in the arguments of the document tools
 * (integrations/documentBuilderTools.js), before the tool runs (./imageAssetRefs.mts):
 *
 *   document_write            bodyHtml: an own storage URL becomes the picture's bytes; an
 *   document_edit             replace_text   `asset:` reference stays (the document store keeps
 *                                            both apart from the markup, refusing one the
 *                                            caller may not use: stores/document/documentPictures.mts)
 *   template_fill_set_values  values: an image field's value, embedded
 *
 * A reference the caller may not use makes the call fail with a plain reason,
 * so the AI never stores a document with a picture that silently is not there.
 */

import { embedImageRefsInHtml, resolveImageValues } from './imageAssetRefs.mts';

type Args = Record<string, unknown>;

/** The arguments with every image reference embedded, or the tool's error. */
export async function embedDocumentToolImages(toolName: string, args: Args, userId: string | null | undefined): Promise<{ args: Args } | { error: string }> {
    if (!userId || !args || typeof args !== 'object') return { args };
    const field = toolName === 'document_write' ? 'bodyHtml' : toolName === 'document_edit' ? 'replace_text' : null;
    if (field) {
        const html = args[field];
        if (typeof html !== 'string') return { args };
        const out = await embedImageRefsInHtml(html, userId);
        if (out.problems.length > 0) return { error: `Nothing was written. ${out.problems.join(' ')}` };
        return { args: out.html === html ? args : { ...args, [field]: out.html } };
    }
    if (toolName === 'template_fill_set_values' && args.values && typeof args.values === 'object' && !Array.isArray(args.values)) {
        const out = await resolveImageValues(args.values as Record<string, unknown>, userId);
        if (out.problems.length > 0) return { error: `Nothing was stored. ${out.problems.join(' ')}` };
        return { args: { ...args, values: out.values } };
    }
    return { args };
}
