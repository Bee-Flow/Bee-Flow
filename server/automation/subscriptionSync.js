// @typecheck
/**
 * App-event subscription sync — one automation_event_subscriptions row per
 * app_event trigger (the primary `definition.trigger` AND every app_event
 * entry in `definition.triggers[]`), each tagged with its own triggerStepId
 * so dispatch.js seeds runDag from the trigger node that actually fired.
 *
 * Lived inside routes/automation/crud.js until 2026-09-04. It is shared now
 * because the MCP builder saves through builderTools/persistence.js, not
 * through PUT /:id — and an edit to an ACTIVE automation over MCP left the old
 * subscription (and its stale filter) in place until the next deactivate →
 * activate. Same code, same callers, one more entry point.
 */

const REAL_AUTOMATION_STORE = require("../stores/automationStore");
const REAL_TRIGGER_BUS = require("./triggerBus");
const log = require('../telemetry/log');
const { HttpError } = require('../core/http/errors');
const { fallback } = require('../utils/bestEffort');

// Test seam (_setDepsForTests): the store and the trigger bus this module talks
// to, swapped for fakes by a test instead of through the module cache. Same
// convention as triggerBus._setDepsForTests; read at call time.
/** @type {typeof REAL_AUTOMATION_STORE} */
let automationStore = REAL_AUTOMATION_STORE;
/** @type {typeof REAL_TRIGGER_BUS} */
let triggerBus = REAL_TRIGGER_BUS;

/**
 * @param {{ automationStore?: any, triggerBus?: any } | null} [over] omit to restore the real ones
 */
function _setDepsForTests(over = null) {
    automationStore = over?.automationStore || REAL_AUTOMATION_STORE;
    triggerBus = over?.triggerBus || REAL_TRIGGER_BUS;
}

/**
 * Reconcile app_event subscriptions for one automation. Reads the trigger
 * from the persisted definition (not the row's `triggerType`/`scheduleCron`
 * shorthand fields) so a single source of truth covers provider, event,
 * and filter.
 *
 * Today only Gmail mail.new is supported end-to-end; other providers
 * (google-calendar / msgraph / github) have polling/webhook handlers but
 * we keep this helper provider-agnostic so adding them later is one
 * dispatch table change.
 */
/**
 * Revoke any remote (MS Graph) subscriptions for an automation BEFORE its
 * local subscription rows are deleted — otherwise we lose the externalRef and
 * leak orphaned subscriptions at the provider that keep firing into the void
 * until they expire. Best-effort: a revoke failure is logged, never fatal.
 * @param {string} automationId
 * @param {string} userId
 */
async function revokeRemoteSubscriptions(automationId, userId) {
    await revokeRemote(() => automationStore.getSubscriptionsForAutomation(automationId), userId, automationId);
}

/**
 * The revoke pass behind revokeRemoteSubscriptions and revokeCoworkMailTrigger:
 * `load` answers the owner's rows (read inside the guard, so a failing read is
 * logged like a failing revoke), `label` names the owner in the log line.
 * @param {() => Promise<Array<{ provider: string, externalRef?: string | null }>>} load
 * @param {string | undefined | (() => string | undefined)} userId  or a getter, read after `load` ran
 * @param {string} label
 */
async function revokeRemote(load, userId, label) {
    try {
        const existing = await load();
        const msgraphSubs = existing.filter(s => s.provider === 'msgraph' && s.externalRef);
        if (msgraphSubs.length > 0) {
            const session = await triggerBus.loadSession(typeof userId === 'function' ? userId() : userId).catch((e) => fallback('automation/subscriptionSync:loadSession', e, null));
            for (const sub of msgraphSubs) {
                await triggerBus.revokeSubscription(sub, session);
            }
        }
    } catch (e) {
        log.warn(`[automation/subscriptionSync] revoke: revoke pass failed for ${label}: ${/** @type {Error} */ (e).message}`);
    }
}

// True if the primary trigger OR any definition.triggers[] entry is app_event
// — the cheap gate PUT /:id uses to decide whether a re-sync is worth doing.
function hasAppEventTrigger(def) {
    return [def?.trigger, ...(Array.isArray(def?.triggers) ? def.triggers : [])]
        .some(t => t?.kind === 'app_event');
}

/**
 * Order-insensitive fingerprint of every app_event trigger's firing config.
 * Used by the PUT handler to skip subscription re-syncs for definition edits
 * that don't touch any app-event trigger (A12).
 */
function appEventFingerprint(def) {
    const trigs = [def?.trigger, ...(Array.isArray(def?.triggers) ? def.triggers : [])]
        .filter(t => t && t.kind === 'app_event')
        .map(t => ({ id: t.id, provider: t.appEvent?.provider ?? null, event: t.appEvent?.event ?? null, filter: t.appEvent?.filter ?? null }))
        .sort((a, b) => String(a.id).localeCompare(String(b.id)));
    return JSON.stringify(trigs);
}

/**
 * @param {string} automationId
 * @param {string} userId
 */
async function syncAppEventSubscription(automationId, userId, def) {
    // Snapshot the existing rows BEFORE the wipe so an unchanged trigger's
    // poller cursor can carry over (A12). The cursor is a provider-stream
    // position independent of the filter, so carrying it across a filter
    // change is correct — the interim events get delivered and re-filtered.
    // A genuinely NEW trigger still bootstraps with null (no history claim).
    let priorSubs = [];
    try { priorSubs = await automationStore.getSubscriptionsForAutomation(automationId) || []; }
    catch (err) { fallback('automation/subscriptionSync:syncAppEventSubscription', err); /* fall back to fresh bootstrap */ }

    // Revoke any existing remote subscriptions BEFORE wiping the rows.
    await revokeRemoteSubscriptions(automationId, userId);
    await automationStore.deleteSubscriptionsForAutomation(automationId);

    // definition.trigger is the primary trigger; definition.triggers[] holds
    // additional webhook/app_event-only entries (scoped multi-trigger slice —
    // see automation/validate.js's `triggers[]` rules). Each app_event trigger
    // — primary or additional — gets its own subscription row, tagged with
    // triggerStepId so dispatch.js can seed runDag from the SPECIFIC node that
    // fired instead of always starting at the primary trigger.
    const appEventTriggers = [def?.trigger, ...(Array.isArray(def?.triggers) ? def.triggers : [])]
        .filter(t => t && t.kind === 'app_event' && t.appEvent?.provider && t.appEvent?.event);
    for (const trig of appEventTriggers) {
        // Match the prior row for THIS trigger: by triggerStepId when the old
        // row carries one, else (legacy rows, all triggerStepId=null) by
        // provider+event.
        const prior = priorSubs.find(s => s.provider === trig.appEvent.provider
            && s.eventType === trig.appEvent.event
            && (s.triggerStepId ? s.triggerStepId === trig.id : true)) || null;
        await syncOneAppEventTrigger(automationId, userId, trig, prior);
    }
}

/**
 * @param {string} automationId
 * @param {string} userId
 */
async function syncOneAppEventTrigger(automationId, userId, trig, prior = null) {
    const provider = trig.appEvent.provider;
    const event = trig.appEvent.event;

    // Mode resolution:
    //   - Gmail: polling (Pub/Sub push at /events/gmail exists but we don't
    //     auto-provision the watch yet).
    //   - MS Graph: webhook when PUBLIC_BASE_URL is set; falls back to
    //     polling-mode otherwise (which has no handler today, so the user
    //     gets a deactivated trigger — acceptable on local/dev installs).
    //   - GitHub: webhook (handled by /events/github inbound route).
    //   - Nextcloud: webhook when the user is connector-bound (the ExApp
    //     event-bridge pushes to /events/nextcloud); polling otherwise. The
    //     polling tick still runs as crash-recovery backstop when
    //     last_push_at goes stale.
    //   - Others: polling.
    /** @type {string} */
    let mode;
    if (provider === 'msgraph') {
        // A shared mailbox is always polled: Graph refuses change
        // notifications on it for delegated access (pollers/msGraphMail.mts).
        mode = msGraphMailMode(event, trig.appEvent?.filter);
    } else if (provider === 'github') {
        mode = 'webhook';
    } else if (provider === 'nextcloud') {
        // Per-event, not per-user. Events with a triggerBus poller MUST be
        // 'polling' regardless of hosting — otherwise calendar.event.upcoming /
        // file.new / activity.new never fire. Push-only events (share/deck/talk/
        // calendar mutations) are 'webhook' for connector-bound users (the ExApp
        // event-bridge delivers them) and 'polling' otherwise (no producer — the
        // poll tick simply no-ops, no handler error).
        //
        // (Fixes the prior `u?.ncUid` check: getUser returns the raw column
        // `nc_uid`, so ncUid was always undefined and every NC sub fell to
        // polling — which happened to be the only thing that worked.)
        const NC_POLLER_EVENTS = new Set([
            'file.new', 'file.changed', 'share.received',
            'activity.new', 'notification.new', 'calendar.event.upcoming',
        ]);
        if (NC_POLLER_EVENTS.has(event)) {
            mode = 'polling';
        } else {
            let isConnector = false;
            try {
                const userStore = require('../stores/userStore');
                const u = await userStore.getUser(userId).catch((e) => fallback('automation/subscriptionSync:syncOneAppEventTrigger', e, null));
                isConnector = u?.provider === 'nextcloud_connector';
            } catch (err) { fallback('automation/subscriptionSync:syncOneAppEventTrigger#2', err); /* default below */ }
            mode = isConnector ? 'webhook' : 'polling';
        }
    } else {
        // Declaration-driven providers say how they are produced; anything that
        // is not push-delivered gets polled, which is also the safe default for
        // a provider with no declaration at all.
        let declaredKind = null;
        try {
            declaredKind = require('./triggerSources').getEventDef(provider, event)?.source?.kind || null;
        } catch (err) { fallback('automation/subscriptionSync:syncOneAppEventTrigger#3', err); /* fall through to polling */ }
        mode = declaredKind === 'push' ? 'webhook' : 'polling';
    }

    const sub = await automationStore.createSubscription({
        automationId,
        userId,
        provider,
        eventType: event,
        mode,
        filter: trig.appEvent?.filter || null,
        triggerStepId: trig.id,
        // Carry the poller cursor across a re-sync (A12): a null cursor makes
        // every poller re-anchor to "now" and silently skip everything since
        // the last poll. externalRef/clientState are NOT carried — MS Graph
        // provisioning below mints fresh ones.
        lastCursor: prior?.lastCursor ?? null,
    });

    if (provider === 'msgraph' && mode === 'webhook') await provisionGraphWebhook(sub, userId);
}

/**
 * Own mailbox: a Graph webhook when the install has a public URL, polling
 * otherwise. A shared mailbox and a selection are always polled (see below).
 * @param {string} event
 * @param {Record<string, unknown> | null | undefined} filter
 */
function msGraphMailMode(event, filter) {
    return !watchesSharedMailbox(event, filter) && triggerBus.getPublicBaseUrl() ? 'webhook' : 'polling';
}

/**
 * For MS Graph webhook subscriptions, register at MS Graph itself and store the
 * externalRef so the renewal pass can refresh and the notification handler can
 * validate clientState.
 * @param {{ id: string }} sub
 * @param {string} userId
 */
async function provisionGraphWebhook(sub, userId) {
    try {
        const session = await triggerBus.loadSession(userId).catch((e) => fallback('automation/subscriptionSync:syncOneAppEventTrigger#4', e, null));
        const result = await triggerBus.provisionSubscription(sub, session);
        if (result) {
            await automationStore.updateSubscription(sub.id, {
                externalRef: result.externalRef,
                expiresAt: result.expiresAt,
                clientState: result.clientState,
            });
        } else {
            // No Graph subscription: provisionSubscription already logged why,
            // once. The row stays; a webhook row without push is due for the
            // crash-recovery poll, so an event with a poller (own-mailbox
            // mail.new, OneDrive file.new / file.changed) keeps firing.
            log.info(`[automation/subscriptionSync] no MS Graph push for sub ${sub.id}; events with a poller come from the polling tick`);
        }
    } catch (e) {
        log.warn(`[automation/subscriptionSync] MS Graph provisioning threw for sub ${sub.id}: ${/** @type {Error} */ (e).message}`);
    }
}

/**
 * Must this msgraph trigger be polled? A shared mailbox: Graph refuses change
 * notifications on it for delegated access (pollers/msGraphMail.mts); an address
 * that does not parse counts as one, so the poller reports it every tick. A
 * selection (a category or a folder): a change, which no "new mail" notification reports.
 * @param {string} event
 * @param {Record<string, unknown> | null | undefined} filter
 */
function watchesSharedMailbox(event, filter) {
    if (event !== 'mail.new' || !filter) return false;
    if (require('./triggerBus/pollers/msGraphMailSelection.mts').mailSelectionOf(filter)) return true;
    if (filter.mailbox === undefined || filter.mailbox === null) return false;
    try { return require('../core/integrations/outlookMailbox.mts').parseMailbox(filter.mailbox).shared; } catch { return true; }
}

// ── Cowork owner: an agent that starts on a new mail ────────────────────────
//
// One subscription row per Cowork item (cowork_schedule_id), made the same way
// as an automation's: Gmail is polled, Outlook gets a Graph webhook for the own
// mailbox when the install has a public URL and is polled otherwise (a shared
// mailbox is always polled). The event itself arrives through triggerBus
// dispatch, which hands rows with a cowork_schedule_id to core/cowork/mailTriggerRun.

/** provider → the one event a Cowork item can start on. */
const COWORK_MAIL_EVENTS = { gmail: 'mail.new', msgraph: 'mail.new' };

/**
 * Does this session hold a token of `provider`'s own account? The legacy
 * `accessToken` belongs to `oauthProvider`: a Microsoft token is not a Gmail
 * connection (and the other way round). A session that does not say whose
 * token it is counts for both, as it did before.
 * @param {Record<string, any> | null | undefined} session  triggerBus.loadSession
 * @param {string} provider
 */
function hasMailCredentials(session, provider) {
    if (!session) return false;
    const owner = provider === 'msgraph' ? 'microsoft' : 'google';
    return !!((session.oauthProvider === owner && session.accessToken)
        || session.automationProviders?.[owner]?.accessToken
        || (!session.oauthProvider && session.accessToken));
}

/**
 * The mail apps this user can start an agent from: the same question
 * assertMailTriggerReady asks at save time, so what the composer offers and
 * what a save accepts cannot differ. Ids only, nothing about the account.
 * @param {string} userId
 * @returns {Promise<string[]>}
 */
async function connectedMailProviders(userId) {
    const session = await triggerBus.loadSession(userId).catch((e) => fallback('automation/subscriptionSync:connectedMailProviders', e, null));
    return Object.keys(COWORK_MAIL_EVENTS).filter((provider) => hasMailCredentials(session, provider));
}

/**
 * Refuse a mail trigger the user cannot back with a connected mailbox, BEFORE
 * anything is stored. A 409 `mail_not_connected` tells the UI to ask for a
 * (re)connect instead of saving a trigger that would never fire.
 * @param {string} userId
 * @param {{ provider?: string, event?: string }} trigger
 */
async function assertMailTriggerReady(userId, trigger) {
    const provider = String(trigger?.provider || '');
    if (!Object.hasOwn(COWORK_MAIL_EVENTS, provider) || COWORK_MAIL_EVENTS[/** @type {'gmail'|'msgraph'} */ (provider)] !== trigger?.event) {
        throw new HttpError(400, 'unsupported_mail_trigger', 'Only a new mail in Gmail or Outlook can start an agent.');
    }
    const session = await triggerBus.loadSession(userId).catch((e) => fallback('automation/subscriptionSync:assertMailTriggerReady', e, null));
    if (!hasMailCredentials(session, provider)) {
        throw new HttpError(409, 'mail_not_connected', `Connect your ${provider === 'gmail' ? 'Gmail' : 'Outlook'} account first, then save the trigger again.`);
    }
}

/**
 * Make the subscription of a Cowork item match the item: an active app_event
 * item gets (a fresh) one, anything else (paused, a clock item) has none.
 * The poller cursor carries over a re-sync of the same provider, so an edit of
 * the filter does not skip the mails that came in meanwhile; a resume after a
 * pause starts clean (the pause deleted the row), so mail from the pause does
 * not suddenly fire.
 * @param {{ id: string, userId: string, isActive?: boolean | null, triggerKind?: string | null,
 *   trigger?: { provider?: string, event?: string, filter?: Record<string, unknown> | null } | null }} schedule
 */
async function syncCoworkMailTrigger(schedule) {
    // The one entry for an item's subscription: an item that starts on a new file has its own kind of row.
    if (schedule.triggerKind === 'file') return require('./coworkFileSubscription').syncCoworkFileTrigger(schedule, revokeCoworkMailTrigger);
    const trig = schedule.trigger;
    if (schedule.isActive === false || schedule.triggerKind !== 'app_event' || !trig?.provider) {
        await revokeCoworkMailTrigger(schedule.id);
        return null;
    }
    await assertMailTriggerReady(schedule.userId, trig);
    const provider = trig.provider;
    const event = COWORK_MAIL_EVENTS[/** @type {'gmail'|'msgraph'} */ (provider)];

    let priorCursor = null;
    try {
        const prior = (await automationStore.getSubscriptionsForCoworkSchedule(schedule.id) || [])[0];
        if (prior && prior.provider === provider) priorCursor = prior.lastCursor ?? null;
    } catch (err) { fallback('automation/subscriptionSync:syncCoworkMailTrigger', err); /* fresh bootstrap */ }
    await revokeCoworkMailTrigger(schedule.id);

    const mode = provider === 'msgraph' ? msGraphMailMode(event, trig.filter) : 'polling';
    const sub = await automationStore.createSubscription({
        coworkScheduleId: schedule.id,
        userId: schedule.userId,
        provider,
        eventType: event,
        mode,
        filter: trig.filter || null,
        lastCursor: priorCursor,
    });
    if (provider === 'msgraph' && mode === 'webhook') await provisionGraphWebhook(sub, schedule.userId);
    return sub;
}

/**
 * Delete the subscription row(s) of a Cowork item and revoke the remote Graph
 * subscription first (the row holds its id). Best effort like the automation one.
 * @param {string} scheduleId
 */
async function revokeCoworkMailTrigger(scheduleId) {
    /** @type {string | undefined} */
    let userId;
    await revokeRemote(async () => {
        const rows = await automationStore.getSubscriptionsForCoworkSchedule(scheduleId) || [];
        userId = rows[0]?.userId;
        return rows;
    }, () => userId, `cowork schedule ${scheduleId}`);
    await automationStore.deleteSubscriptionsForCoworkSchedule(scheduleId);
}

// The cowork store resumes mail triggers after an OAuth reconnect but may not require this feature: it is handed the sync here.
require('../stores/coworkStore').setMailTriggerSync(syncCoworkMailTrigger);

module.exports = { _setDepsForTests, syncAppEventSubscription, revokeRemoteSubscriptions, syncCoworkMailTrigger, revokeCoworkMailTrigger, assertMailTriggerReady, connectedMailProviders, hasAppEventTrigger, appEventFingerprint };

/** @typedef {{ id?: string, kind?: string, appEvent?: { provider?: string, event?: string, filter?: Record<string, unknown>|null } }} AppTrigger */

/** @typedef {{ provider?: string, eventType?: string, triggerStepId?: string|null, lastCursor?: any, externalRef?: string }} PriorSubscription */
