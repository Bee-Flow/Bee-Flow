// @typecheck
/**
 * The notification step: the in-app bell and/or a service e-mail, guarded and
 * logged like every other outbound step (./outboundGuard.js).
 */

'use strict';

const notificationStore = require('../../stores/notificationStore');
const { guardOutbound } = require('./outboundGuard');
const safety = require('./safety');
const { sendRunEmail, emailSkipOf } = require('./runNotifications');
const { toolIdentity } = require('./toolIdentity');
const { readsSimulated } = require('./blankInputs');
const { collectBindingPaths } = require('./shared');
const { hasRunnerPort, runnerPort } = require('./featurePorts');
const log = require('../../telemetry/log');
// Each outbound call runs in its own capture context (core/http/captureCall.js).
const { captureCall: captured } = require('../http/captureCall');

/** @type {Record<string, { integration: string; label: string; server: string; direction: string; dataCategories: string; isLocal: boolean; }>} */
const NOTIFY_META = {
    email: {
        integration: 'notification_email', label: 'Email notification', server: 'smtp',
        direction: 'outbound', dataCategories: 'notification_content', isLocal: false,
    },
    inapp: {
        integration: 'notification_inapp', label: 'In-app notification', server: 'local',
        direction: 'outbound', dataCategories: 'notification_content', isLocal: true,
    },
};
/**
 * A fresh copy each time: the ledger call gets its own object, as it always did.
 * @param {string} kind
 */
const metaFor = (kind) => ({ ...NOTIFY_META[kind] });

/**
 * Channel contract (A15): 'notification' (canonical) and 'inapp' (alias,
 * matches notificationDefaults' channel vocabulary) create the in-app bell;
 * 'email' sends via sendRunEmail (which skips without throwing when no service
 * email is configured — a soft skip, reported as not delivered). Unknown
 * channels are filtered AND reported; a step whose channels contain NO known
 * channel throws loudly — it must not "deliver" nothing and record success.
 */
function notificationChannels(step) {
    const requested = Array.isArray(step.channels) && step.channels.length ? step.channels : ['notification'];
    const known = requested.filter((/** @type {string} */ c) => c === 'notification' || c === 'inapp' || c === 'email');
    const ignored = requested.filter(c => !known.includes(c));
    if (known.length === 0) {
        const err = new Error(`notification: no supported channel in [${requested.join(', ')}] — use "notification" and/or "email"`);
        Object.assign(err, { errorClass: 'notification_channel_unsupported' });
        throw err;
    }
    return { known, ignored };
}

/**
 * Send the mail. The mail goes out through the service account's API:
 * captured, so the row names the host it reached. A failed send is logged
 * and thrown. Returns the probe and the soft skip (BFSF-350: a mail skipped
 * for want of a service mailbox or an owner address stays a soft skip, but is
 * reported as one, not as delivered).
 * @param {string} mode
 */
async function sendNotificationEmail(ctx, mode, { title, body, known, guarded, t0 }) {
    const sent = await captured(() => sendRunEmail(
        { userId: toolIdentity(ctx).userId, title: ctx.automationTitle || 'Automation' },
        { subject: title || 'Automation notification', message: body || '' },
    ));
    if (!sent.ok) {
        await safety.logEgress({
            toolName: 'notification_email', toolArgs: { channels: known }, error: sent.error,
            probe: sent.probe, policy: guarded.policy,
            auditBase: guarded.auditBase, mode, integMeta: metaFor('email'), durationMs: Date.now() - t0,
        });
        throw sent.error;
    }
    return { probe: sent.probe, skip: emailSkipOf(sent.value) };
}

/** True when the title or body reads data this dry run made up itself. */
function textReadsSimulated(step, runState, ctx) {
    const texts = [step.title, step.body].filter((v) => typeof v === 'string').map((value) => ({ kind: 'template', value }));
    return collectBindingPaths(texts).some((p) => readsSimulated(p, runState, ctx));
}

/**
 * A dry run sends nothing, but it checks what it would send the way a live
 * run does (the dry-run honesty rule, ./execCode.js header). The guard hands a
 * `block` back as `wouldBlock` in a dry run; here that becomes what live makes
 * of it: an error row. A privacy check that could not run on this server is
 * the environment, so an amber 'would_fail_live' row; a block on text built
 * from data the dry run made up predicts nothing, so it is only annotated.
 * `_dryRun` marks the output as not really delivered (blankInputs.js).
 * @param {{ guarded: Awaited<ReturnType<typeof guardOutbound>>, known: string[], ignored: string[] }} checked
 */
function dryRunNotification(step, ctx, runState, checked) {
    const { guarded, known, ignored } = checked;
    const wouldNotify = {
        title: guarded.payload.title, body: guarded.payload.body, channels: known,
        ...(ignored.length ? { ignoredChannels: ignored } : {}),
    };
    const verdict = guarded.guarded;
    if (!verdict || !verdict.wouldBlock) return { output: { _dryRun: true, wouldNotify } };
    const categories = verdict.categories || [];
    const annotated = { _dryRun: true, wouldNotify, _guardrailWouldBlock: categories };
    if (textReadsSimulated(step, runState, ctx || {})) return { output: annotated };
    if (categories.length && categories.every((c) => c === 'privacy_protection_unavailable')) {
        return {
            output: { ...annotated, skipped: 'the privacy check could not run on this server; a live run would stop here' },
            skippedReason: 'would_fail_live',
        };
    }
    throw new safety.GuardrailBlockError(
        `Blocked by the Privacy Shield (${categories.join(', ') || 'sensitive data'}): a live run would not send this notification.`,
        { categories, scope: 'input' },
    );
}

/**
 * What the bell row of this run is: an automation's own, or a result of the feature that runs it (Cowork), with the
 * way to it. A notice that cannot be looked up never holds the delivery back.
 * @param {{ runId?: string | null, rootRunId?: string | null }} ctx
 * @returns {Promise<{ category: string, taskId?: string, link?: string }>}
 */
async function bellNotice(ctx) {
    const own = { category: 'ai_task' };
    if (!ctx?.runId || !hasRunnerPort('bellNotices')) return own;
    try {
        return (await runnerPort('bellNotices').noticeOf({ runId: ctx.runId, rootRunId: ctx.rootRunId })) ?? own;
    } catch (e) {
        log.warn('[Automation] could not look up what a notification belongs to:', /** @type {Error} */ (e).message);
        return own;
    }
}

/** A confirmed delivery must not be sent again when a later channel fails.
 * The receipt belongs to a single item in a single run, never to the step id. */
async function deliverChannels(ctx, mode, guarded, known, progress) {
    const { title, body } = guarded.payload;
    const bell = known.filter(c => c !== 'email');
    const logged = async (channels, kind, probe, durationMs) => {
        const meta = metaFor(kind);
        await safety.logEgress({
            toolName: meta.integration, toolArgs: { channels }, result: { delivered: true },
            probe, policy: guarded.policy, auditBase: guarded.auditBase, mode, integMeta: meta, durationMs,
        });
    };
    if (bell.length && progress.completed === 0) {
        await notificationStore.createNotification({
            userId: toolIdentity(ctx).userId,
            ...(await bellNotice(ctx)),
            title: title || 'Automation notification',
            message: body || '',
        });
        progress.completed = 1;
        await logged(bell, 'inapp', null, 0);
    }
    if (!known.includes('email') || progress.completed === 2) return null;
    if (bell.length) await progress.checkCancel?.();
    const t0 = Date.now();
    const mail = await sendNotificationEmail(ctx, mode, { title, body, known: ['email'], guarded, t0 });
    if (mail.skip) return mail.skip;
    progress.completed = 2;
    await logged(['email'], 'email', mail.probe, Date.now() - t0);
    return null;
}

/**
 * @param {string} mode
 * @param {import('./actionAttempts').Progress} progress
 */
async function execNotification(step, ctx, runState, mode, progress = { completed: 0 }) {
    const title = typeof step.title === 'string' ? require('../automationModel/bind').interpolateTemplate(step.title, runState) : '';
    const body = typeof step.body === 'string' ? require('../automationModel/bind').interpolateTemplate(step.body, runState) : '';
    const { known, ignored } = notificationChannels(step);

    // ── Safety: title/body are `{{…}}`-interpolated from runState — a single
    // `{{steps.s1.output}}` emails the whole payload — and this delivery step
    // was neither scanned nor logged. Email leaves the platform; the in-app
    // bell does not, so they are guarded against different destinations.
    // A dry run is guarded too, before it returns (dryRunNotification).
    const wantsEmail = known.includes('email');
    const notifyMeta = metaFor(wantsEmail ? 'email' : 'inapp');
    const guardedNotify = await guardOutbound(step, ctx, mode, {
        toolName: notifyMeta.integration,
        payload: { title, body },
        destination: wantsEmail ? 'external' : 'internal',
        integMeta: notifyMeta,
    });
    if (mode === 'dry_run') return dryRunNotification(step, ctx, runState, { guarded: guardedNotify, known, ignored });
    const outTitle = guardedNotify.payload.title;
    const outBody = guardedNotify.payload.body;

    const emailSkip = await deliverChannels(ctx, mode, guardedNotify, known, progress);
    const deliveredChannels = emailSkip ? known.filter(c => c !== 'email') : known;
    const delivered = {
        title: outTitle, body: outBody, channels: deliveredChannels,
        ...(ignored.length ? { ignoredChannels: ignored } : {}), ...(emailSkip ? { skippedChannels: [emailSkip] } : {}),
    };
    // Email was the only channel and it was skipped: an amber row with the
    // reason, not a green success.
    if (!deliveredChannels.length) return { output: { delivered, skipped: emailSkip.message }, skippedReason: emailSkip.reason };
    return { output: { delivered } };
}

module.exports = { execNotification };
