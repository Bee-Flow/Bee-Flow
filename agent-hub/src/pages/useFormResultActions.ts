import { useCallback, type RefObject } from 'react';
import { formRequest } from '../api/typedRequest';
import { resultFilename, saveBlob } from '../components/forms/resultFile';

type ResultAction = () => Promise<void>;

interface Options {
    token: string | null;
    /** The journey's session id, kept after the closing page drops it from the URL. */
    sessionRef: RefObject<string | null>;
    /** The closing page; its title names the downloaded file. */
    ending: { title?: string | null } | null | undefined;
    authenticated: boolean;
    webpagesEnabled: boolean;
}

/**
 * The closing page's server-side result actions (BFSF-419): Word/PDF,
 * Save to Notebook and Save as Webpage, all on the closing page's OWN TEXT
 * rather than a generated file. The server reads that text back from the run,
 * so nothing but the session rides along: the visitor keeps exactly what
 * their journey produced.
 *
 * Like the rest of PublicFormPage, these calls do not redirect. The page is
 * built to work for an anonymous visitor too. That is also why each action is
 * `null` when the visitor may not use it — the export bar's "no handler ⇒ no
 * button" rule hides it instead of wiring one that can only 401.
 */
export default function useFormResultActions({ token, sessionRef, ending, authenticated, webpagesEnabled }: Options): {
    saveToNotebook: ResultAction | null;
    saveAsWebpage: ResultAction | null;
    downloadAs: ((format: 'docx' | 'pdf') => Promise<void>) | null;
} {
    const resultParams = useCallback(() => {
        const sid = sessionRef.current;
        if (!sid) throw new Error('This result is no longer available.');
        return { token: String(token), sid };
    }, [token, sessionRef]);

    /** POST, then go to what was made. A hard navigation: this page has no router of its own. */
    const saveTo = useCallback(async (path: 'notebook' | 'webpage', idKey: string, appPath: string, failure: string) => {
        const r = await formRequest(`POST /api/automation/form/{token}/s/{sid}/${path}`, {
            params: resultParams(), init: { headers: { Accept: 'application/json' } },
        });
        const body = await r.json().catch(() => ({}));
        if (!r.ok || !body?.[idKey]) throw new Error(body?.error || failure);
        window.location.href = `${appPath}/${body[idKey]}`;
    }, [resultParams]);

    const saveToNotebook = useCallback(
        () => saveTo('notebook', 'notebookId', '/app/studio/documents/notebook', 'Could not save this to Notebooks.'),
        [saveTo],
    );
    const saveAsWebpage = useCallback(
        () => saveTo('webpage', 'webpageId', '/app/apps/webpages', 'Could not save this as a webpage.'),
        [saveTo],
    );

    /** Word or PDF, rendered by the server from the run's result, handed over as a Blob. */
    const downloadAs = useCallback(async (format: 'docx' | 'pdf') => {
        const r = await formRequest('GET /api/automation/form/{token}/s/{sid}/export/{format}', {
            params: { ...resultParams(), format },
        });
        if (!r.ok) {
            const body = await r.json().catch(() => ({}));
            throw new Error(body?.error || 'Could not create this file.');
        }
        saveBlob(await r.blob(), resultFilename(ending?.title, format));
    }, [resultParams, ending]);

    return {
        saveToNotebook: authenticated ? saveToNotebook : null,
        saveAsWebpage: authenticated && webpagesEnabled ? saveAsWebpage : null,
        downloadAs: authenticated ? downloadAs : null,
    };
}
