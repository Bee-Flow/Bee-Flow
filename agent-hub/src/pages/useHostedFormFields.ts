import { useCallback, type RefObject } from 'react';
import { apiUrl, formRequest } from '../api/typedRequest';
import { getSessionToken } from '../utils/helpers';
import { saveBlob } from '../components/forms/resultFile';
import type { FormFieldDef } from '../components/forms/PublicFormRenderer.types';

interface Options {
    token: string | null;
    csrf: string | null;
    sessionRef: RefObject<string | null>;
    fileSidRef: RefObject<string | null>;
}

export default function useHostedFormFields({ token, csrf, sessionRef, fileSidRef }: Options) {
    // Where a `download` field's file lives. Built HERE rather than sent by the
    // server, because the link is scoped to this token + session and the page is
    // the only thing that knows both.
    const downloadHref = useCallback((field: FormFieldDef & { fileId?: string }) => {
        // `fileSidRef`, not `sessionRef`: the closing page has already dropped
        // the resume session by the time it renders. The session row itself
        // lives on server-side until it expires, so the link keeps working.
        const sid = fileSidRef.current;
        if (!field?.fileId || !sid) return null;
        const params = { token: String(token), sid, fileId: field.fileId };
        const route = 'GET /api/automation/form/{token}/s/{sid}/file/{fileId}';
        if (!getSessionToken()) return apiUrl(route, { params });
        // A link cannot attach the iframe session header. Keep credentials
        // out of the URL and reject an HTML login page posing as a file.
        return async () => {
            const file = await formRequest(route, { params, init: { signal: AbortSignal.timeout(120_000) } });
            if (!file.ok || file.headers?.get('Content-Type')?.includes('text/html')) throw new Error('File unavailable');
            saveBlob(await file.blob(), field.filename || 'download');
        };
    }, [token, fileSidRef]);

    /**
     * "Open in Notebooks" — the server copies the document into a new notebook
     * and answers with its id; we go there.
     *
     * Same token + session scoping as downloadHref, for the same reason: the
     * server will only hand over a file that belongs to THIS visitor's journey.
     * A hard navigation rather than an in-app one, because this component also
     * renders standalone and has no router of its own.
     */
    const openInNotebooks = useCallback(async (field: FormFieldDef & { fileId?: string }) => {
        const sid = fileSidRef.current;
        if (!field?.fileId || !sid) throw new Error('This document is no longer available.');
        const r = await formRequest('POST /api/automation/form/{token}/s/{sid}/file/{fileId}/notebook', {
            params: { token: String(token), sid, fileId: field.fileId },
            init: { headers: { Accept: 'application/json' } },
        });
        const body = await r.json().catch(() => ({}));
        if (!r.ok || !body?.notebookId) throw new Error(body?.error || 'Could not open this in Notebooks.');
        window.location.href = `/app/studio/documents/notebook/${body.notebookId}`;
    }, [token, fileSidRef]);

    const upload = useCallback(async (file: File, field: string) => {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('field', field);
        fd.append('csrf', csrf || '');
        // A later page's upload is checked against THAT page's declared fields,
        // so the server needs to know which page we are on.
        if (sessionRef.current) fd.append('sessionId', sessionRef.current);
        const r = await formRequest('POST /api/automation/form/{token}/upload', {
            params: { token: String(token) }, init: { body: fd, signal: AbortSignal.timeout(120_000) },
        });
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || 'Upload failed');
        return body;
    }, [token, csrf, sessionRef]);

    /**
     * An `app_pick` question's search box.
     *
     * The browser sends a FIELD NAME and a search term — never an app, never a
     * tool. Which app that field means, and whether this person may search it,
     * are both answered on the server from the declaration; a refusal ("not
     * connected for your account") comes back as `error` on a 200, because it is
     * something to print beside the box rather than a failure of the request.
     */
    const searchApp = useCallback(async (field: FormFieldDef, query: string) => {
        const r = await formRequest('POST /api/automation/form/{token}/pick', {
            params: { token: String(token) },
            init: { signal: AbortSignal.timeout(30_000) },
            body: {
                field: field.name,
                query,
                csrf: csrf || '',
                // Like the upload call: a later page's search is checked
                // against THAT page's declared fields.
                ...(sessionRef.current ? { sessionId: sessionRef.current } : {}),
            },
        });
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || 'That app could not be searched.');
        return body;
    }, [token, csrf, sessionRef]);

    return { downloadHref, openInNotebooks, upload, searchApp };
}
