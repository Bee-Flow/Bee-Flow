// The server's answer to a request it no longer accepts from this build: 426 with the code
// `client_update_required`. A route with the transport seal (api/pqSeal.ts) gives it to a request
// that arrived without one once the server's transition window has closed, which in the browser
// means the page on screen is older than the server behind it. The way out is a reload, and
// this is the one sentence that says so, for every screen that shows such a refusal.

import type { TranslateFn } from '../hooks/useTranslation';

export const CLIENT_UPDATE_CODE = 'client_update_required';

/** The sentence to show for a refusal with this `code`, or null when the code is another one. */
export function clientUpdateTextForCode(t: TranslateFn, code: unknown): string | null {
    if (code !== CLIENT_UPDATE_CODE) return null;
    return t('login.client_update_required', 'This version of Bee Flow is out of date. Reload the page to get the current version, then try again.');
}

/** The same, read from the parsed body of an answer (or of a caught refusal). */
export function clientUpdateText(t: TranslateFn, body: unknown): string | null {
    return clientUpdateTextForCode(t, typeof body === 'object' && body !== null ? (body as { code?: unknown }).code : undefined);
}
