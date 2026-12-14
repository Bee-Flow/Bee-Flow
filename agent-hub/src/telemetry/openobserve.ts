// OpenObserve RUM + browser-logs — privacy-hardened, prod-only, kill-switched.
//
// Design constraints (Bee Flow is a zero-knowledge, GDPR-first product):
//   * NO-OP unless a client token is present AND this is a real production
//     build. Dev / self-host / preview builds never beacon.
//   * Session Replay is OFF by default (sessionReplaySampleRate: 0). If ever
//     enabled it runs mask-all; see the masking notes below + docs.
//   * Never regress the secret-redaction guarantee: every log message, error
//     message and resource URL is passed through redactSecrets() before send.
//   * Never runs inside the public /chat/<id> embed (third-party origin).
//   * On the public marketing site, additionally consent-gated: nothing
//     beacons to the collector before the visitor accepts cookies.
//
// Public API:
//   initOpenObserve()      — call once, BEFORE ReactDOM.render (see main.jsx).
//   setTelemetryView(name) — optional low-cardinality view name.
//   isTelemetryEnabled()   — for callers that want to branch.

/* The two SDKs are loaded DYNAMICALLY, inside initOpenObserve(), after the
   env gate has already said yes.

   Statically imported they compiled to ~220 modules sitting in the entry
   chunk — the single largest thing in it — downloaded and parsed by every
   visitor before React mounted. That cost is pure waste in the two cases that
   matter most, any dev build (the gate returns false on `!env.PROD`) and any
   self-hosted or marketing pageview where no client token was ever baked in.
   A privacy product should not be shipping an unused RUM agent to readers of
   its own pricing page.

   The gate is entirely build-time env plus `window.location`, so it is cheap
   to evaluate before deciding to fetch anything. */
let openobserveLogs: typeof OpenObserveLogs | null = null;
let openobserveRum: typeof OpenObserveRum | null = null;
import type { openobserveLogs as OpenObserveLogs } from '@openobserve/browser-logs';
import type { openobserveRum as OpenObserveRum } from '@openobserve/browser-rum';
import { consentAccepted } from '../marketing/components/consent';
import { APP_BUILD_SHA } from '../utils/appVersion';
import { redactSecrets } from '../utils/clientErrorReporter';
import { isPublicMarketingPath } from '../utils/cmsPublicRouting';
import { errorMessage } from '../utils/caughtError';
import { logger } from '../utils/logger';

declare global {
    interface Window {
        __BEEFLOW_RUNTIME__?: {
            telemetry?: {
                clientToken?: string;
                site?: string;
                enabled?: boolean;
            };
        };
    }
}

/** The slice of an RUM event the redaction hook reads and rewrites. */
interface ScrubbableRumEvent {
    type?: string;
    message?: string;
    error?: { message?: string; stack?: string; handling_stack?: string; resource?: { url?: string } };
    view?: { name?: string; url?: string; referrer?: string; performance?: { lcp?: { resource_url?: string } } };
    http?: { url?: string };
    resource?: { url?: string };
    action?: { target?: { name?: string }; [k: string]: unknown };
    _o2?: { action?: { name_source?: string }; [k: string]: unknown };
}

/** What a click is called when nobody named it on purpose. */
export const MASKED_ACTION_NAME = 'Masked Element';

const env = import.meta.env;

// ── Runtime settings, written by the image at container start ────────
// docker-entrypoint.d/19-beeflow-runtime-config.sh writes /beeflow-runtime.js
// and index.html loads it (classic script) before this module evaluates.
// Absent in dev, in a non-container build, and on any deployment still running
// an older image — all three are handled below.
const RUNTIME = (() => {
    try {
        return (typeof window !== 'undefined' && window.__BEEFLOW_RUNTIME__?.telemetry) || null;
    } catch { return null; /* SSR / locked-down window */ }
})();

// ── Config from build-time env (VITE_*). Baked into the bundle at build. ──
const APPLICATION_ID = env.VITE_OPENOBSERVE_APPLICATION_ID || '';
const ORG            = env.VITE_OPENOBSERVE_ORG || 'default';
const SERVICE        = env.VITE_OPENOBSERVE_SERVICE || 'agent-hub';
const OO_ENV         = env.VITE_OPENOBSERVE_ENV || (env.PROD ? 'production' : 'development');
// A deployment may point the beacon at its own collector without a rebuild;
// runtime wins, empty means "no runtime opinion, keep what the build carried".
const CLIENT_TOKEN   = (RUNTIME?.clientToken || '') || env.VITE_OPENOBSERVE_CLIENT_TOKEN || '';
// No default collector: an image without a site configured never beacons.
const SITE           = (RUNTIME?.site || '') || env.VITE_OPENOBSERVE_SITE || '';

// ── The switch, and why it moved ─────────────────────────────────────
// This used to be build-time only, and it defaulted to ON. Both halves were
// wrong for an image that other people run:
//
//   * build-time means a self-hosted operator could not turn the beacon off
//     without building their own frontend image. For a product sold on "your
//     data stays where you put it", "rebuild it yourself" is not an off switch.
//   * defaulting to ON makes the quiet state the one you have to ask for. On a
//     privacy product the safe state is the one you get by doing nothing.
//
// So it is opt-in now, and readable at runtime:
//   1. runtime file present → it decides, both ways. An operator who set
//      BEEFLOW_TELEMETRY_ENABLED gets exactly what they asked for.
//   2. runtime file absent  → fall back to the build-time flag, which now
//      defaults to OFF. Absent configuration is not consent.
const ENABLE_FLAG = RUNTIME
    ? RUNTIME.enabled === true
    : String(env.VITE_OPENOBSERVE_ENABLE ?? 'false') === 'true';

// Sampling. 100% sessions (self-hosted, EU box, low traffic → keep them all).
// Replay OFF: 0. Raise to e.g. 20 later to record 20% of sessions, mask-all.
const SESSION_SAMPLE_RATE = Number(env.VITE_OPENOBSERVE_SESSION_SAMPLE_RATE ?? 100);
const SESSION_REPLAY_SAMPLE_RATE = Number(env.VITE_OPENOBSERVE_REPLAY_SAMPLE_RATE ?? 0);

let started = false;

// Marketing-vs-app split: on the public marketing surface (anonymous visitor
// on a CMS page, legal doc or demo) RUM is marketing-tracking and must wait
// for the CookieBanner decision. In-app surfaces (/app, /login, hosted forms
// — product telemetry for signed-in users) keep the existing gates and are
// deliberately NOT consent-gated here.
function inPublicMarketingContext() {
    try {
        return isPublicMarketingPath(window.location.pathname);
    } catch { return false; /* SSR guard */ }
}

// Drop-condition shared by both beforeSend hooks: on the public marketing
// surface, no (remaining) consent → discard the event.
function consentWithheld() {
    return inPublicMarketingContext() && !consentAccepted();
}

let consentWatched = false;

// Public-site consent transitions: same-tab choices arrive via CookieBanner's
// `bf-cookie-consent` event, other tabs via the native `storage` event.
// Acceptance re-runs init so telemetry starts from that moment — whatever
// happened before it is accepted loss, never buffered for later. Withdrawal
// ends the RUM session; anything the SDK still emits afterwards is dropped by
// the beforeSend guards below.
function watchConsent() {
    if (consentWatched) return;
    consentWatched = true;
    const onChange = () => {
        if (consentAccepted()) { initOpenObserve(); return; }
        if (started && openobserveRum &&
            typeof openobserveRum.stopSession === 'function') {
            try { openobserveRum.stopSession(); } catch (err) { logger.debug('noop', err); }
        }
    };
    try {
        window.addEventListener('bf-cookie-consent', onChange);
        window.addEventListener('storage', onChange);
    } catch (err) { logger.debug('SSR guard', err); }
}

// Gate: token present AND production build AND flag on AND not the public embed.
function shouldInit() {
    if (started) return false;
    if (!CLIENT_TOKEN || !APPLICATION_ID || !SITE) return false; // no creds or collector → no-op
    if (!env.PROD) return false;                           // dev builds never beacon
    if (!ENABLE_FLAG) return false;                        // explicit kill switch
    try {
        if (window.location.pathname.startsWith('/chat/')) return false; // 3rd-party embed
    } catch (err) { logger.debug('SSR guard', err); }
    return true;
}

// allowedTracingUrls: same-origin in prod; add VITE_API_URL when it is an
// absolute URL (self-host on a separate API domain). This injects W3C
// traceparent headers into matched fetch/XHR to connect RUM → backend traces.
function tracingUrls() {
    const urls = [window.location.origin];
    const api = env.VITE_API_URL;
    if (api && /^https?:\/\//i.test(api)) {
        try { urls.push(new URL(api).origin); } catch (err) { logger.debug('ignore', err); }
    }
    return Array.from(new Set(urls));
}

// beforeSend hooks — last-line redaction so tokens/keys never leave the browser.
// They double as the consent kill switch: returning false discards the event
// before batching, so a withdrawal on the public site stops every request even
// though the SDK itself cannot be torn down once initialised.
/**
 * A click the SDK names after the element's text (a conversation title, a
 * contact's name) would carry personal data out. Only a name a developer set on
 * purpose (data-dd-action-name) leaves the browser.
 */
function maskActionName(event: ScrubbableRumEvent) {
    const target = event?.type === 'action' ? event.action?.target : undefined;
    if (target && event._o2?.action?.name_source !== 'custom_attribute') target.name = MASKED_ACTION_NAME;
}

// The RUM and browser log SDKs attach the current view to *every* event.
// An error may also include the failed request as a separate URL.
function scrubTransportFields(event: ScrubbableRumEvent) {
    const { view, resource, http, error } = event;
    if (resource?.url) resource.url = redactSecrets(resource.url);
    if (http?.url) http.url = redactSecrets(http.url);
    if (error?.resource?.url) error.resource.url = redactSecrets(error.resource.url);
    if (!view) return;
    if (view.url) view.url = redactSecrets(view.url);
    if (view.name) view.name = redactSecrets(view.name);
    if (view.referrer) view.referrer = redactSecrets(view.referrer);
    const lcp = view.performance?.lcp;
    if (lcp?.resource_url) lcp.resource_url = redactSecrets(lcp.resource_url);
}

function scrubDiagnostic(event: ScrubbableRumEvent) {
    if (event.message) event.message = redactSecrets(event.message);
    const { error } = event;
    if (error?.message) error.message = redactSecrets(error.message);
    if (error?.stack) error.stack = redactSecrets(error.stack);
    if (error?.handling_stack) error.handling_stack = redactSecrets(error.handling_stack);
}

export function scrubRumEvent(event: ScrubbableRumEvent) {
    try {
        // The SDK always emits view events, even when beforeSend returns
        // false. Scrub their URLs before deciding whether to send.
        scrubTransportFields(event);
        scrubDiagnostic(event);
        maskActionName(event);
    } catch {
        return false;
    }
    return !consentWithheld();
}

export async function initOpenObserve() {
    if (!shouldInit()) return;
    if (inPublicMarketingContext()) {
        watchConsent();
        if (!consentAccepted()) return; // deferred until acceptance (see watchConsent)
    }
    started = true;

    try {
        const [logsMod, rumMod] = await Promise.all([
            import('@openobserve/browser-logs'),
            import('@openobserve/browser-rum'),
        ]);
        openobserveLogs = logsMod.openobserveLogs;
        openobserveRum = rumMod.openobserveRum;
    } catch (e) {
        // Chunk fetch failed (offline, blocked, cache miss on a stale deploy).
        // Telemetry must never break the app.
        started = false;
        try { console.warn('[openobserve] sdk load failed:', e && errorMessage(e)); } catch (err) { logger.debug('noop', err); }
        return;
    }

    const common = {
        clientToken: CLIENT_TOKEN,
        site: SITE,
        organizationIdentifier: ORG,       // SDK key is organizationIdentifier, not "org"
        service: SERVICE,
        env: OO_ENV,
        version: APP_BUILD_SHA,            // per-deploy version (git sha)
        apiVersion: 'v1',
        insecureHTTP: false,               // force HTTPS to the collector
    };

    try {
        openobserveRum.init({
            ...common,
            applicationId: APPLICATION_ID,
            sessionSampleRate: SESSION_SAMPLE_RATE,
            sessionReplaySampleRate: SESSION_REPLAY_SAMPLE_RATE, // 0 → replay OFF
            defaultPrivacyLevel: 'mask',       // mask ALL text/inputs if replay ever on
            trackResources: true,
            trackLongTasks: true,
            trackUserInteractions: true,
            enablePrivacyForActionName: true, // click names follow the mask level, not the element's text
            allowedTracingUrls: tracingUrls(),
            beforeSend: scrubRumEvent,
        });

        openobserveLogs.init({
            ...common,
            forwardErrorsToLogs: true,             // window.onerror / unhandledrejection → logs
            forwardConsoleLogs: ['error', 'warn'], // NOT 'log'/'info' (chat text could leak)
            forwardReports: [],                    // no CSP/deprecation report forwarding
            beforeSend: scrubRumEvent,
        });

        // Session replay stays OFF while sampleRate is 0. Only starts recording
        // when the rate is raised (documented enable path). Safe to call always.
        if (SESSION_REPLAY_SAMPLE_RATE > 0 &&
            typeof openobserveRum.startSessionReplayRecording === 'function') {
            openobserveRum.startSessionReplayRecording();
        }
    } catch (e) {
        // Telemetry must never break the app.
        started = false;
        try { console.warn('[openobserve] init failed:', e && errorMessage(e)); } catch (err) { logger.debug('noop', err); }
    }
}

// Optional: give RUM a low-cardinality view name instead of raw pathnames
// that carry agent/notebook IDs.
function setTelemetryView(name: string) {
    // `started` is set before the dynamic import resolves, so the null check on
    // the SDK matters: a view change during that window is dropped rather than
    // throwing.
    if (!started || !name || !openobserveRum) return;
    try { openobserveRum.startView({ name }); } catch (err) { logger.debug('noop', err); }
}

function isTelemetryEnabled() { return started; }
