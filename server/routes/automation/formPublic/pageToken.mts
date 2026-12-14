import { createHash } from 'node:crypto';
import { issueCsrf, verifyCsrf } from '../../../auth/publicShareToken.js';

type Form = { token: string; visitorId?: string | null; automation: { version?: number | null } };
type Page = { session: { id: string }; run: { id: string }; stepId: string };

/** Two pages can use the same field names. A form rendered in another tab
 * must not answer a later page, even when the field types still match. */
function scope(form: Form, page?: Page | null): [string, string] {
    const key = page ? `${form.token}:${page.session.id}` : form.token;
    const source = page ? [page.run.id, page.stepId] : [form.automation.version];
    const hash = createHash('sha256').update(JSON.stringify([form.visitorId, ...source])).digest('hex');
    return [key, hash];
}

export function uploadScope(page: Page) {
    return JSON.stringify([page.session.id, page.run.id, page.stepId]);
}

export function pageToken(form: Form, page?: Page | null): string {
    return issueCsrf(...scope(form, page));
}

export function matchesPage(csrf: string, form: Form, page?: Page | null): boolean {
    return verifyCsrf(csrf, ...scope(form, page));
}
