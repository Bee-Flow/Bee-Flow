// @typecheck strict
/**
 * Direct Chat — the SSE events a settled batch of tool results produces.
 *
 * Runs sequentially after all tools of a round settle, so the drafts cannot
 * race. Both tool loops (the non-streaming pre-check and the streamed one)
 * call this; they now differ only in the notebook rollback, which can only
 * fire once content has been streamed. Both carry `_toolName` — see toolExec.js.
 */

/**
 * @param {ReturnType<typeof import('../../../routes/ai/directChat/turnState').createTurnState>} turn
 * @param {Array<{ _toolName?: string, _toolResult?: {
 *   _action?: string, content?: string, _nbWriteFailed?: boolean, _revertContent?: string, _sources?: unknown[],
 *   audioUrl?: string, file?: Record<string, unknown>,
 *   draft?: { to?: string, subject?: string, body?: string, action?: string, title?: string, startTime?: string, endTime?: string, eventId?: string, [key: string]: unknown },
 * } }>} toolResults
 * @param {{ streamed: boolean }} opts
 */
function emitToolResultEvents(turn, toolResults, { streamed }) {
    const { send, collectedEmailDrafts, collectedCalendarDrafts, generatedAudio, generatedFiles } = turn;
    for (const tr of toolResults) {
        const toolResult = tr._toolResult;
        if (!toolResult) continue;
        // ask_user: the card for the person; the loops stop after this round (core/conversation/askForm.mts).
        const askForm = require('../../../core/conversation/askForm.mts').askFormOf(toolResult);
        if (askForm && !turn.askForm) {
            turn.askForm = askForm;
            send('ask_form', { form: askForm });
        }
        // show_ui, or an MCP result with A2UI: the interface for the person; the turn goes on (core/conversation/a2uiTool.mts).
        const a2ui = require('../../../core/conversation/a2uiTool.mts').a2uiOf(toolResult);
        if (a2ui) {
            turn.a2uiShown.push(...a2ui.messages);
            send('a2ui', { messages: a2ui.messages });
        }
        // Emit email_draft SSE event for user approval (with dedup)
        if (toolResult._action === 'email_draft') {
            const draftKey = JSON.stringify({ to: toolResult.draft?.to, subject: toolResult.draft?.subject, body: toolResult.draft?.body });
            const alreadySent = collectedEmailDrafts.some(d => JSON.stringify({ to: d.to, subject: d.subject, body: d.body }) === draftKey);
            if (!alreadySent) {
                send('email_draft', toolResult.draft);
                collectedEmailDrafts.push(/** @type {typeof collectedEmailDrafts[number]} */ (toolResult.draft)); // a draft action carries its draft
            }
        }
        // Emit calendar_draft SSE event for user approval (with dedup).
        // Key on the REAL draft fields (action/title/startTime/endTime/
        // eventId) — the old key read summary/start/end which calendar
        // drafts never carry, so the dedup was a no-op and the model
        // re-calling the tool across rounds duplicated the card.
        if (toolResult._action === 'calendar_draft') {
            const calKey = /** @param {{ action?: string, title?: string, startTime?: string, endTime?: string, eventId?: string } | undefined} d */ (d) => JSON.stringify({ action: d?.action, title: d?.title, startTime: d?.startTime, endTime: d?.endTime, eventId: d?.eventId });
            const draftKey = calKey(toolResult.draft);
            const alreadySent = collectedCalendarDrafts.some(d => calKey(d) === draftKey);
            if (!alreadySent) {
                send('calendar_draft', toolResult.draft);
                collectedCalendarDrafts.push(/** @type {typeof collectedCalendarDrafts[number]} */ (toolResult.draft)); // a draft action carries its draft
            }
        }
        // Emit linkedin_draft SSE event for user approval
        if (toolResult._action === 'linkedin_draft') {
            send('linkedin_draft', toolResult.draft);
        }
        // Emit contacts_draft SSE event for user approval
        if (toolResult._action === 'contacts_draft') {
            send('contacts_draft', toolResult.draft);
        }
        // Emit keep_draft SSE event for user approval
        if (toolResult._action === 'keep_draft') {
            send('keep_draft', toolResult.draft);
        }
        // Emit workspace_update SSE event. Render-time un-tokenisation:
        // the stored workspace_content keeps the raw tokens (so the AI
        // can re-read them via notebook_read in a later turn), but the
        // user-facing SSE payload gets `[person_N]` → real values
        // restored from the conversation token map.
        if (toolResult._action === 'workspace_update' && toolResult.content && toolResult.content.trim()) {
            const { restoreTokens } = require('../../../core/privacy/piiDetection');
            const _convMapForWs = require('../../../core/dlp/dlpRunner').getConversationTokenMap(turn.convId);
            const rendered = restoreTokens(toolResult.content, _convMapForWs);
            send('workspace_update', { content: rendered });
            turn.notebookWriteCommitted = true;
        }
        // Write failed after partial content was live-streamed to the panel — roll back to last persisted content.
        if (streamed && toolResult._nbWriteFailed && turn._nbStreamLastLen > 0) {
            /** @type {Pick<typeof import('../../../core/privacy/piiDetection'), 'restoreTokens'>} */
            const { restoreTokens } = require('../../../core/privacy/piiDetection');
            const _convMapForWs = require('../../../core/dlp/dlpRunner').getConversationTokenMap(turn.convId);
            send('workspace_update', { content: restoreTokens(toolResult._revertContent || '', _convMapForWs) });
            turn._nbStreamLastLen = 0;
        }
        // Emit kb_sources SSE event, and keep the cards for the assistant row
        // (next to the injected passages' cards, a passage once).
        if (toolResult._action === 'kb_sources' && (toolResult._sources?.length ?? 0) > 0) {
            send('kb_sources', { sources: toolResult._sources });
            require('../../../core/kb/citation').addCitations(turn.kbSources, /** @type {import('../../../core/kb/citation').CitationLike[]} */ (toolResult._sources)); // source cards
        }
        // Track audio URLs for persistence
        if (toolResult.audioUrl) {
            generatedAudio.push({ url: toolResult.audioUrl, source: /** @type {string} */ (tr._toolName) }); // as the tool loop named it
        }
        // A card is a file a tool made (its kind or an address); `file: { name, version }` of a reading tool
        // (office_inspect) only says which file it read and is no card.
        if (isFileCard(toolResult.file)) {
            // The same file built again this turn takes the earlier card's place.
            require('../../../core/agentRuntime/generatedFiles.mts').recordGeneratedFile(generatedFiles, toolResult.file, send, turn.userId);
        }
    }
}

/**
 * @param {unknown} file
 * @returns {file is Record<string, unknown>}
 */
function isFileCard(file) {
    if (!file || typeof file !== 'object') return false;
    const f = /** @type {Record<string, unknown>} */ (file);
    return typeof f.kind === 'string' || typeof f.url === 'string' || typeof f.webUrl === 'string';
}

module.exports = { emitToolResultEvents };
