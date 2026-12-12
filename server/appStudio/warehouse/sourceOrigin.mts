/**
 * Where a source reads and with what: the host and the saved connection of a REST source, the
 * integration and tool of an integration source, the file of a file source. A confirmation is for
 * exactly this, so the chat's confirmation card (heldSources.mts), the AI's refusal before the
 * owner confirmed (sourceReadTools.mts) and the Sources tab (warehouseService.mts) all name it.
 *
 * Pure: no imports.
 */

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const textOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
export const quoted = (t: unknown): string => `"${String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)}"`;

const hostOf = (url: unknown): string | null => {
    if (typeof url !== 'string' || !url) return null;
    try { return new URL(url).host || null; } catch { return url.slice(0, 80); }
};

export type SourceOrigin = { host: string | null; connection: string | null; integration: string | null; tool: string | null; file: string | null };

export function originOf(c: Obj): SourceOrigin {
    const file = isObject(c.file) ? c.file : {};
    return {
        host: c.kind === 'rest' ? hostOf(c.url) : null,
        connection: c.kind === 'rest' && isObject(c.auth) ? textOrNull(c.auth.credentialProvider) : null,
        integration: c.kind === 'integration_tool' ? textOrNull(c.integrationId) : null,
        tool: c.kind === 'integration_tool' ? textOrNull(c.tool) : null,
        // The name it was uploaded with; a source saved before names kept none.
        file: c.kind === 'file' ? textOrNull(file.fileName) : null,
    };
}

/** The sentence a card or a refusal names it with. */
export function whereItReads(kind: unknown, c: Obj): string {
    const o = originOf({ ...c, kind });
    if (kind === 'rest') {
        return `It reads ${o.host ? `from ${quoted(o.host)}` : 'from an address not given yet'}${o.connection ? ` and signs in there with your saved connection ${quoted(o.connection)}` : ' without a saved connection'}.`;
    }
    if (kind === 'integration_tool') return `It reads with the integration ${quoted(o.integration)}${o.tool ? `, tool ${quoted(o.tool)}` : ''}, signed in as you.`;
    if (kind === 'file') return o.file ? `It reads the uploaded file ${quoted(o.file)}.` : 'It reads a file uploaded to the app.';
    return '';
}
