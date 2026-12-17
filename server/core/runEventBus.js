// @typecheck
/**
 * Automation run lifecycle and personal live updates.
 *
 * Internal consumers can subscribe to all runs. Personal streams are
 * indexed by participant so a busy workflow never wakes unrelated tabs.
 *
 * Events:
 *   run.started        { runId, automationId, triggerKind }
 *   run.finished       { runId, automationId, status, durationMs }
 *   run.failed         { runId, automationId, errorClass, error }
 *   step.started       { runId, stepId, stepType }
 *   step.finished      { runId, stepId, status, durationMs }
 *   step.heartbeat     { runId, stepId, at } — emitted every <30s while running
 *
 * Only the originating process invokes internal consumers. Other servers
 * receive notifications for personal streams and never repeat side effects.
 */

const { EventEmitter } = require('events');

const bus = new EventEmitter();
const lifecycle = new Set(['run.started', 'run.finished', 'run.failed', 'step.started', 'step.finished', 'step.heartbeat']);
/** @type {Map<string, Set<(event: RunEvent) => void>>} */
const byUser = new Map();
/** @type {Set<(live: boolean) => void>} */
const onDelivery = new Set();
/** @type {ReturnType<typeof import('./automationRunner/runRelay.mts').startRunRelay> | null} */
let relay = null;
let live = true;

function deliveryChanged(/** @type {boolean} */ online) {
    live = online;
    for (const notify of onDelivery) {
        try { notify(live); }
        catch (err) { require('../utils/bestEffort').bestEffort('core/runEventBus:delivery', err); }
    }
}

/** @param {import('ioredis').Redis | null} redis @param {string | undefined} secret */
function startRunRelay(redis, secret) {
    if (relay) return;
    // A lone server without Redis already has every event. With more
    // processes, continue local delivery and ask clients to check history.
    live = !redis && !process.env.REDIS_URL && Number(process.env.DB_POOL_PROCESSES || 1) === 1;
    if (!redis || !secret) return;
    try {
        relay = require('./automationRunner/runRelay.mts').startRunRelay(redis, secret, personal, deliveryChanged);
    } catch (err) {
        require('../utils/bestEffort').bestEffort('core/runEventBus:relay', err);
    }
}

function stopRunRelay() {
    relay?.close();
    relay = null;
    live = true;
}

/**
 * @param {string} userId
 * @param {(event: RunEvent) => void} handler
 * @param {(live: boolean) => void} [delivery]
 */
function onUserRunEvent(userId, handler, delivery) {
    if (!userId) return () => {};
    const listeners = byUser.get(userId) || new Set();
    byUser.set(userId, listeners);
    listeners.add(handler);
    if (delivery) onDelivery.add(delivery);
    return () => {
        if (delivery) onDelivery.delete(delivery);
        listeners.delete(handler);
        if (!listeners.size && byUser.get(userId) === listeners) byUser.delete(userId);
    };
}

/** @param {RunEvent} event */
function personal(event) {
    if (!event.userId || !lifecycle.has(event.type)) return false;
    deliver(event.userId, event);
    if (event.startedByUserId && event.startedByUserId !== event.userId) deliver(event.startedByUserId, event);
    return true;
}

function deliver(userId, event) {
    const listeners = byUser.get(userId);
    if (!listeners) return;
    for (const handler of [...listeners]) {
        try { handler(event); }
        catch (err) { require('../utils/bestEffort').bestEffort('core/runEventBus:deliver', err); }
    }
}

/**
 * @param {string | symbol} type
 */
function emitRunEvent(type, payload) {
    const event = { at: new Date().toISOString(), ...payload, type };
    if (personal(event)) relay?.publish(event);
    bus.emit(type, event);
}

/**
 * @param {string} type
 */
function onRunEvent(type, handler) {
    bus.on(type, handler);
    return () => bus.off(type, handler);
}

function onAny(handler) {
    /**
     * @param {string} _type
     */
    const wrap = (_type) => (payload) => handler(payload);
    const types = [...lifecycle];
    const wrappers = types.map(t => {
        const w = wrap(t);
        bus.on(t, w);
        return /** @type {[string, (payload: any) => any]} */ ([t, w]);
    });
    return () => { for (const [t, w] of wrappers) bus.off(t, w); };
}

/**
 * The end of a run that a PERSON closed outside the runner: an approval
 * withdrawn or rejected, a form wait cancelled, a paused leg handed to the leg
 * that continues it. The runner's own end events come from its lifecycle
 * emitter (runHeartbeat.makeLifecycleEmitter); this is the same shape for the
 * writes that bypass it, so a list that refreshes on events does not keep a
 * closed run "waiting" (run-watch F10).
 *
 * Same rules as the lifecycle emitter: nothing for a dry run, the journey's
 * rootRunId on every event, and no data keys for a run on its starter's own
 * connections (the stream goes to the owner). Never throws.
 *
 * @param {{ id: string, automationId?: string|null, userId?: string|null, startedByUserId?: string|null,
 *   rootRunId?: string|null, mode?: string|null, connectionsMode?: string|null } | null | undefined} run
 * @param {{ status: string, errorClass?: string|null, error?: string|null, summary?: string|null, continuedBy?: string|null }} end
 */
function emitRunClosed(run, end) {
    if (!run?.id || run.mode === 'dry_run') return;
    // A run on its starter's own connections streams no data (see above).
    const shown = run.connectionsMode === 'caller' ? {} : { error: end.error, summary: end.summary };
    const optional = { errorClass: end.errorClass, continuedBy: end.continuedBy, ...shown };
    const payload = {
        runId: run.id,
        automationId: run.automationId || null,
        userId: run.userId || null,
        startedByUserId: run.startedByUserId || null,
        rootRunId: run.rootRunId || run.id,
        status: end.status,
        ...Object.fromEntries(Object.entries(optional).filter(([, v]) => v)),
    };
    try {
        emitRunEvent(end.status === 'error' ? 'run.failed' : 'run.finished', payload);
    } catch (err) {
        require('../utils/bestEffort').bestEffort('core/runEventBus:emitRunClosed', err);
    }
}

module.exports = {
    emitRunEvent, emitRunClosed, onRunEvent, onAny, onUserRunEvent,
    startRunRelay, stopRunRelay, isLive: () => live,
};

/**
 * What a handler receives: the emitted payload plus `type` and `at`.
 * @typedef {{ type: string, at: string, runId?: string, automationId?: string, userId?: string, startedByUserId?: string, triggerKind?: string,
 *   stepId?: string, stepType?: string, status?: string, durationMs?: number, errorClass?: string,
 *   error?: string }} RunEvent
 */
