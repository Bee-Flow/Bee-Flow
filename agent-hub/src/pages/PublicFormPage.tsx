import { useCallback, useEffect, useRef, useState } from 'react';
import { hostedSubmission } from '../components/forms/hostedSubmission';
import useFormResultActions from './useFormResultActions';
import { FormSessionNotice, TestLinkBanner } from './PublicFormNotices';
import PublicFormRenderer, { FormEndingView, FormWaitingView } from '../components/forms/PublicFormRenderer';
import useTranslation from '../hooks/useTranslation';
import useHostedFormFields from './useHostedFormFields';
import { applySessionState, currentLook, fetchSession, firstPage, journeyLook, readSessionFromUrl, pollJourney, postFormAnswers, writeSessionToUrl, type PageState } from './publicFormSession';
import type { FormDef } from '../components/forms/PublicFormRenderer.types';
import { canvasVars, formWidthClass } from '../components/forms/formStyleVars';

/**
 * The hosted form view at `/app/forms/<token>` also serves links opened
 * through `/f/<token>`. Membership and audience checks run on every request.
 *
 *   • formRequest uses the actual embed prefix and the session header when
 *     available. A refusal stays on this page without a login redirect.
 *   • It stamps `data-theme` on <html> itself. `:root` in index.css is the DARK
 *     palette; the light values live under `[data-theme="light"]`, which only
 *     applyThemeToDocument sets — and that never runs for an anonymous visitor.
 *     Without this every "light" form would render dark.
 *   • The token is private. An unknown, paused or inaccessible form is one
 *     indistinguishable "not found" — never a hint that the URL was once real.
 *
 * MULTI-PAGE. An automation can pause at a `form_page` step. The visitor never
 * leaves this URL: submitting returns a session id, the page polls it, and
 * whatever comes back — another page, a closing summary, or a failure — is
 * rendered here. The session id is mirrored into `?s=…` so a reload resumes
 * the journey instead of restarting it at page one.
 *
 * The closing page KEEPS `?s=` (BFSF-419). Its result (a blog post, a summary)
 * often exists nowhere else the visitor can reach, so a reload, the back
 * button or the browser history has to bring it back for as long as the
 * session lives (the server periodically extends active sessions). "Start again" is the
 * explicit way to a fresh journey, and the one place that drops `?s=`.
 *
 * `authenticated` says whether the caller already knows this visitor is a
 * signed-in Bee Flow member — today that is always true, because /f/<token>
 * redirects into the workspace (App.jsx) and this page only ever renders
 * inside AgentHub, where `user` is already known. It stays a prop rather than
 * something this component checks itself so the anonymous rules above hold:
 * no authFetch, no whoami round trip that could 401. It gates the closing
 * page's server-side result actions (Word/PDF, Save to Notebook, Save as
 * Webpage) — they need a signed-in owner — so flipping PUBLIC_FORMS_ENABLED
 * back to a genuinely anonymous visitor degrades those buttons rather than
 * breaking; .txt and Copy keep working.
 *
 * `webpagesEnabled` says whether this workspace has Webpages at all (the same
 * entitlement as the /api/webpages gate); without it "Save as Webpage" is not
 * offered.
 *
 * Phases: loading → form → working → [waiting_decision →] form (page N) → done | error | expired.
 */
interface PublicFormPageProps {
    token: string | null;
    authenticated?: boolean;
    webpagesEnabled?: boolean;
}

export default function PublicFormPage(props: PublicFormPageProps) {
    return <FormJourney key={props.token} {...props} />;
}

function FormJourney({ token, authenticated = false, webpagesEnabled }: PublicFormPageProps) {
    const [state, setState] = useState<PageState>({ status: 'loading', form: null, csrf: null, issuedAt: 0, ending: null });
    // The session id lives in a ref as well as in state: the poll loop closes
    // over it, and re-creating the loop on every render would restart the timer.
    const [initialSession] = useState(readSessionFromUrl);
    const sessionRef = useRef(initialSession);
    const [sessionId, setSessionId] = useState(initialSession);
    // The session id kept purely for FETCHING FILES, which outlives the one
    // above. `setSession(null)` fires the moment the journey reports `done` —
    // and `done` is exactly the page a download lives on. Sharing one ref meant
    // the closing page built no link at all.
    const fileSidRef = useRef(initialSession);

    const setSession = useCallback((sid: string | null, { keepUrl = false } = {}) => {
        sessionRef.current = sid;
        if (sid) fileSidRef.current = sid;
        setSessionId(sid);
        if (!keepUrl) writeSessionToUrl(sid);
    }, []);
    // Bumped by "Start again" to load page one afresh.
    const [restart, setRestart] = useState(0);
    // A test link's page (Test banner), and "not live yet" for an editor (409 form_not_live).
    const [notLive, setNotLive] = useState<{ automationId: string | null } | null>(null);
    const { t } = useTranslation();

    // ── Page one, or resume an in-flight session after a reload ────────────
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        (async () => {
            try {
                // A `?s=` in the URL means this browser was already mid-journey.
                // Ask the session first; only fall back to page one if it is
                // gone, so a reload does not silently re-submit the first page.
                if (sessionRef.current) {
                    const resumed = await fetchSession(token, sessionRef.current, signal);
                    if (signal.aborted) return;
                    if (resumed) { applySessionState(resumed, setState, setSession); return; }
                    setSession(null);
                }
                const result = await firstPage(token, signal);
                if (signal.aborted) return;
                setNotLive(result.notLive);
                if (result.page) applySessionState(result.page, setState, setSession);
                else setState(s => ({ ...s, status: 'missing' }));
            } catch {
                if (!signal.aborted) setState(s => ({ ...s, status: 'offline' }));
            }
        })();
        return () => controller.abort();
    }, [token, setSession, restart]);

    // ── Poll while the automation is working ─────────────────────────────────
    useEffect(() => {
        if (state.status !== 'working' || !sessionId) return undefined;
        return pollJourney(token, sessionId, setState, setSession);
    }, [state.status, sessionId, token, setSession]);

    // The author's theme and style, remembered: every screen of one journey
    // should look like the same product (publicFormSession.currentLook).
    const { theme, formStyle } = currentLook(state);
    const appearance = (theme?.appearance || 'auto') as string;
    useEffect(() => {
        if (typeof document === 'undefined') return undefined;
        const root = document.documentElement;
        const previous = root.getAttribute('data-theme');
        const resolved = appearance === 'auto'
            ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
            : appearance;
        root.setAttribute('data-theme', resolved);
        return () => {
            if (previous === null) root.removeAttribute('data-theme');
            else root.setAttribute('data-theme', previous);
        };
    }, [appearance]);

    const { downloadHref, openInNotebooks, upload, searchApp } = useHostedFormFields({
        token, csrf: state.csrf, sessionRef, fileSidRef,
    });

    // The export bar's Word/PDF, Notebook and Webpage actions (BFSF-419).
    // `fileSidRef` for the same reason as downloadHref above.
    const { saveToNotebook, saveAsWebpage, downloadAs } = useFormResultActions({
        token, sessionRef: fileSidRef, ending: state.ending as { title?: string | null } | null | undefined, authenticated, webpagesEnabled: webpagesEnabled === true,
    });

    // The nonce belongs to the rendered page and survives a failed request.
    const nonce = state.nonce || '';

    // Whether this journey has more screens after the current one. A plain
    // one-page form shows its thank-you the moment the submit is accepted and
    // never polls; anything with a form_page step has to wait for the run.
    const multiPage = !!state.form?.multiPage || !!sessionId;

    const submission = useRef<AbortController | null>(null);
    useEffect(() => () => submission.current?.abort(), []);
    const submit = useCallback(async (values: Record<string, unknown>, honeypot: string) => {
        const sid = sessionRef.current;
        const posted = JSON.stringify(hostedSubmission(values, { csrf: state.csrf, issuedAt: state.issuedAt, nonce, website_url: honeypot }));
        const controller = new AbortController();
        submission.current = controller;
        const unconfirmed = t('forms.public_unconfirmed', 'We could not confirm receipt. Your answers are still here. Please try again.');
        const { ok, reply } = await postFormAnswers(String(token), sid, posted, controller.signal, /^[a-f0-9]{48}$/.test(nonce))
            .catch(() => { throw new Error(unconfirmed); });
        if (controller.signal.aborted) return;
        if (!ok) {
            const err: Error & { fields?: unknown } = new Error(reply?.error || unconfirmed);
            err.fields = reply?.fields;
            throw err;
        }
        if (!reply?.accepted) throw new Error(unconfirmed);
        if (!multiPage) return;
        if (!sid && !reply.sessionId) {
            if (reply.duplicate) throw new Error(t('forms.public_no_session', 'Your answers were received, but we could not reopen the next page. Contact the form owner.'));
            throw new Error(unconfirmed);
        }
        if (!sid && reply.sessionId) setSession(reply.sessionId);
        setState(s => ({ ...s, status: 'working', form: null, progress: null, progressNote: null, typicalSeconds: null }));
    }, [token, state.csrf, state.issuedAt, nonce, setSession, multiPage, t]);

    const reconnect = useCallback(() => {
        setState(s => ({ ...s, status: 'loading' }));
        setRestart(n => n + 1);
    }, []);

    const retry = useCallback(() => setState(s => ({ ...s, status: 'working' })), []);

    /** Leave the finished journey for a fresh one: the only place that drops `?s=` after the closing page. */
    const startAgain = useCallback(() => {
        setSession(null);
        fileSidRef.current = null;
        setState(s => ({ status: 'loading', form: null, csrf: null, issuedAt: 0, ending: null, ...journeyLook(s) }));
        setRestart(n => n + 1);
    }, [setSession]);

    return (
        <div style={canvasVars(theme)} className="min-h-screen w-full flex items-start justify-center px-4 py-10 sm:py-16 bg-[var(--app-canvas,var(--bg-primary))]">
            <div className={`w-full ${formWidthClass(formStyle)}`}>
                {state.test && <TestLinkBanner />}
                <FormSessionNotice status={state.status} notify={state.notify} resuming={!!sessionId}
                    notLive={notLive} retry={retry} reconnect={reconnect} />
                {state.status === 'working' && (
                    <FormWaitingView theme={theme} formStyle={formStyle} progress={state.progress} note={state.progressNote} typicalSeconds={state.typicalSeconds} />
                )}
                {state.status === 'done' && (
                    <>
                        <FormEndingView
                            form={state.ending}
                            downloadHref={downloadHref}
                            onOpenInNotebooks={openInNotebooks}
                            onSaveToNotebook={saveToNotebook}
                            onSaveAsWebpage={saveAsWebpage}
                            onDownloadAs={downloadAs}
                        />
                        <div className="mt-4 text-center">
                            <button
                                type="button"
                                onClick={startAgain}
                                data-testid="form-start-again"
                                className="px-3 py-1.5 text-sm rounded-md border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            >
                                {t('forms.result.start_again', 'Start again')}
                            </button>
                        </div>
                    </>
                )}
                {state.status === 'form' && (
                    <>
                        <PublicFormRenderer
                            // Remount on every page so answers, errors and the
                            // honeypot never bleed from one page into the next.
                            key={`${state.csrf || 'page1'}`}
                            form={state.form as FormDef}
                            onSubmit={submit}
                            onUpload={upload}
                            onSearchApp={searchApp}
                            downloadHref={downloadHref}
                            onOpenInNotebooks={openInNotebooks}
                            showSuccess={!multiPage}
                        />
                    </>
                )}
            </div>
        </div>
    );
}
