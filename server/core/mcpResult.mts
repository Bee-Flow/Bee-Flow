/** Shared boundary for remote organisation connections and platform servers.
 * Keep UI metadata out of the model's answer and credentials out of both. */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { featureModule } = nodeRequire('./featureModules.js') as typeof import('./featureModules.js');

export const MAX_RESULT_CHARS = 30_000;

export function scrubSecrets(text: unknown, secretObject: unknown) {
    const out = String(text ?? '');
    const values: string[] = [];
    if (!secretObject || typeof secretObject !== 'object') return out;
    for (const value of Object.values(secretObject)) {
        if (typeof value !== 'string' || value.length < 6) continue;
        values.push(value);
        // Escaped credentials inside a JSON message or a UI resource.
        const escaped = JSON.stringify(value).slice(1, -1);
        if (escaped !== value) values.push(escaped);
    }
    if (!values.length) return out;
    // The feature owns the canonical literal, base64, base64url and URL
    // scrubber. Look it up on use to keep the runner dependency lazy.
    return featureModule('integrations/customIntegrationRunner').scrubSecrets(out, values);
}

export function connectionError(err: unknown, secretObject: unknown) {
    const status = (err as { status?: number } | null)?.status;
    if (Number.isInteger(status)) return new Error(`MCP request failed (HTTP ${status}).`);
    return new Error(capResultChars(scrubSecrets(err instanceof Error ? err.message : String(err), secretObject), 512));
}

export function capResultChars(text: unknown, max = MAX_RESULT_CHARS) {
    const s = String(text ?? '');
    if (s.length <= max) return s;
    const marker = `\n…[truncated ${s.length - max} of ${s.length} chars]`;
    return s.slice(0, Math.max(0, max - marker.length)) + marker;
}

interface Result {
    content?: { type: string; text?: string; data?: string }[];
    structuredContent?: unknown;
    _meta?: unknown;
}

/** Never fall back to serializing the app's private _meta payload. */
export function extractTextContent(result: Result | null | undefined) {
    try {
        if (Array.isArray(result?.content)) {
            const text = result.content.filter(c => c?.type === 'text').map(c => c.text).join('\n');
            return text || (result.structuredContent !== undefined ? JSON.stringify(result.structuredContent) : '');
        }
        if (result && typeof result === 'object' && '_meta' in result) {
            const { _meta, ...visible } = result;
            return JSON.stringify(visible);
        }
        return JSON.stringify(result) ?? '';
    } catch { return ''; }
}
