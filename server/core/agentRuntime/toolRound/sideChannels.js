// @typecheck strict
/**
 * The side channels of one tool result, in the order the result loop emits
 * them: document_update for a Studio document a tool wrote, the email /
 * calendar / LinkedIn drafts (deduplicated), map embeds, workspace updates
 * (un-tokenised for the user only), the knowledge-base sources (turn-local
 * dedup, which also trims what the model will see), audio files and generated
 * files. Moved verbatim out of the result loop of executeToolRound
 * (../toolRoundExecutor.js, now ./results.js).
 *
 * `deps` carries piiDetection and dlpRunner as lazy getters: both sit in the
 * server's large import cycle.
 */
const { _stableStringify } = require('./toolContent');
const log = require('../../../telemetry/log');

// Agent tools whose result carries the `documentId` of a Studio document they wrote.
const STUDIO_WRITE_TOOLS = new Set(['create_presentation']);

/**
 * The fields of a tool result the side channels read (a plain-string result has none of them).
 * @typedef {{
 *   documentId?: string, error?: unknown, name?: string, documentUrl?: string, url?: string,
 *   file?: { name?: string } & Record<string, unknown>, _action?: string, draft?: Record<string, unknown>,
 *   _mapEmbed?: Record<string, unknown>, content?: string,
 *   _sources?: Array<{ datatableId?: string, rowId?: string, title?: string, section?: string, content?: string } & Record<string, unknown>>,
 *   results?: Array<{ chunk_id?: string } & Record<string, unknown>>, audioUrl?: string,
 * }} SideChannelResult
 */


/**
 * ask_user: the card for the person, once a turn; the loop then stops for their answer (core/conversation/askForm.mts).
 * @param {import('../toolRoundExecutor').ToolRoundContext} rc
 * @param {import('../toolRoundExecutor').ToolRoundContext['onEvent']} onEvent
 * @param {unknown} finalToolResult
 */
function emitAskForm(rc, onEvent, finalToolResult) {
    const askForm = require('../../conversation/askForm.mts').askFormOf(finalToolResult);
    if (!askForm || rc.messageMetadata?._askForm) return;
    if (rc.messageMetadata) rc.messageMetadata._askForm = askForm;
    onEvent('ask_form', { form: askForm });
}

/**
 * show_ui, or an MCP result with A2UI: the interface for the person. The turn goes on (core/conversation/a2uiTool.mts).
 * @param {import('../toolRoundExecutor').ToolRoundContext} rc
 * @param {import('../toolRoundExecutor').ToolRoundContext['onEvent']} onEvent
 * @param {unknown} finalToolResult
 */
function emitA2ui(rc, onEvent, finalToolResult) {
    const shown = require('../../conversation/a2uiTool.mts').a2uiOf(finalToolResult);
    if (!shown) return;
    const meta = rc.messageMetadata;
    if (meta) meta._a2uiShown = [...(/** @type {unknown[] | undefined} */ (meta._a2uiShown) ?? []), ...shown.messages];
    onEvent('a2ui', { messages: shown.messages });
}

/**
 * The cards for the person at the screen: ask_user's question and an A2UI interface.
 * @param {import('../toolRoundExecutor').ToolRoundContext} rc
 * @param {import('../toolRoundExecutor').ToolRoundContext['onEvent']} onEvent
 * @param {unknown} finalToolResult
 */
function emitForThePerson(rc, onEvent, finalToolResult) {
    emitAskForm(rc, onEvent, finalToolResult);
    emitA2ui(rc, onEvent, finalToolResult);
}

/**
 * Emit and record every side channel `finalToolResult` carries. Mutates a kb_sources result.
 * @param {import('../toolRoundExecutor').ToolRoundContext} rc
 * @param {import('../toolRoundExecutor').ToolRoundDeps} deps
 * @param {{ toolName: string, finalToolResult: SideChannelResult }} opts
 */
function emitSideChannels(rc, deps, { toolName, finalToolResult }) {
    const {
        onEvent, conversation, _emailDrafts, _calendarDrafts, _linkedInDrafts, _mapEmbeds,
        _audioFiles, _generatedFiles, _kbSources, _seenChunkIds,
    } = rc;
    emitForThePerson(rc, onEvent, finalToolResult);
    // A tool that WROTE a Studio document (a presentation kept in the
    // library): same event as direct chat, so open Documents lists and
    // editors refresh. Only on a real document id, never on a plain
    // tool result that merely mentions one.
    if (STUDIO_WRITE_TOOLS.has(toolName) && finalToolResult?.documentId && !finalToolResult.error) {
        onEvent('document_update', {
            documentId: finalToolResult.documentId,
            name: finalToolResult.file?.name || finalToolResult.name,
            url: finalToolResult.documentUrl || finalToolResult.url,
        });
    }

    // Emit email_draft SSE event for user approval (with dedup).
    // Use a key derived via _stableStringify so the dedup is order-stable —
    // JSON.stringify on object literals respects insertion order, and the
    // model can produce slightly different draft object shapes that still
    // mean the same draft.
    if (finalToolResult?._action === 'email_draft') {
        const draftKey = _stableStringify({ to: finalToolResult.draft?.to, subject: finalToolResult.draft?.subject, body: finalToolResult.draft?.body });
        const alreadySent = _emailDrafts.some(d => _stableStringify({ to: d.to, subject: d.subject, body: d.body }) === draftKey);
        if (!alreadySent) {
            onEvent('email_draft', /** @type {Record<string, unknown>} */ (finalToolResult.draft)); // a draft action carries its draft
            _emailDrafts.push({ ...finalToolResult.draft, status: 'pending' });
        }
    }
    // Emit calendar_draft SSE event for user approval (with dedup).
    // Key on the real draft fields, not the never-present
    // summary/start/end which made dedup a no-op (BFSF-123).
    if (finalToolResult?._action === 'calendar_draft') {
        const calKey = (/** @type {Record<string, unknown>} */ d) => _stableStringify({ action: d?.action, title: d?.title, startTime: d?.startTime, endTime: d?.endTime, eventId: d?.eventId });
        const draftKey = calKey(/** @type {Record<string, unknown>} */ (finalToolResult.draft));
        const alreadySent = _calendarDrafts.some(d => calKey(d) === draftKey);
        if (!alreadySent) {
            onEvent('calendar_draft', /** @type {Record<string, unknown>} */ (finalToolResult.draft));
            _calendarDrafts.push({ ...finalToolResult.draft, status: 'pending' });
        }
    }
    // Emit linkedin_draft SSE event for user approval
    if (finalToolResult?._action === 'linkedin_draft') {
        onEvent('linkedin_draft', /** @type {Record<string, unknown>} */ (finalToolResult.draft));
        _linkedInDrafts.push({ ...finalToolResult.draft, status: 'pending' });
    }


    // Emit map_embed SSE event so map renders persist on messages
    if (finalToolResult?._action === 'map_embed' && finalToolResult._mapEmbed) {
        onEvent('map_embed', finalToolResult._mapEmbed);
        _mapEmbeds.push(finalToolResult._mapEmbed);
    }

    // Emit workspace_update SSE event so frontend updates panel.
    // Render-time un-tokenisation: stored content keeps the raw
    // `[person_N]` tokens (so notebook_read in a later turn still
    // works for the AI), but the user-facing SSE replaces them
    // with the real values from the conversation token map.
    if (finalToolResult?._action === 'workspace_update' && finalToolResult.content && finalToolResult.content.trim()) {
        const { restoreTokens } = deps.piiDetection();
        const _convMapForWs = deps.dlpRunner().getConversationTokenMap(conversation?.id);
        const rendered = restoreTokens(finalToolResult.content, _convMapForWs);
        onEvent('workspace_update', { content: rendered });
    }

    // Emit kb_sources SSE event so frontend shows knowledge base sources.
    // Turn-local dedup: if a chunk_id has already been seen in a prior
    // kb_search this turn, drop it from every surface (UI, persistence,
    // AND the tool response the LLM will see).
    if (finalToolResult?._action === 'kb_sources' && (finalToolResult._sources?.length ?? 0) > 0) {
        const sources = /** @type {NonNullable<SideChannelResult['_sources']>} */ (finalToolResult._sources); // non-empty, checked above
        /** @type {number[]} */
        const keepIdx = [];
        const resultsArr = Array.isArray(finalToolResult.results) ? finalToolResult.results : [];
        sources.forEach((src, i) => {
            // A LIVE table row has no chunk id — it was never
            // ingested — but it has a stable identity of its
            // own, and falling through to the title/content
            // hash would let one edited cell re-cite the same
            // row twice in a turn.
            const rowKey = (src.datatableId && src.rowId)
                ? `datatable:${src.datatableId}:${src.rowId}`
                : null;
            const id = resultsArr[i]?.chunk_id
                || rowKey
                || (src.title || '') + '::' + (src.section || '') + '::' + (src.content || '').slice(0, 80);
            if (!_seenChunkIds.has(id)) {
                _seenChunkIds.add(id);
                keepIdx.push(i);
            }
        });
        const filteredSources = keepIdx.map(i => sources[i]);
        // A live table row loses only its duplicate CHIP: the model asked for the row and `returned` counts it.
        const filteredResults = resultsArr.filter((r, i) => r && (keepIdx.includes(i) || !!sources[i]?.datatableId));
        const dropped = sources.length - filteredSources.length;
        if (dropped > 0) {
            log.info(`[KBSearch] Turn-local dedup: dropped ${dropped} already-seen chunk(s) from kb_search result`);
        }
        // Mutate so downstream LLM serialization (buildLLMToolContent) sees the trimmed set.
        finalToolResult._sources = filteredSources;
        finalToolResult.results = filteredResults;
        if (filteredSources.length > 0) {
            onEvent('kb_sources', { sources: filteredSources });
            _kbSources.push(...filteredSources);
        }
    }

    // Track audio files for persistence (sent via SSE by the tool)
    if (finalToolResult?.audioUrl) {
        _audioFiles.push({ url: finalToolResult.audioUrl, source: toolName });
    }
    // A file a tool built (a deck): a card under the reply, whatever
    // the model writes about it — and persisted with the message.
    if (finalToolResult?.file && typeof finalToolResult.file === 'object') {
        require('../generatedFiles.mts').recordGeneratedFile(_generatedFiles, finalToolResult.file, onEvent, rc.userId);
    }
}

module.exports = { emitSideChannels, STUDIO_WRITE_TOOLS };
