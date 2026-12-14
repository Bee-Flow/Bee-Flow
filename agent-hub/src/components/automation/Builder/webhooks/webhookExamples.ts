import type { Webhook } from './useWebhooks';

// A URL may contain an apostrophe. Keep its contents inside one shell argument.
const quoted = (text: string) => text.replaceAll("'", "'\\''");

/**
 * The absolute endpoint for a webhook row.
 *
 * The server now sends `url` on every row (routes/automation/webhooksAndRunOps),
 * built from PUBLIC_BASE_URL or the request origin. The local fallback keeps
 * older cached responses working.
 */
export function webhookUrl(wh: Webhook | null | undefined): string {
    if (wh?.url) return wh.url;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `${origin}/api/automation/webhook/${encodeURIComponent(wh?.id || '')}`;
}

/**
 * A complete, runnable signed-request template.
 *
 * The signature covers `nonce + "\n" + body`, NOT the body alone — that is what
 * `routes/automation/events.js` verifies. Signing only the body (as this used
 * to) produced a snippet that ALWAYS 401'd with "Bad signature", so nobody
 * could get a webhook working from the UI at all (BFSF-320).
 *
 * `printf '%s\n%s'` is deliberate: `echo` would append a trailing newline that
 * is not part of the signed message.
 */
export function buildCurlSnippet(url: string, secret: string): string {
    return [
        `BODY='{}'`,
        `NONCE=$(openssl rand -hex 16)`,
        `SIG="sha256=$(printf '%s\\n%s' "$NONCE" "$BODY" | openssl dgst -sha256 -hmac '${quoted(secret)}' -hex | awk '{print $2}')"`,
        `curl -X POST '${quoted(url)}' \\`,
        `  -H 'Content-Type: application/json' \\`,
        `  -H "X-BeeFlow-Signature: $SIG" \\`,
        `  -H "X-BeeFlow-Nonce: $NONCE" \\`,
        `  --data "$BODY"`,
    ].join('\n');
}

/** Does this webhook take a header token instead of a signature? */
export function isHeaderToken(wh: Pick<Webhook, 'authMode'> | null | undefined): boolean {
    return wh?.authMode === 'header_token';
}

/**
 * A runnable request for a webhook in header-token mode: the token in
 * `Authorization: Bearer`, never in the URL (the server ignores a query-string
 * token). A nonce is optional; when sent, the same one is refused a second time.
 */
export function buildTokenCurlSnippet(url: string, token: string): string {
    return [
        `NONCE=$(openssl rand -hex 16)`,
        `curl -X POST '${quoted(url)}' \\`,
        `  -H 'Content-Type: application/json' \\`,
        `  -H 'Authorization: Bearer ${quoted(token)}' \\`,
        `  -H "X-BeeFlow-Nonce: $NONCE" \\`,
        `  --data '{}'`,
    ].join('\n');
}

/**
 * A placeholder the same width as the real secret so masking doesn't reflow the
 * row. The last 4 characters stay visible so users can sanity-check they are
 * looking at the right secret without revealing it.
 */
export function maskSecret(secret: unknown): string {
    const s = String(secret || '');
    if (s.length <= 8) return '••••••••';
    return `${'•'.repeat(Math.max(0, s.length - 4))}${s.slice(-4)}`;
}
