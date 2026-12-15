import type { FormListRow } from './FormsStudio.types';

/**
 * `'live' | 'off' | 'unknown'` — a THREE-valued read of a two-valued field.
 *
 * The server sends `live: isActive && !isDraft`. If a row ever arrives without
 * it, neither claim is available: "Live" would promise a working link,
 * "Not live" would tell someone a form that may be collecting submissions is
 * switched off. So the absence gets said out loud instead of rounded to
 * whichever answer is more comfortable.
 */
export function formLiveness(form: { live?: boolean } | null | undefined) {
    if (form?.live === true) return 'live';
    if (form?.live === false) return 'off';
    return 'unknown';
}

/**
 * Only a hosted form link belongs in the clipboard. If the directory also
 * supplied the page id, the two must describe the same page.
 */
export function publicFormPath(form: { url?: string; id?: string } | null | undefined) {
    const id = form?.id;
    if (typeof id === 'string' && /^[a-z0-9_-]+$/i.test(id)) return `/f/${id}`;
    const url = form?.url;
    return typeof url === 'string' && /^\/f\/[a-z0-9_-]+$/i.test(url) ? url : null;
}

/** Whether THIS caller can open the automation behind a form. True, never "not false". */
export function canOpenAutomation(form: { mine?: boolean; canManage?: boolean; automationId?: string } | null | undefined) {
    return form?.mine === true && form.canManage === true && typeof form.automationId === 'string' && !!form.automationId;
}

/**
 * The rows out of a `GET /api/automation/forms` body — or a throw.
 *
 * Deliberately NOT `Array.isArray(body?.forms) ? body.forms : []`. That idiom
 * turns every answer this screen cannot read into an organisation with no
 * forms, which is the one wrong number this directory must never show. A body
 * that is not the promised shape is a failed read and is routed to the error
 * banner with everything else that failed.
 */
export function readFormsPayload(body: { forms?: unknown } | null | undefined) {
    if (!body || !Array.isArray(body.forms)) {
        // `unreadable` keeps the technical sentence out of the banner: the
        // screen shows its own translated "could not load" line for this, and
        // reserves the raw message for what the SERVER said (a 403's reason is
        // worth reading; "not { forms: [...] }" is not).
        throw Object.assign(new Error('GET /api/automation/forms did not answer { forms: [...] }'), { unreadable: true });
    }
    return body.forms.filter(Boolean);
}

/** `GET /api/automation/forms/:automationId` → the directory row, or null. */
export function readFormPayload(body: { form?: FormListRow | null } | null | undefined) {
    const f = body?.form;
    return f && typeof f === 'object' && typeof f.automationId === 'string' && f.automationId ? f : null;
}

/** Whether THIS caller may open the Form page: the owner, or a reader of its answers table. */
export function canOpenForm(form: { mine?: boolean; canManage?: boolean; automationId?: string; answers?: { grade?: string | null } | null } | null | undefined) {
    return canOpenAutomation(form) || (!!form?.answers?.grade && typeof form?.automationId === 'string' && !!form.automationId);
}
