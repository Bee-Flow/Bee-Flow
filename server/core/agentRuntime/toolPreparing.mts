/**
 * Which tools stream their input as it is written.
 *
 * A tool that takes a long body (a document, a page, code) can take many seconds to write. Claude buffers a tool's
 * input by default, so the chat only learns of the call late; for these tools the input streams as it is written, and
 * the chat announces the call while it is still being written (core/tools/toolPending.mts).
 */

/** The argument fields that carry a long body. */
const CONTENT_FIELDS = ['content', 'bodyHtml', 'html', 'css', 'js', 'code', 'markdown', 'body', 'text', 'script'] as const;

/**
 * Does this tool's JSON schema take a long body (a top-level string field
 * named like `content`, `bodyHtml`, `code`)? Such tools are the ones whose
 * input is worth streaming as it is generated.
 */
export function takesLongBody(schema: unknown): boolean {
    const properties = (schema as { properties?: Record<string, { type?: unknown } | null> } | null)?.properties;
    if (!properties || typeof properties !== 'object') return false;
    return CONTENT_FIELDS.some((field) => {
        const prop = properties[field];
        return !!prop && (prop.type === 'string' || (Array.isArray(prop.type) && prop.type.includes('string')));
    });
}

/**
 * Claude's fine-grained tool streaming for a tool that takes a long body: its
 * input arrives as it is written instead of in late, buffered chunks, so the
 * chat can show it being written. Other tools keep the buffered default.
 * https://platform.claude.com/docs/en/agents-and-tools/tool-use/fine-grained-tool-streaming
 */
export function eagerInputStreamingFor(schema: unknown): { eager_input_streaming?: true } {
    return takesLongBody(schema) ? { eager_input_streaming: true } : {};
}
