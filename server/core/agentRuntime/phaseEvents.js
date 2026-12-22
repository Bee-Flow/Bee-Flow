// @typecheck
/**
 * Pre-LLM phase events.
 *
 * Each chat runtime opens an SSE stream and writes events with its own
 * `send(event, data)` helper (or in the streaming agent path, a
 * `onEvent(type, data)` callback). These helpers wrap that emitter so a
 * single `phase` event format flows through to the UI:
 *
 *   { stage, status: 'start' | 'end', detail?, durationMs? }
 *
 * The UI uses these to render a status line ("Reading attachment…",
 * "Searching knowledge base…") above the typing dots so users see what is
 * happening during the seconds before the first LLM token streams.
 */

const { bestEffort, fallback } = require('../../utils/bestEffort');

function emitPhase(send, stage, detail) {
    if (typeof send !== 'function' || !stage) return;
    try {
        send('phase', { stage, status: 'start', detail: detail || undefined });
    } catch (err) { bestEffort('core/agentRuntime/phaseEvents:emitPhase', err); /* never block the chat on telemetry failures */ }
}

/**
 * @param {PhaseSend} send
 * @param {string} stage
 * @param {number} [durationMs]
 */
function emitPhaseEnd(send, stage, durationMs) {
    if (typeof send !== 'function' || !stage) return;
    try {
        send('phase', { stage, status: 'end', durationMs: Number.isFinite(durationMs) ? durationMs : undefined });
    } catch (err) { bestEffort('core/agentRuntime/phaseEvents:emitPhaseEnd', err); /* swallow */ }
}

/**
 * @template T
 * @param {PhaseSend} send
 * @param {string} stage
 * @param {string | null | undefined} detail
 * @param {() => Promise<T> | T} fn
 * @returns {Promise<T>}
 */
async function withPhase(send, stage, detail, fn) {
    emitPhase(send, stage, detail);
    const t = Date.now();
    try {
        return await fn();
    } finally {
        emitPhaseEnd(send, stage, Date.now() - t);
    }
}

/**
 * The privacy-scan phase, reporting which part of a big paste it is on.
 *
 * Text over one window is scanned window by window against a CPU model at
 * roughly 4ms/char, so a 40k-char paste is minutes of work. A single "start"
 * event at the top of that is indistinguishable from a hang — and the stream
 * stays silent long enough for a proxy to consider it dead. Re-emitting the
 * phase per completed window fixes both: the user sees "part 3/6", and bytes
 * keep flowing.
 *
 * Every one of the three chat runtimes used to derive the stage from its own
 * copy of `len > 8000`, which is the window size spelled out a fourth time.
 * Ask the scanner instead.
 *
 * With `timing.orgId` the check's duration is written down for that organisation's
 * administrators (core/privacy/scanTiming.mts): numbers only.
 *
 * @param {PhaseSend} send  the runtime's SSE emitter / onEvent callback
 * @param {string} text    the text about to be scanned
 * @param {{ orgId?: string | null, afterMs?: number }} [timing]
 * @returns {{stage:string, onProgress:(progress?: { done?: number, total?: number }) => void, end:() => void}}
 */
function startPrivacyScanPhase(send, text, timing) {
    let total = 1;
    try {
        total = require('../privacy/piiDetection').windowCountFor(text || '');
    } catch (err) { fallback('core/agentRuntime/phaseEvents:startPrivacyScanPhase', err); /* scanner unavailable → treat as a single part */ }
    const stage = total > 1 ? 'privacy_scan_large' : 'privacy_scan';
    const startedAt = Date.now();
    // A cached or short scan should never flash a status line. Large pastes
    // still give immediate, numbered progress and keep the stream alive.
    let shown = total > 1;
    let ended = false;
    const timer = shown ? null : setTimeout(() => {
        if (ended) return;
        shown = true;
        emitPhase(send, stage);
    }, timing?.afterMs ?? 400);
    if (shown) emitPhase(send, stage, `1/${total}`);
    return {
        stage,
        onProgress: (/** @type {{done?: number, total?: number}} */ { done, total: n } = {}) => {
            if (!ended && shown && n > 1 && done < n) emitPhase(send, stage, `${done + 1}/${n}`);
        },
        end: () => {
            if (ended) return;
            ended = true;
            if (timer) clearTimeout(timer);
            const ms = Date.now() - startedAt;
            if (shown) emitPhaseEnd(send, stage, ms);
            if (timing?.orgId) require('../privacy/scanTiming.mts').recordPrivacyCheck(timing.orgId, 'message', ms);
        },
    };
}

/**
 * The privacy check of a tool round's results, with the line "Checking the
 * results for personal data…" — but only once it has taken longer than
 * `afterMs`, so a quick check does not flicker a line on and off between two
 * tool steps. A slow one (a busy guard, a long result) shows a line instead of dead air.
 * The duration is written down for the organisation either way.
 *
 * @template T
 * @param {PhaseSend} send
 * @param {{ orgId?: string | null, afterMs?: number }} opts
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function withSlowPrivacyPhase(send, { orgId = null, afterMs = 700 }, fn) {
    const stage = 'privacy_scan_results';
    const startedAt = Date.now();
    let shown = false;
    const timer = setTimeout(() => { shown = true; emitPhase(send, stage); }, afterMs);
    try {
        return await fn();
    } finally {
        clearTimeout(timer);
        const ms = Date.now() - startedAt;
        if (shown) emitPhaseEnd(send, stage, ms);
        if (orgId) require('../privacy/scanTiming.mts').recordPrivacyCheck(orgId, 'tool_results', ms);
    }
}

/**
 * The text a message contributes to a scan (string or content-block array).
 * @param {{ content?: string | Array<{ type?: string, text?: string }> } | null | undefined} message
 * @returns {string}
 */
function messageText(message) {
    const content = message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) return content.find(p => p.type === 'text')?.text || '';
    return '';
}

module.exports = { emitPhase, emitPhaseEnd, withPhase, startPrivacyScanPhase, withSlowPrivacyPhase, messageText };

/**
 * The runtime's SSE emitter / onEvent callback.
 * @typedef {(event: string, data: Record<string, unknown>) => void} PhaseSend
 */
