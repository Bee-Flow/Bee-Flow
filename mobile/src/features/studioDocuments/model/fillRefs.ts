/**
 * Which documents an answer filled in from a template, read off the turn's
 * template-fill tool steps: the web's own rule (mirror/templateFillResults.ts)
 * over the phone's steps, which carry the whole result while live and the
 * short preview once saved.
 */

import { templateFillRefs as refsOf, type TemplateFillRef } from '../mirror/templateFillResults';

export type { TemplateFillRef };

/** A tool step as the chat keeps it: the whole result while live, the preview once saved. */
export interface FillToolStep {
    name: string;
    result?: unknown;
    resultPreview?: string;
}

const TEMPLATE_FILL_TOOLS = new Set(['template_fill_start', 'template_fill_set_values', 'template_fill_status', 'template_fill_finish']);

export function templateFillRefs(steps: readonly FillToolStep[] | undefined): TemplateFillRef[] {
    const fills = (steps ?? []).filter((s) => TEMPLATE_FILL_TOOLS.has(s.name));
    return refsOf(
        fills.filter((s) => s.result !== undefined),
        fills,
    );
}
