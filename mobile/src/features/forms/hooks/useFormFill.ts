/**
 * Filling a form in — the journey of the web's PublicFormPage.jsx, natively.
 *
 * Page one is loaded (or a journey already under way is picked up by its
 * session id), the answers are sent, and while the automation works the session
 * is polled until it pauses for another page, ends, or fails. The phases are
 * model/fillSession.ts; this hook only runs the effects that move between
 * them, and hands the screen the calls a page needs: send, upload a file,
 * search an app, and hand over what the automation produced.
 */

import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';

import { ApiError } from '@/core/api/client';

import {
    getFillForm,
    getFillSession,
    openFileInNotebooks,
    saveEndingToNotebook,
    searchPickRecords,
    shareFillFile,
    submitFillPage,
    uploadFillFile,
} from '../api/fill';
import { hostedSubmission } from '../mirror/hostedSubmission';
import { answersBody } from '../model/contract';
import { applySession, checkAgain, failedToStart, INITIAL_FILL, resuming, slowed, started, submitted, type FillState } from '../model/fillSession';
import type { Answers, FillField, FillUploadFile, PickResults, UploadedFile } from '../model/fillTypes';
import { newNonce, nextPollDelay, POLL_CEILING_MS, POLL_MIN_MS, SESSION_RE, submitDelay } from '../model/fillValues';

type SetFill = Dispatch<SetStateAction<FillState>>;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function startFailure(err: unknown): 'missing' | 'offline' {
    const status = err instanceof ApiError ? err.status : null;
    return status === 403 || status === 404 || status === 410 ? 'missing' : 'offline';
}

/** A transient failure must not silently start a new form instead of
 * restoring a journey the visitor already submitted. */
function useFillLoad(token: string, resumeSid: string | null, setState: SetFill) {
    const resume = useRef(resumeSid && SESSION_RE.test(resumeSid) ? resumeSid : null);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const abort = new AbortController();
        const { signal } = abort;
        void (async () => {
            const sid = resume.current;
            try {
                if (sid) {
                    const session = await getFillSession(token, sid, signal);
                    if (signal.aborted) return;
                    const current = resuming(INITIAL_FILL, sid);
                    setState(session ? applySession(current, session, Date.now()) : failedToStart(current, 'offline'));
                    return;
                }
                const start = await getFillForm(token, signal);
                if (!signal.aborted) setState(started(INITIAL_FILL, start, Date.now()));
            } catch (err) {
                if (!signal.aborted) setState((s) => failedToStart(s, startFailure(err)));
            }
        })();
        return () => abort.abort();
    }, [token, setState, attempt]);
    return () => {
        setState(INITIAL_FILL);
        setAttempt(n => n + 1);
    };
}

/** While the automation works: poll, easing off, until it answers something other than "working". */
function useFillPoll(token: string, state: FillState, setState: SetFill) {
    const { status, sessionId } = state;
    useEffect(() => {
        if (status !== 'working' || !sessionId) return undefined;
        let alive = true;
        const abort = new AbortController();
        let delay = POLL_MIN_MS;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const startedAt = Date.now();
        const tick = async () => {
            if (!alive) return;
            if (Date.now() - startedAt > POLL_CEILING_MS) {
                setState(slowed);
                return;
            }
            const next = await getFillSession(token, sessionId, abort.signal);
            if (!alive) return;
            // A dropped poll is not fatal: the automation keeps going either way.
            if (next) setState((s) => applySession(s, next, Date.now()));
            if (next && next.state !== 'working') return;
            delay = nextPollDelay(delay);
            timer = setTimeout(() => void tick(), delay);
        };
        timer = setTimeout(() => void tick(), POLL_MIN_MS);
        return () => {
            alive = false;
            abort.abort();
            if (timer) clearTimeout(timer);
        };
    }, [status, sessionId, token, setState]);
}

export interface FormFill {
    state: FillState;
    /** Send the page's answers; throws an ApiError whose body may carry `fields`. */
    submit: (fields: readonly FillField[], values: Answers) => Promise<void>;
    upload: (field: FillField, file: FillUploadFile, onProgress?: (fraction: number) => void) => Promise<UploadedFile>;
    searchApp: (field: FillField, query: string) => Promise<PickResults>;
    shareFile: (field: FillField) => Promise<void>;
    openInNotebooks: (field: FillField) => Promise<string | null>;
    saveToNotebook: () => Promise<string | null>;
    retryLoad: () => void;
    checkAgain: () => void;
}

export function useFormFill(token: string, resumeSid: string | null = null): FormFill {
    const [state, setState] = useState<FillState>(INITIAL_FILL);
    const retryLoad = useFillLoad(token, resumeSid, setState);
    useFillPoll(token, state, setState);
    // One nonce per rendered page: a double tap is "already got that", a new page mints a new one.
    const nonce = useMemo(() => (state.page ? newNonce() : ''), [state.page]);
    const fileSid = state.fileSessionId ?? '';
    return {
        state,
        submit: async (fields, values) => {
            const wait = state.sessionId ? 0 : submitDelay(state.receivedAt, Date.now());
            if (wait) await sleep(wait);
            const body = hostedSubmission(answersBody(fields, values), { csrf: state.csrf, issuedAt: state.issuedAt, nonce });
            const ack = await submitFillPage(token, state.sessionId, body);
            setState((s) => submitted(s, ack));
        },
        upload: (field, file, onProgress) =>
            uploadFillFile({ token, field: field.name, csrf: state.csrf, sessionId: state.sessionId, maxSizeMb: field.maxSizeMb }, file, onProgress),
        searchApp: (field, query) => searchPickRecords(token, { field: field.name, query, csrf: state.csrf, sessionId: state.sessionId }),
        shareFile: (field) => shareFillFile(token, fileSid, field),
        openInNotebooks: (field) => openFileInNotebooks(token, fileSid, field.fileId),
        saveToNotebook: () => saveEndingToNotebook(token, fileSid, state.ending?.description ?? '', state.ending?.title ?? ''),
        retryLoad,
        checkAgain: () => setState(checkAgain),
    };
}
