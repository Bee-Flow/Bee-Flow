/** Mask inline credentials before returning stored definitions to a builder. */
export const REDACTED = '[redacted]';

// Keys whose value is a secret by name. "key" alone is NOT here (a record field key, a
// keyField and a cacheKey are plain names); only the compound forms are.
const SECRET_KEY_RX = /(secret|password|passwd|passphrase|token|api[_-]?key|access[_-]?key|private[_-]?key|authorization|credential|bearer|cookie|subscription[-_]?key)/i;
const SECRET_QUERY_RX = /^(key|sig|signature|x-amz-signature|x-goog-signature)$/i;
const MAX_DEPTH = 40;

export function sensitiveParameter(name: string): boolean {
    return SECRET_QUERY_RX.test(name) || SECRET_KEY_RX.test(name);
}

function redactUrl(text: string): string {
    return text.replace(/\bhttps?:\/\/[^\s"'<>]+/gi, (raw) => {
        try {
            const url = new URL(raw);
            let changed = false;
            if (url.username || url.password) { url.username = ''; url.password = ''; changed = true; }
            for (const name of [...url.searchParams.keys()]) {
                if (sensitiveParameter(name)) { url.searchParams.set(name, REDACTED); changed = true; }
            }
            return changed ? url.toString() : raw;
        } catch {
            return REDACTED;
        }
    });
}

function maskField(key: string, value: unknown): boolean {
    if (value == null || value === '' || value === false) return false;
    if (typeof value === 'number' && /^max(?:Output|Completion)?Tokens$/i.test(key)) return false;
    return SECRET_KEY_RX.test(key);
}

/** A deep copy of `value` with secret-named keys and URL credentials replaced. Counts the hits. */
export function redactSecrets(value: unknown, hits: { n: number } = { n: 0 }, depth = 0): unknown {
    if (depth > MAX_DEPTH) { hits.n += 1; return REDACTED; }
    if (typeof value === 'string') {
        const out = redactUrl(value);
        if (out !== value) hits.n += 1;
        return out;
    }
    if (Array.isArray(value)) return value.map((v) => redactSecrets(v, hits, depth + 1));
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
            if (k === '__proto__') { hits.n += 1; continue; }
            if (maskField(k, v)) {
                out[k] = REDACTED;
                hits.n += 1;
            } else {
                out[k] = redactSecrets(v, hits, depth + 1);
            }
        }
        return out;
    }
    return value;
}
