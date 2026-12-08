// @typecheck strict
/**
 * Interrupted-turn persistence for direct chat.
 *
 * Direct chat persists the conversation once, at the very end of a turn. When
 * the turn dies AFTER a side-effecting tool already ran (stream error, adapter
 * failure), that single save never happens: the DB keeps no trace of the tool
 * call, so on the next turn the model happily repeats it — e.g. creating the
 * same YouTrack issue twice.
 *
 * buildInterruptedTurnMessages assembles the user + assistant rows for that
 * failure path. What the person reads (`content`) and what the model reads
 * back on later turns (`modelNote`) are kept apart: the person gets one calm
 * line in their own language ("De wijziging staat klaar als versie 6; daarna
 * viel de verbinding weg.") with the file cards the turn made, the model gets
 * the "already completed, do not repeat" note (../../../routes/ai/directChat/promptHistory.js
 * reads it in place of `content`), which is what actually stops the re-execution.
 *
 * interruptedLine({ files, error, locale, translate }) is that calm line;
 * shownMessages(messages, { locale, translate }) is a stored conversation as the person is shown it: no note for the
 * model, and an answer stored before the note was kept apart gets the calm line in its place.
 * endWithCalmLine(turn, line) ends the live turn on it (a `content` and a
 * `done` marked `interrupted`, no `error`): the work is there, so the person is not told it failed.
 */

const { isSideEffect } = require('../../../automation/sideEffectMap');
const { placeTurnRows, modelNoteOf } = require('../../../core/conversation/historyMerge');

/** What the person reads when no line in their words was made (a test, an older caller). */
const DEFAULT_LINE = 'The steps above were done; then the answer stopped.';

/**
 * The newest version a file card of this turn holds, if any.
 * @param {unknown} files
 * @returns {number | null}
 */
function newestVersionOf(files) {
    const cards = Array.isArray(files) ? files : [];
    for (let i = cards.length - 1; i >= 0; i--) {
        const version = /** @type {{ officeOf?: { version?: unknown } } | null} */ (cards[i])?.officeOf?.version;
        if (typeof version === 'number' && Number.isInteger(version) && version > 0) return version;
    }
    return null;
}

/**
 * The calm line the person reads after a turn that did its work and then lost its answer.
 * @param {{ files?: unknown, error?: unknown, locale: string,
 *   translate: (locale: string, key: string, vars?: Record<string, unknown>) => Promise<string> }} p
 * @returns {Promise<string>}
 */
async function interruptedLine({ files, error, locale, translate }) {
    const { isConnectionLost } = require('./busyRetry.mts');
    const then = isConnectionLost(error) ? '_connection' : '';
    const version = newestVersionOf(files);
    return version === null
        ? translate(locale, `chat_interrupted.steps_done${then}`, {})
        : translate(locale, `chat_interrupted.version_ready${then}`, { version });
}

/** @param {unknown} args */
function _previewArgs(args) {
    try {
        const s = JSON.stringify(args || {});
        return s.length > 160 ? s.slice(0, 160) + '…' : s;
    } catch {
        return '{}';
    }
}

/**
 * What the person reads: the answer streamed before it stopped, then the calm line.
 * @param {string | null | undefined} partialContent @param {string | null | undefined} visibleLine
 */
function visibleContent(partialContent, visibleLine) {
    const said = typeof partialContent === 'string' && partialContent.trim() ? `${partialContent.trimEnd()}\n\n` : '';
    return said + (visibleLine || DEFAULT_LINE);
}

/**
 * What the model reads back on later turns: the actions that happened, which it must not repeat.
 * @param {{ name?: string, args?: unknown, status?: string, resultPreview?: unknown }[]} sideEffecting
 * @param {string | null | undefined} errorNote
 */
function noteForModel(sideEffecting, errorNote) {
    const lines = sideEffecting.map(t =>
        ` - ${t.name}(${_previewArgs(t.args)}) → ${String(t.resultPreview || t.status || 'done').slice(0, 200)}`
    );
    return '[The response was interrupted by an error, but these actions had ALREADY completed and MUST NOT be repeated:\n' +
        lines.join('\n') +
        `\nError: ${errorNote || 'unknown error'}]`;
}

/**
 * @param {{ baseMessages: Record<string, unknown>[], // - existing conversation messages (from DB); not mutated
 *   tokenizedMessage?: string | null, // - the user's message (tokenized form, as persisted normally); none on a files-only turn
 *   persistedAttachments?: unknown[], // - attachment metadata for the user row
 *   toolHistory: { name?: string, args?: unknown, status?: string, resultPreview?: unknown }[], // - collected tool calls: { name, args, status, resultPreview }
 *   errorNote: string, // - human-readable reason the turn was interrupted
 *   isSideEffect?: (toolName: string) => boolean, // - (toolName) => boolean; defaults to sideEffectMap
 *   anchorId?: string | null, visibleLine?: string | null, partialContent?: string | null, files?: unknown[] | null }} params
 *   anchorId: the stored message the turn was asked on (see placeTurnRows); visibleLine: what the person reads
 *   (interruptedLine); partialContent: the answer text streamed before it stopped; files: the file cards the turn made
 * @returns {Record<string, unknown>[]|null} full message list to persist, or null when nothing side-effecting ran
 */
function buildInterruptedTurnMessages({
    baseMessages,
    tokenizedMessage,
    persistedAttachments,
    toolHistory,
    errorNote,
    isSideEffect: isSideEffectFn = isSideEffect,
    anchorId = null,
    visibleLine = null,
    partialContent = null,
    files = null,
}) {
    const history = Array.isArray(toolHistory) ? toolHistory : [];
    const sideEffecting = history.filter(t => t && t.name && isSideEffectFn(t.name));
    if (sideEffecting.length === 0) return null;

    const timestamp = new Date().toISOString();

    /** @type {{ role: string, content: string | null | undefined, timestamp: string, attachments?: unknown[] }} */
    const userSave = { role: 'user', content: tokenizedMessage, timestamp };
    if (Array.isArray(persistedAttachments) && persistedAttachments.length > 0) {
        userSave.attachments = persistedAttachments;
    }

    /** @type {Record<string, unknown>} */
    const assistantSave = {
        role: 'assistant',
        content: visibleContent(partialContent, visibleLine),
        modelNote: noteForModel(sideEffecting, errorNote),
        timestamp,
        interrupted: true,
        toolHistory: history,
    };
    if (Array.isArray(files) && files.length > 0) assistantSave.files = files;

    return placeTurnRows(baseMessages || [], [userSave, assistantSave], anchorId);
}

/**
 * A stored conversation as the person is shown it: the note for the model left out, and an answer stored before that
 * note was kept apart (its text was the note) shown as the calm line.
 * @param {unknown} messages
 * @param {{ locale: string, translate: (locale: string, key: string, vars?: Record<string, unknown>) => Promise<string> }} words
 * @returns {Promise<unknown>}
 */
async function shownMessages(messages, { locale, translate }) {
    if (!Array.isArray(messages)) return messages;
    const shown = [];
    for (const m of messages) {
        if (!m || typeof m !== 'object' || modelNoteOf(m) === null) { shown.push(m); continue; }
        const { modelNote, ...rest } = /** @type {Record<string, unknown>} */ (m);
        if (typeof modelNote === 'string' && modelNote) { shown.push(rest); continue; }
        // Stored before the split: its text is the note. Which error it was is in the note's last line; the line is
        // worked out per row, from that row's own files and error.
        const calm = await interruptedLine({ files: rest.files, error: new Error(String(rest.content).includes('Connection error') ? 'Connection error.' : ''), locale, translate });
        shown.push({ ...rest, content: calm });
    }
    return shown;
}

/**
 * shownMessages for this request's person, in their language.
 * @param {Parameters<typeof import('../../../i18n/personLocale.mts').personLocale>[0]} req
 * @param {string} userId
 * @param {unknown} messages
 */
async function shownMessagesFor(req, userId, messages) {
    const { personLocale } = require('../../../i18n/personLocale.mts');
    const { translate } = require('../../../i18n/translate');
    return shownMessages(messages, { locale: await personLocale(req, userId), translate });
}

/**
 * End the live turn on the calm line: after what was already streamed, then `done`. False when the stream is gone.
 * @param {{ res: { writableEnded?: boolean }, send: (event: string, data: unknown) => void, fullContent?: string,
 *   convId?: string | null, incognito?: boolean }} turn
 * @param {string} line
 * @returns {boolean}
 */
function endWithCalmLine(turn, line) {
    if (turn.res.writableEnded) return false;
    const before = typeof turn.fullContent === 'string' && turn.fullContent.trim() ? '\n\n' : '';
    turn.send('content', { text: before + line });
    const { incognitoDonePayload } = require('../../../core/conversation/incognito.mts');
    // Marked as the stored row is (`interrupted`), so the client treats the live answer as it will after a reload.
    const done = { conversationId: turn.convId, interrupted: true };
    turn.send('done', turn.incognito ? incognitoDonePayload(done) : done);
    return true;
}

module.exports = { buildInterruptedTurnMessages, interruptedLine, endWithCalmLine, shownMessages, shownMessagesFor };
