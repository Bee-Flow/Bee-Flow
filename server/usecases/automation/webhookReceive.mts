/**
 * One delivery to an automation webhook (POST /api/automation/webhook/:slug, events.js): from
 * the request to the run it starts. The signing recipe is in webhookSignature.js and in the
 * docs (features/automations.md, "Webhook trigger format").
 *
 * THE ORDER, and what a sender is told at each step:
 *   1. the address names a webhook, and the signature fits its secret (or, during a
 *      rotation's overlap, the one before), and the timestamp (when one is sent) is inside
 *      the window                                           no: 401 "Delivery not accepted"
 *   2. the automation is active, and the webhook's trigger is live
 *                                                           no: 409
 *   3. the nonce and the run commit together               seen: 401 "Replayed nonce"
 *   4. the run exists                         202 { accepted, automationId } or a fast explicit reply
 *
 * A refused start returns 409. An unconfirmed start returns 503.
 * Step 1 is ONE answer: an address that does not accept a delivery says the same whatever the
 * reason (no such address, a missing or different signature, a timestamp outside the window).
 * Every delivery is checked against two keys, the secret and the one before it; where there is
 * none (no webhook at the address, no rotation going on) a key nobody holds takes its place, so
 * every address does the same work. Steps 2 and 3 are reached only by a delivery that was signed with
 * the webhook's secret; their answers are the documented ones a sender may act on.
 *
 * A WEBHOOK IN 'header_token' MODE (for a caller that cannot sign) is passed in step 1 by the
 * token it sends in `Authorization: Bearer <token>` or `X-BeeFlow-Token` (never the query
 * string: the route reads only headers), compared as a sha256 with the stored one and, during
 * a rotation's overlap, the one before. A signature does not open such a webhook, and a token
 * does not open a signed one. Every delivery runs both checks, against keys nobody holds where
 * the webhook has none, so the mode does not change the work either. The nonce is optional in
 * this mode: when the caller sends one, step 3 refuses it the second time; without one, a
 * captured delivery can be sent again, which is why signing stays the default.
 *
 * WHAT IS KEPT (stores/automationStore/webhookDeliveries.js), for the owner, who reads it on the
 * webhook row in the builder: per delivery to an address that names a webhook, what became of
 * it, the size of the body and when; for a delivery that was signed with the webhook's secret
 * also a sha256 of the body. No body, no header, no address of the sender. A delivery that
 * started no run is written at most AUTOMATION_WEBHOOK_REJECT_LOG_PER_MINUTE times per webhook
 * per minute. Writing the log never changes the answer.
 */

import { createHash, randomBytes } from 'node:crypto';
import { mayTestWebhook } from './webhookTestAccess.js';
import type { Reply } from '../../core/automationModel/webhookResponse.mts';

type Obj = Record<string, unknown>;

export type Delivery = {
    slug: string;
    signature: string; nonce: string; timestamp: string | null;
    /** The header token (Authorization: Bearer, else X-BeeFlow-Token); '' when none was sent. */
    token?: string;
    /** The body as sent (when the parser kept it) and as parsed. */
    rawBody: string | null; body: unknown;
    /** The request headers a run may read (events.js pickWebhookHeaders). */
    headers: Record<string, string>;
};

type TestAddress = { id: string; createdBy: string; revision: string };

export type Webhook = {
    testAddress?: TestAddress;
    id: string; automationId: string; secret: string | null; previousSecret?: string | null; triggerStepId?: string | null;
    /** 'hmac' (signed; the default, also when absent) or 'header_token'. */
    authMode?: 'hmac' | 'header_token';
    /** For 'header_token': the sha256 of the token, and the one before while a rotation's overlap lasts. */
    tokenHash?: string | null; previousTokenHash?: string | null;
};
/** Transient proof for the transaction which creates the run. Never part of run state. */
export type WebhookAdmission = {
    testAddress?: TestAddress;
    id: string; triggerStepId: string | null; mode: 'hmac' | 'header_token';
    credentialHash: string; nonce: string | null; retain: boolean;
};
type Automation = NonNullable<Awaited<ReturnType<typeof import('../../stores/automationStore.js').getAutomation>>>;
type Check = { ok: boolean; reason?: 'missing' | 'stale_timestamp' | 'bad_signature' };

export type ReceiveDeps = {
    store: {
        getWebhook: (slug: string) => Promise<Webhook | null>;
        getAutomation: (id: string) => Promise<Automation | null>;
    };
    /** webhookSignature.js checkWebhookSignature. */
    check: (input: { secret: string | null; sigHeader: string; nonce: string; timestamp: string | null; rawBody: string | null; body: unknown }) => Check;
    /** webhookSignature.js checkHeaderToken. */
    checkToken: (input: { tokenHash: string | null; token: string }) => Check;
    liveHasTrigger: (automation: Automation, triggerStepId: string) => boolean;
    execute: (automation: Automation, options: Obj & { webhookAdmission: WebhookAdmission }) => Promise<string | { runId: string; reply: Reply }>;
    /** Write one delivery to the log (the store's logWebhookDelivery). */
    logDelivery: (d: { webhookId: string; status: DeliveryStatus; bodyBytes: number; bodySha256?: string | null; runId?: string }) => Promise<unknown>;
    /** Deliveries that started no run written per webhook per minute (0 = all of them). */
    rejectLogPerMinute: () => number;
    now?: () => number;
    log: { error: (...a: unknown[]) => void; warn: (...a: unknown[]) => void };
};

export type DeliveryStatus = 'accepted' | 'test_accepted' | 'bad_signature' | 'bad_token' | 'stale_timestamp' | 'replay' | 'inactive' | 'trigger_not_live' | 'start_failed';

const refusedLog = new Map<string, { minute: number; count: number }>();
/** Test-only: forget how many deliveries were written this minute. */
export const _resetRefusedLog = (): void => refusedLog.clear();

/** Is there room this minute for one more delivery of this webhook that started no run? */
function roomForRefused(webhookId: string, max: number, now: number): boolean {
    if (!max) return true;
    const minute = Math.floor(now / 60_000);
    if (refusedLog.size > 10_000) refusedLog.clear();
    const seen = refusedLog.get(webhookId);
    const count = seen && seen.minute === minute ? seen.count + 1 : 1;
    refusedLog.set(webhookId, { minute, count });
    return count <= max;
}

/** Write what became of a delivery. Never throws: the log is the owner's, the answer the sender's. */
async function record(webhook: Webhook, status: DeliveryStatus, d: Delivery, deps: ReceiveDeps, { signed, runId }: { signed: boolean; runId?: string }): Promise<void> {
    try {
        if (!runId && !roomForRefused(webhook.id, deps.rejectLogPerMinute(), (deps.now || Date.now)())) return;
        const sent = d.rawBody ?? JSON.stringify(d.body === undefined || d.body === null ? {} : d.body);
        await deps.logDelivery({
            webhookId: webhook.id, status, ...(runId ? { runId } : {}), bodyBytes: Buffer.byteLength(sent, 'utf8'),
            bodySha256: signed ? createHash('sha256').update(sent, 'utf8').digest('hex') : null,
        });
    } catch (e) {
        deps.log.warn(`[automation/webhook] webhook=${webhook.id.slice(0, 8)} could not log a delivery (${(e as Error)?.name || 'error'})`);
    }
}

export type Answer = { status: 202 | 401 | 409 | 429 | 503 | Reply['status']; body: Obj };

/** The one answer of an address that does not accept a delivery. */
export const NOT_ACCEPTED: Answer = Object.freeze({ status: 401, body: Object.freeze({ error: 'Delivery not accepted' }) });

/** A key nobody holds: it stands in wherever a delivery has no secret to be checked against. */
const DECOY_SECRET = randomBytes(32).toString('hex');
/** The same for a token hash. */
const DECOY_TOKEN_HASH = randomBytes(32).toString('hex');

const usesHeaderToken = (webhook: Webhook | null | undefined): boolean => webhook?.authMode === 'header_token';

type VerifiedWebhook = Webhook & { credentialHash: string };
export type Verified = { ok: true; webhook: VerifiedWebhook } | { ok: false; webhook: Webhook | null; reason: NonNullable<Check['reason']> | 'unknown' };

function matchedHash(webhook: Webhook, current: Check, currentToken: Check): string {
    const tokenMode = usesHeaderToken(webhook);
    const currentKey = tokenMode ? currentToken.ok : current.ok;
    const matched = tokenMode
        ? (currentKey ? webhook.tokenHash : webhook.previousTokenHash)
        : (currentKey ? webhook.secret : webhook.previousSecret);
    return createHash('sha256').update(matched || '').digest('hex');
}

/** Step 1: the webhook the address names, when the delivery was signed with its secret. */
export async function verifyDeliverySignature(d: Delivery, deps: ReceiveDeps): Promise<Verified> {
    const webhook = await deps.store.getWebhook(d.slug);
    const signedWith = (secret: string | null | undefined): Check => {
        const check = deps.check({
            secret: secret || DECOY_SECRET,
            sigHeader: d.signature, nonce: d.nonce, timestamp: d.timestamp, rawBody: d.rawBody, body: d.body,
        });
        return secret ? check : { ok: false, reason: check.reason || 'bad_signature' };
    };
    const sentWith = (tokenHash: string | null | undefined): Check => {
        const check = deps.checkToken({ tokenHash: tokenHash || DECOY_TOKEN_HASH, token: d.token || '' });
        return tokenHash ? check : { ok: false, reason: check.reason || 'bad_signature' };
    };
    // All are always checked: the secret, and the one before it while its overlap lasts, for a
    // signature and for a token alike. Which pair counts is the webhook's mode.
    const current = signedWith(webhook?.secret);
    const previous = signedWith(webhook?.previousSecret);
    const currentToken = sentWith(webhook?.tokenHash);
    const previousToken = sentWith(webhook?.previousTokenHash);
    if (!webhook) return { ok: false, webhook: null, reason: 'unknown' };
    const tokenMode = usesHeaderToken(webhook);
    const passed = tokenMode ? currentToken.ok || previousToken.ok : current.ok || previous.ok;
    if (!passed || Buffer.byteLength(d.nonce) > 1024) {
        const reason = (tokenMode ? currentToken.reason : current.reason) || 'bad_signature';
        const status: DeliveryStatus = tokenMode ? 'bad_token' : (reason === 'stale_timestamp' ? 'stale_timestamp' : 'bad_signature');
        // Not awaited: the answer of an address with a webhook takes no longer than that of one without.
        void record(webhook, status, d, deps, { signed: false });
        return { ok: false, webhook, reason };
    }
    return verifiedAddress(webhook, matchedHash(webhook, current, currentToken));
}

// Credentials are transient. Only the matching fingerprint crosses the
// transaction boundary and no secret is retained in the run profile.
function verifiedAddress(webhook: Webhook, credentialHash: string): Verified {
    const { id, automationId, triggerStepId, authMode, testAddress } = webhook;
    return { ok: true, webhook: { id, automationId, triggerStepId, authMode, secret: null, credentialHash, ...(testAddress ? { testAddress } : {}) } };
}

function admissionOf(webhook: VerifiedWebhook, d: Delivery): WebhookAdmission {
    // Only a signed timestamp actually bounds validity. A token sender may add
    // a timestamp, but that header has no effect on the validity of the token.
    const token = usesHeaderToken(webhook);
    return {
        id: webhook.id, triggerStepId: webhook.triggerStepId || null, mode: token ? 'header_token' : 'hmac',
        credentialHash: webhook.credentialHash, nonce: d.nonce ? `${webhook.id}:${d.nonce}` : null,
        retain: token || !d.timestamp,
        ...(webhook.testAddress ? { testAddress: webhook.testAddress } : {}),
    };
}

async function refusedStart(webhook: Webhook, d: Delivery, deps: ReceiveDeps, error: unknown): Promise<Answer> {
    const failure = error as { code?: string; status?: number; errorClass?: string } | null;
    if (failure?.code === 'webhook_replay') {
        await record(webhook, 'replay', d, deps, { signed: true });
        return { status: 401, body: { error: 'Replayed nonce' } };
    }
    await record(webhook, 'start_failed', d, deps, { signed: true });
    // Neither runner errors nor user/tenant information belong in a public response.
    if (failure?.code === 'automation_queue_full') {
        return { status: 429, body: { error: 'The automation is busy. Try again later.', code: 'automation_queue_full' } };
    }
    if (failure?.status === 409 || failure?.errorClass === 'managed_part_not_deployed') {
        return { status: 409, body: { error: 'This webhook cannot start a run now', code: 'start_refused' } };
    }
    deps.log.error(`[automation/webhook] webhook=${webhook.id.slice(0, 8)} could not confirm a run`);
    return { status: 503, body: { error: 'Could not confirm a run', code: 'start_unconfirmed' } };
}

async function checkAddress(webhook: VerifiedWebhook, automation: Automation | null, d: Delivery, deps: ReceiveDeps)
    : Promise<{ automation: Automation } | { refusal: Answer }> {
    const test = webhook.testAddress;
    if (!automation || (!test && (!automation.isActive || automation.isDraft))) {
        await record(webhook, 'inactive', d, deps, { signed: true });
        return { refusal: { status: 409, body: { error: 'Automation is not active' } } };
    }
    // An explicit trigger may have changed kind while keeping the same id.
    if (test && !await mayTestWebhook(automation, webhook.triggerStepId, test)) {
        await record(webhook, 'start_failed', d, deps, { signed: true });
        return { refusal: { status: 409, body: { error: 'Test address no longer matches the saved draft', code: 'test_changed' } } };
    }
    if (!test && webhook.triggerStepId && !deps.liveHasTrigger(automation, webhook.triggerStepId)) {
        await record(webhook, 'trigger_not_live', d, deps, { signed: true });
        return { refusal: { status: 409, body: { error: 'This webhook does not have a live trigger.', code: 'trigger_not_live' } } };
    }
    return { automation };
}

/** Only a configured response step extends the wait beyond the committed run id. */
export async function startSignedDelivery(webhook: VerifiedWebhook, d: Delivery, deps: ReceiveDeps): Promise<Answer> {
    const checked = await checkAddress(webhook, await deps.store.getAutomation(webhook.automationId), d, deps);
    if ('refusal' in checked) return checked.refusal;
    const { automation } = checked;
    const test = webhook.testAddress;
    let runId: string;
    let reply: Reply | undefined;
    try {
        const result = await deps.execute(automation, {
            triggerKind: 'webhook', triggerPayload: d.body ?? {}, triggerHeaders: d.headers,
            rootStepId: webhook.triggerStepId || null, webhookAdmission: admissionOf(webhook, d),
            ...(test ? { mode: 'dry_run', isTest: true, startedByUserId: test.createdBy } : {}),
        });
        runId = typeof result === 'string' ? result : result.runId;
        if (typeof result === 'object') reply = result.reply;
        if (!runId) throw new Error('Run id missing');
    } catch (error) {
        return refusedStart(webhook, d, deps, error);
    }
    await record(webhook, test ? 'test_accepted' : 'accepted', d, deps, { signed: true, runId });
    if (test) return { status: 202, body: { accepted: true, test: true } };
    return reply || { status: 202, body: { accepted: true, automationId: automation.id } };
}
