// @typecheck strict
// §WS5 #4 — public inbound trigger surface (webhook + provider event pushes),
// extracted verbatim from routes/automation.js. Mounted BEFORE the auth chain.
//
// EVERY BODY HERE STAYS OPEN, and that is the point of the file. None of them
// is ours: `/webhook/:slug` carries whatever the caller's system sends and is
// handed to the run as `triggerPayload`; the four provider routes carry
// Google's, Nextcloud's, Microsoft's and GitHub's own envelopes, which they
// version on their own schedule. Two of them are also SIGNED over the exact
// bytes received, so a schema that stripped or reordered a key would break
// the HMAC that proves the delivery is genuine. The narrowing that belongs
// here is the signature check and the rate limit, both below — not a shape.
const express = require('express');
const { checkWebhookSignature, checkHeaderToken, tokenFromHeaders, sameSignature } = require('../../usecases/automation/webhookSignature');
const { scopeOfGithubDelivery } = require('../../usecases/automation/githubWebhookScope');
const { NOT_ACCEPTED, verifyDeliverySignature, startSignedDelivery } = require('../../usecases/automation/webhookReceive.mts');
const { startCapped } = require('../../core/automationRunner/startCapped.mts');
const log = require('../../telemetry/log');
const { HttpError } = require('../../core/http/errors');
const router = express.Router();
const automationStore = require('../../stores/automationStore');
const configStore = require('../../stores/configStore');
const triggerBus = require('../../automation/triggerBus');
const { limiterUnlessZero } = require('../../utils/perUserRateLimit');
const { automationWebhookLimits } = require('../../stores/automationStore/webhookPolicy.mts');
const { verifyConnectorSig } = require('../../auth/connectorSig');
const { fallback, bestEffort } = require('../../utils/bestEffort');

// ── PUBLIC routes (defined first; auth comes after) ────

// Rate limits for the unauthenticated trigger surface. Limiters are registered
// BEFORE the body-parsing middleware so floods don't pay the JSON-parse cost.
// In-memory sliding windows (perUserRateLimit) — fine single-instance; `trust
// proxy` is configured in index.js so req.ip is the real client IP. The sizes
// are the operator's (stores/automationStore/webhookPolicy.mts): requests per
// minute, 0 = no limit.
const webhookRates = automationWebhookLimits();

const webhookSlugLimiter = limiterUnlessZero({
    max: webhookRates.rpmPerSlug,
    keyFn: (/** @type {import('express').Request} */ req) => `whslug:${req.params.slug}`,
});
const webhookIpLimiter = limiterUnlessZero({
    max: webhookRates.rpmPerIp,
    keyFn: (/** @type {import('express').Request} */ req) => `whip:${req.ip || 'unknown'}`,
});
// Shared across the /events/* provider push endpoints. 600/min/IP is
// deliberately generous: MS Graph's validationToken handshake must never 429
// (Graph drops the subscription if it does), and providers publish from small
// shared IP pools where one busy tenant would otherwise starve the rest.
const eventsLimiter = limiterUnlessZero({
    max: webhookRates.eventsRpmPerIp,
    keyFn: (/** @type {import('express').Request} */ req) => `evt:${req.ip || 'unknown'}`,
});

/** @param {string} key */
function metadataHeader(key) {
    if (key === 'user-agent' || key === 'content-type') return true;
    if (!/^x-[a-z0-9_-]+$/.test(key)) return false;
    if (key === 'x-idempotency-key') return true;
    const compact = key.replace(/[-_]/g, '');
    return !/auth|bearer|cookie|credential|forwarded|key|nonce|passw|realip|secret|session|signature|token|^xbeeflow/.test(compact);
}

/**
 * Allowlisted, size-capped copy of an inbound webhook's request headers,
 * exposed to the run as `trigger.headers.<name>` (A14).
 *
 * - Keep content-type, user-agent and custom x- metadata, stripping common
 *   authentication and forwarding headers before run state or history.
 * - Keys are normalised to lowercase snake_case (`content-type` →
 *   `content_type`): bind.js's dotted-path grammar rejects `-`, so the
 *   canonical binding is `trigger.headers.content_type`.
 * - Total serialized size is capped (~8KB) — headers are metadata, not a data
 *   channel.
 */
/** @param {import('express').Request} req */
function pickWebhookHeaders(req) {
    const MAX_TOTAL = 8 * 1024;
    /** @type {Record<string, string>} */
    const out = {};
    let total = 0;
    for (const [rawKey, rawVal] of Object.entries(req.headers || {})) {
        const key = String(rawKey).toLowerCase();
        if (!metadataHeader(key)) continue;
        const val = Array.isArray(rawVal) ? rawVal.join(', ') : String(rawVal ?? '');
        total += Buffer.byteLength(JSON.stringify([key, val])) + 1;
        if (total > MAX_TOTAL) break;
        out[key.replace(/-/g, '_')] = val;
    }
    return out;
}

// Webhook trigger — signed inbound URL.
// The parser keeps the request's own bytes for the signature check: a sender
// signs what it sent (webhookSignature.js explains the accepted forms).
const webhookJson = express.json({ limit: '256kb', verify: (req, _res, buf) => { /** @type {import('http').IncomingMessage & { rawBody?: string }} */ (req).rawBody = buf.toString('utf8'); } });

/**
 * What the delivery needs from the rest of the server; resolved at call time.
 * @type {import('../../usecases/automation/webhookReceive.mts').ReceiveDeps}
 */
const webhookDeps = {
    store: automationStore,
    check: checkWebhookSignature,
    checkToken: checkHeaderToken,
    liveHasTrigger: (automation, stepId) => require('../../core/automationRunner/definitionForRun').liveHasTrigger(automation, stepId, 'webhook'),
    execute: async (automation, options) => {
        const result = await startCapped(
            onRunCreated => require('../../core/automationRunner').executeAutomation(automation, { ...options, onRunCreated }),
            { respond: 'created', label: 'automation/webhook' },
        );
        if (result.kind === 'pending') return result.runId;
        return 'id' in result.run && typeof result.run.id === 'string' ? result.run.id : '';
    },
    logDelivery: (d) => automationStore.logWebhookDelivery(d),
    rejectLogPerMinute: () => automationWebhookLimits().rejectLogPerMinute,
    log,
};

router.post('/webhook/:slug', webhookIpLimiter, webhookSlugLimiter, webhookJson, async (/** @type {import('express').Request<{ slug: string }>} */ req, res) => {
    // The nonce (and the timestamp, when sent) is part of the signed message,
    // not just checked separately: a signature that did not cover the nonce
    // would let the same body be sent again under a new one.
    const delivery = {
        slug: req.params.slug,
        signature: req.get('X-BeeFlow-Signature') || '',
        nonce: req.get('X-BeeFlow-Nonce') || '',
        timestamp: req.get('X-BeeFlow-Timestamp') || null,
        // A webhook in 'header_token' mode: from a header only, never from the query string.
        token: tokenFromHeaders(req.get('Authorization'), req.get('X-BeeFlow-Token')),
        rawBody: /** @type {string | undefined} */ (req.rawBody) ?? null, // webhookJson keeps the body text
        body: req.body,
        headers: pickWebhookHeaders(req),
    };
    // One answer for an address that does not accept the delivery; the order
    // of the checks and every answer are in webhookReceive.mts.
    const verified = await verifyDeliverySignature(delivery, webhookDeps);
    if (!verified.ok) return res.status(NOT_ACCEPTED.status).json(NOT_ACCEPTED.body);
    const answer = await startSignedDelivery(verified.webhook, delivery, webhookDeps);
    return res.status(answer.status).json(answer.body);
});

// Gmail Pub/Sub push — payload is base64-encoded JSON; we decode and dispatch.
//
// SECURITY: this endpoint is NOT cryptographically authenticated (Pub/Sub OIDC
// token verification is not yet wired — it needs google-auth-library + the push
// service-account audience). It is, however, not exploitable for a
// cross-tenant trigger: we have no emailAddress→userId mapping, so userId is
// always null, and triggerBus.dispatchEvent FAILS CLOSED for user-scoped
// providers (gmail) when userId is null — it refuses to fan out. The result is
// that this route can be flooded (rate-limited) but cannot trigger any tenant's
// automation. To actually deliver Gmail push events, two things must land
// together: (1) OIDC JWT verification here, and (2) an emailAddress→userId
// resolution so dispatch is scoped to the one owning subscriber.
router.post('/events/gmail', eventsLimiter, express.json({ limit: '128kb' }), async (req, res) => {
    const data = req.body?.message?.data;
    if (!data) return res.status(204).end();
    let decoded = {};
    try { decoded = JSON.parse(Buffer.from(data, 'base64').toString('utf8')); } catch (err) { fallback('routes/automation/events:anon', err); /* payload is not base64 JSON, handled as an empty event */ }
    // userId intentionally null until an emailAddress→userId mapping + OIDC
    // verification exist; dispatchEvent drops null-userId gmail events.
    await triggerBus.dispatchEvent({ provider: 'gmail', event: 'mail.new', payload: decoded, userId: null });
    return res.status(204).end();
});

// Nextcloud events forwarded by the connector (Phase 1 push pipeline).
//
// The connector subscribes to NC AppAPI events_listener for Files /
// Sharing / Calendar / Deck / Talk events; on receipt it signs the body
// with the tenant key and POSTs here. We verify the signature against
// the org's stored connector_tenant_key, map the connector's stable
// event name to a subscription, and dispatch through triggerBus.
//
// Auth model (the same check as /webhook/nc-user-sync: auth/connectorSig.js,
// the one copy every connector route calls):
//   X-Beeflow-NC-Instance-Id  identifies the org
//   X-Beeflow-Sig             ts.hmac(tenantKey, "ts\nMETHOD\nurl\nbody")
//   ±5 min skew, constant-time compare.
//
// On success we mark `last_push_at` on the matching subscriptions so the
// poller can downgrade subs that haven't seen a push lately back into
// polling mode without losing events.
const captureRawNc = express.json({
    limit: '512kb',
    verify: (req, _res, buf) => { req.rawBody = buf.toString('utf8'); },
});

router.post('/events/nextcloud', eventsLimiter, captureRawNc, async (req, res) => {
    const org = await verifyConnectorSig(req);
    if (!org) return res.status(401).json({ error: 'Invalid or missing signature' });

    const { event, ncUid, payload } = req.body || {};
    if (!event) return res.status(400).json({ error: 'Missing event' });

    // Resolve the Bee Flow user from the NC uid via the user store —
    // the same mapping `ncUserGroupSync` maintains. A uid with no Bee Flow
    // user (a guest, a bot, a federated or not-yet-provisioned account)
    // leaves the actor unknown; the event still fans out, checked.
    const userStore = require('../../stores/userStore');
    const user = ncUid
        ? await userStore.getUserByNcUid(org.id, ncUid).catch((e) => fallback('routes/automation/events:anon#2', e, null))
        : null;

    // The resolved user is the ACTOR, not a subscriber: the event fans out
    // over the org, the actor's own automations receive it, and a colleague's
    // automation only when its trigger opted in and Nextcloud confirms, as that
    // colleague, that they can see the room / board / table / form / file
    // (triggerBus/dispatch.js + ncVisibility.mts). isOwn / isOwnAction are
    // stamped per subscription there. The payload is brought to its canonical
    // shape there as well (ncPayload.mts), the same one the poller emits.
    await triggerBus.dispatchEvent({
        provider: 'nextcloud',
        event,
        payload: payload || {},
        actorUserId: user?.id || null,
        // The org scopes the fan-out, and lets background side-effects (e.g.
        // Talk recording auto-ingest) resolve org-scoped settings even when
        // the ncUid → Bee Flow user mapping failed (bot/federated actor).
        orgId: org.id,
    });

    // Approval-by-reaction rides the SAME signed event (a 👍 on a card we
    // posted into Talk is a vote), additively: the trigger dispatch above
    // is untouched, so an automation subscribed to talk.reaction.added still
    // fires exactly as before.
    //
    // Deliberately NOT awaited. Approving resumes a paused run, which the
    // decision path guards for 60 SECONDS; the connector holds Talk's
    // webhook open while it waits on us, and a slow bot is one Talk marks
    // unhealthy. So the ack goes out now and the vote is counted behind
    // it — the same shape the /webhook/:slug trigger uses.
    if (event === 'talk.reaction.added') {
        setImmediate(() => {
            // try/catch as well as .catch: a throw INSIDE a setImmediate
            // callback (a bad require, a synchronous throw) is an uncaught
            // exception, and an uncaught exception on a webhook path takes
            // the process down.
            try {
                require('../../automation/approvalReactionIngest')
                    .handleTalkReaction({ orgId: org.id, ncUid: ncUid || null, payload: payload || {} })
                    .catch(e => log.warn(`[automation/events/nextcloud] approval reaction failed: ${e.message}`));
            } catch (e) {
                log.warn(`[automation/events/nextcloud] approval reaction dispatch failed: ${/** @type {Error} */ (e).message}`);
            }
        });
    }
    // A row moved in a Nextcloud table that a datatable MIRRORS (core/
    // dataEngine/sources/nextcloudTable): patch the copy, behind the ack,
    // in the same guarded shape as the reaction above. Not awaited — a
    // mirror refresh must never hold the connector's webhook open.
    if (typeof event === 'string' && event.startsWith('tables.row.')) {
        setImmediate(() => {
            try {
                require('../../core/dataEngine/sources/nextcloudTable/events')
                    .onTablesEvent({ orgId: org.id, event, payload: payload || {} })
                    .catch(e => log.warn(`[automation/events/nextcloud] tables mirror patch failed: ${e.message}`));
            } catch (e) {
                log.warn(`[automation/events/nextcloud] tables mirror dispatch failed: ${/** @type {Error} */ (e).message}`);
            }
        });
    }
    // A FILE changed, moved or went in Nextcloud Files that a datatable
    // mirrors as a spreadsheet (core/dataEngine/sources/spreadsheetFile):
    // mark the copy stale and re-read it, behind the ack, in the same
    // guarded shape as the two above. The Bee Flow user the ncUid mapping
    // resolved rides along — a rename by the linker re-points the stored
    // path. Not awaited, for the same reason. Also arms the actor's knowledge-base cloud folders set to "on change" (cloudFolderEvents).
    if (typeof event === 'string' && /^file\.(changed|new|deleted|renamed|restored|copied)$/.test(event)) {
        setImmediate(() => {
            try {
                require('../../core/dataEngine/sources/spreadsheetFile/events')
                    .onFileEvent({ orgId: org.id, event, payload: payload || {}, actorUserId: user?.id || null })
                    .catch(e => log.warn(`[automation/events/nextcloud] spreadsheet mirror refresh failed: ${e.message}`));
                if (user?.id) require('../../core/kb/sources/cloudFolderEvents.mts').scheduleCloudFileEvent({ provider: 'nextcloud_files', userId: user.id, path: payload?.path, oldPath: payload?.oldPath });
            } catch (e) {
                log.warn(`[automation/events/nextcloud] spreadsheet mirror dispatch failed: ${/** @type {Error} */ (e).message}`);
            }
        });
    }
    // Stamp last_push_at on every nextcloud subscription this user
    // owns for this event so the polling-fallback detector knows the
    // push pipeline is healthy.
    if (user?.id) {
        try {
            const subs = await automationStore.getSubscriptionsForUserAndEvent(user.id, 'nextcloud', event);
            for (const sub of subs) {
                await automationStore.updateSubscription(/** @type {NonNullable<typeof sub>} */ (sub).id, { lastPushAt: new Date().toISOString() }).catch((e) => bestEffort('routes/automation/events:anon#3', e));
            }
        } catch (err) { bestEffort('routes/automation/events:anon#4', err); /* best-effort */ }
    }
    return res.status(202).end();
});

// MS Graph notifications — handles validation handshake + notifications.
router.post('/events/msgraph', eventsLimiter, express.json({ limit: '128kb' }), async (req, res) => {
    if (req.query.validationToken) {
        // Required handshake: echo the token in plain text, status 200.
        res.set('Content-Type', 'text/plain');
        return res.status(200).send(String(req.query.validationToken));
    }
    const notifications = req.body?.value || [];
    for (const n of notifications) {
        // Validate clientState. Each notification carries the value the
        // subscription was created with; we look up the matching row and
        // reject mismatches so a leaked notificationUrl can't be used to
        // forge events on behalf of another tenant.
        //
        // We can't do this for every event upfront (subscriptions are
        // keyed by externalRef which only the provisioning step has), so
        // we fan out per-notification.
        try {
            const sub = n.subscriptionId
                ? await automationStore.getSubscriptionByExternalRef('msgraph', n.subscriptionId).catch((e) => fallback('routes/automation/events:anon#5', e, null))
                : null;
            // Constant-time, and a clientState that is not text never matches.
            if (sub && sub.clientState && !(typeof n.clientState === 'string' && sameSignature(n.clientState, sub.clientState))) {
                log.warn(`[automation/events/msgraph] clientState mismatch for sub ${sub.id} — dropping`);
                continue;
            }
            // The event name subscriptions are stored/matched under is the
            // friendly `sub.eventType` (e.g. 'mail.new') set at provisioning
            // time via MSGRAPH_RESOURCE_MAP — NOT derivable from the
            // notification's own `resource` field, whose canonical path
            // shape (e.g. "Users/{id}/Messages/{id}") doesn't match the
            // subscription-time resource string. Without a resolved `sub`
            // there is no subscription to match against anyway (dropped
            // below by the user-scoped fail-closed check), so fall back to
            // a diagnostic-only label.
            if (sub?.eventType === 'file.new' || sub?.eventType === 'file.changed') {
                // A drive notification only says "something in the drive
                // changed" (Graph sends `updated` for a drive root) and names no
                // file; which files are new or changed is read from the delta
                // feed by the poller (automation/triggerBus/pollers/msGraphDrive.mts).
                // The push makes that row due on the next polling tick instead of firing.
                await automationStore.updateSubscription(sub.id, { lastPolledAt: null })
                    .catch((e) => bestEffort('routes/automation/events:msgraphDriveDue', e));
            } else {
                await triggerBus.dispatchEvent({
                    provider: 'msgraph',
                    event: sub?.eventType || 'change',
                    // Graph subscriptions exist for the OWN mailbox only (a shared
                    // one is polled), so a pushed new mail is always "me". Set here,
                    // never taken from the body: the mail.new matcher keeps an own-
                    // inbox push away from an automation that watches a shared one.
                    payload: sub?.eventType === 'mail.new' ? { ...n, mailbox: 'me' } : n,
                    userId: sub?.userId,
                });
            }
            // A OneDrive drive subscription (a `file.*` automation trigger of
            // this user) is also the only push a spreadsheet mirror in that
            // drive gets (core/dataEngine/sources/spreadsheetFile/events).
            // The notification names no file, so every mirror that user
            // linked at OneDrive is probed. Best effort, behind the ack,
            // guarded like the Nextcloud hooks; the 5 s pulse and the
            // 1-minute ticker are the guarantees.
            if (sub?.userId && /^file\.(changed|new)$/.test(String(sub.eventType || ''))) {
                setImmediate(() => {
                    try {
                        require('../../core/dataEngine/sources/spreadsheetFile/events')
                            .onProviderHint({ provider: 'onedrive', userId: sub.userId })
                            .catch(e => log.warn(`[automation/events/msgraph] spreadsheet mirror hint failed: ${e.message}`));
                        require('../../core/kb/sources/cloudFolderEvents.mts').scheduleCloudFileEvent({ provider: 'onedrive', userId: sub.userId });
                    } catch (e) {
                        log.warn(`[automation/events/msgraph] spreadsheet mirror hint dispatch failed: ${/** @type {Error} */ (e).message}`);
                    }
                });
            }
        } catch (perItemErr) {
            log.warn('[automation/events/msgraph] dispatch item error:', /** @type {Error} */ (perItemErr).message);
        }
    }
    return res.status(202).end();
});

// GitHub webhook — signature in X-Hub-Signature-256.
//
// SECURITY: the HMAC is verified over the RAW request bytes (what GitHub
// actually signs) — never over a re-serialised JSON.stringify(req.body), which
// can diverge from the bytes GitHub hashed and silently reject valid payloads.
// The secret that signed a delivery decides which organisation it reaches
// (usecases/automation/githubWebhookScope.js).
const captureRawJson = (/** @type {string} */ limit) => express.json({
    limit,
    verify: (req, _res, buf) => { req.rawBody = buf; },
});
router.post('/events/github', eventsLimiter, captureRawJson('256kb'), async (req, res) => {
    const sig = req.get('X-Hub-Signature-256') || '';
    const event = req.get('X-GitHub-Event') || 'unknown';
    const raw = Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.from(JSON.stringify(req.body || {}), 'utf8');
    const scope = await scopeOfGithubDelivery({
        signature: sig, raw,
        // getSecret, not getConfig: the server encrypts these rows at start-up.
        getConfig: (key) => configStore.getSecret(key),
        listOrganizations: () => require('../../stores/userStore').getAllOrganizations(),
    });
    if (scope.outcome === 'unconfigured') throw new HttpError(503, 'github_webhooks_unconfigured', 'GitHub webhooks not configured');
    if (scope.outcome === 'bad_signature') return res.status(401).json({ error: 'Bad signature' });
    if (scope.outcome === 'needs_org_secret') {
        log.warn('[automation/events/github] delivery signed with the installation-wide secret refused: more than one organisation, set a secret per organisation');
        throw new HttpError(409, 'github_webhook_needs_org_secret', 'This installation has several organisations: GitHub webhooks need a secret per organisation');
    }
    await triggerBus.dispatchEvent({ provider: 'github', event, payload: req.body || {}, ...(scope.outcome === 'org' ? { orgId: scope.orgId } : {}) });
    return res.status(202).end();
});

module.exports = router;
