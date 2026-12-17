/**
 * Phase 1 of a chat turn: what goes on the wire. Builds the URL and the JSON
 * body for the direct and the agent endpoint; the hook only posts it.
 */
import { activeOffice, officeConversation, takeDocumentOpening } from '../../utils/oneSpaceOffice';
import { takeOneSpacePage, type PageOpening, type PageTurn } from '../../utils/oneSpacePage';
import { API_BASE } from '../../utils/helpers';
import scopedStorage from '../../utils/scopedStorage';
import { readStoredMemoryFlags } from '../../utils/memoryMode';
import { toHistoryAttachment, type ChatAttachment, type HistoryAttachment } from './historyAttachment';
import { DIRECT_TURN_PATH, chatSignalsSurfaceFor, resolveTurnEndpoint, type ChatSignalsTurnSurface } from './turnEndpoint';
import type { ChatMessage } from './types';

/** One message of the history a turn may carry. */
export interface HistoryEntry {
    role: string | undefined;
    content: string | undefined;
    attachments?: HistoryAttachment[];
    /** An answer's A2UI messages: the server folds them, so a later turn can update an earlier surface. */
    a2ui?: unknown[];
    /** The A2UI action a person's message carries. */
    a2uiAction?: Record<string, unknown>;
}

function hasA2ui(m: ChatMessage): boolean {
    return m.role === 'assistant' && Array.isArray(m.a2ui) && m.a2ui.length > 0;
}

/** The A2UI fields a history entry keeps (components/chat/a2ui). */
function a2uiHistoryFields(m: ChatMessage): Pick<HistoryEntry, 'a2ui' | 'a2uiAction'> {
    if (hasA2ui(m)) return { a2ui: m.a2ui };
    if (m.role === 'user' && m.a2uiAction && typeof m.a2uiAction === 'object') return { a2uiAction: m.a2uiAction };
    return {};
}

/** Whether the answer to the user message at `index` is an error bubble. */
function answeredWithError(messages: ChatMessage[], index: number): boolean {
    for (let i = index + 1; i < messages.length; i++) {
        const m = messages[i];
        if (m.role === 'user') return false;
        if (m.role === 'assistant') return !!m.isError;
    }
    return false;
}

/**
 * The user and assistant messages with text, stripped to what history may
 * carry. An error bubble is not something the AI said, so it stays out; and
 * the files of the turn that failed never reached the server, so that turn
 * goes without them (the server would otherwise announce files it cannot read).
 * An answer that only showed an A2UI surface stays in, with its `a2ui` list.
 */
export function toHistory(messages: ChatMessage[]): HistoryEntry[] {
    return messages
        .map((m, index) => ({ m, failed: m.role === 'user' && answeredWithError(messages, index) }))
        .filter(({ m }) => (m.role === 'user' || m.role === 'assistant') && !m.isError && (m.content?.trim() || hasA2ui(m)))
        .map(({ m, failed }) => ({
            role: m.role,
            content: m.content,
            ...(!failed && m.attachments && m.attachments.length > 0 ? { attachments: (m.attachments as ChatAttachment[]).map(toHistoryAttachment) } : {}),
            ...a2uiHistoryFields(m),
        }));
}

function readWebSearchEnabled(): boolean {
    const v = scopedStorage.getItem('webSearchEnabled');
    return v === null ? true : v === 'true';
}

/**
 * The composer's Browse websites switch (InputArea/browseRow.ts); on unless it was switched off. A deeper way onto the
 * internet, so never on while Search the internet is off.
 */
const readBrowseWebEnabled = (): boolean => readWebSearchEnabled() && scopedStorage.getItem('browseWebEnabled') !== 'false';

/** The test-chat mode as the request needs it. */
interface TurnTestChat {
    asGroup?: string;
    sessionId: string | null;
    /** The outbox: decisions to send ONCE with this turn, keyed by argsKey. */
    toolDecisions: Record<string, string>;
}

/**
 * Incognito chat: nothing of the conversation is stored on the server. The
 * session id is the one key the agent route keeps its ephemeral turn under
 * (`testSessionId`, as the embed chat does); it is minted once per incognito
 * session and never stored.
 */
export interface TurnIncognito {
    sessionId: string;
}

export interface TurnRequestInput {
    text: string;
    attachments: ChatAttachment[];
    isHidden: boolean;
    historyOverride: ChatMessage[] | null;
    overrideTier: string | null;
    /** The in-memory conversation (messagesRef.current). */
    messages: ChatMessage[];
    isDirectMode: boolean;
    directMode?: {
        modelTier?: string;
        customEndpoint?: string;
        systemPrompt?: string;
        getExtraPayload?: (resent?: ChatMessage | null) => Record<string, unknown>;
    } | null;
    agentId?: string;
    conversationId?: string | null;
    chatProjectId: string | null;
    getNotebookPayload?: () => Record<string, unknown> | null;
    activeSkillIds?: string[];
    /** Set only while the test chat is on. */
    testChat: TurnTestChat | null;
    getChatSignalsPayload?: (surface: ChatSignalsTurnSurface) => Record<string, unknown> | null;
    /** Set only while an incognito chat is on (wins over a test chat). */
    incognito?: TurnIncognito | null;
    /** The composer's Image switch was on for this message (imageRequest.ts). */
    createImage?: boolean;
    /** The user message an edit or a retry sends again: what it was first sent with (a file selection) goes again. */
    resent?: ChatMessage | null;
    /** This chat draws `ask_user` cards (options.askForms). */
    askFormUi?: boolean;
    /** The answers of an `ask_user` card this message carries (components/chat/askForm). */
    formAnswers?: Record<string, unknown> | null;
    /** This chat draws A2UI surfaces (options.a2ui). */
    a2uiUi?: boolean;
    /** The A2UI action this message carries: a button of a surface was pressed (components/chat/a2ui). */
    a2uiAction?: Record<string, unknown> | null;
}

/** The fields of a turn body for the cards under an answer: ask_user (server core/conversation/askForm.mts) and A2UI. */
function askFormFields(input: TurnRequestInput): Record<string, unknown> {
    return {
        ...(input.askFormUi ? { askFormUi: true } : {}),
        ...(input.formAnswers ? { formAnswers: input.formAnswers } : {}),
        ...(input.a2uiUi ? { a2uiUi: true } : {}),
        ...(input.a2uiAction ? { a2uiAction: input.a2uiAction } : {}),
    };
}

export interface TurnRequest {
    url: string;
    payload: Record<string, unknown>;
    oneSpaceOpening?: PageOpening;
    onOneSpaceEvent?: PageTurn['receive'];
    endOneSpaceFlow?: PageTurn['end'];
}

/**
 * Direct chat: post to a custom endpoint or /ai/chat/direct/stream.
 * History rule:
 *   - Edit/retry flow: send `historyOverride` so the server can truncate the
 *     conversation to the edit point.
 *   - Brand-new conversation (no conversationId): send the current in-memory
 *     history so the very first turn has it.
 *   - Persisted conversation, no override: send NO history. The server loads
 *     from `conversation_messages` instead, which is the durable source of
 *     truth and avoids drift (stripped tool messages, page-reload gaps, etc).
 */
function directHistory({ historyOverride, conversationId, messages, incognito }: TurnRequestInput): HistoryEntry[] | undefined {
    if (historyOverride) return toHistory(historyOverride);
    if (!conversationId || incognito) return toHistory(messages);
    return undefined;
}

/**
 * What an incognito turn adds. The memory flags are false whatever the
 * composer's stored mode says (the server enforces the same); an incognito
 * turn carries no conversation id at all, the payload builders leave it out.
 */
function incognitoFields(incognito: TurnIncognito, isDirectMode: boolean): Record<string, unknown> {
    return {
        incognito: true,
        memoryReadEnabled: false,
        memoryWriteEnabled: false,
        ...(isDirectMode ? {} : { testSessionId: incognito.sessionId }),
    };
}

/**
 * The side panels (notebook, webpage, document) are workspaces stored next to
 * a conversation; an incognito chat has none, so it never offers them.
 */
function sidePanelPayload(input: TurnRequestInput): Record<string, unknown> {
    if (input.incognito) return {};
    return input.getNotebookPayload?.() || {};
}

function directPayload(input: TurnRequestInput, reasoningEffort: string | null): Record<string, unknown> {
    const { text, attachments, overrideTier, directMode, conversationId, chatProjectId, activeSkillIds, incognito } = input;
    const history = directHistory(input);
    return {
        message: text,
        ...(incognito ? {} : { conversationId }),
        modelTier: overrideTier || directMode?.modelTier || 'fast',
        attachments,
        ...(history !== undefined ? { history } : {}),
        ...sidePanelPayload(input),
        ...(directMode?.systemPrompt ? { systemPrompt: directMode.systemPrompt } : {}),
        nanoBananaSettings: scopedStorage.getJSON('nanoBananaSettings', {}),
        disabledMedia: scopedStorage.getJSON('disabledMedia', {}),
        webSearchEnabled: readWebSearchEnabled(),
        browseWebEnabled: readBrowseWebEnabled(),
        // The Image switch, told apart from the words, which stay the person's own. Off is said out loud, so the server
        // offers no image tool then: an image is only made when the switch was on.
        createImage: input.createImage === true,
        ...readStoredMemoryFlags(),
        ...(chatProjectId ? { projectId: chatProjectId } : {}),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(typeof directMode?.getExtraPayload === 'function' ? directMode.getExtraPayload(input.resent) : {}),
        ...(Array.isArray(activeSkillIds) && activeSkillIds.length > 0 ? { activeSkillIds } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
        ...(incognito ? incognitoFields(incognito, true) : {}),
        ...askFormFields(input),
    };
}

/**
 * Test chat (A4). `test: true` runs this turn on the DRAFT and keeps it out of
 * the history; `asGroup` is the existing A1c path and rides in the same body.
 *
 * `testSessionId` is the key the server keeps its ephemeral conversation id
 * STABLE with across the turns of one test conversation. Without it the
 * server mints a new id per REQUEST, and `COUNT(DISTINCT conversation_id)`
 * then counts turns instead of conversations.
 *
 * The decisions go along ONCE: the caller empties the outbox right after, as
 * the server consumes them per action and a client that kept repeating them
 * would buy every later turn with one click.
 */
function testChatFields(testChat: TurnTestChat): Record<string, unknown> {
    return {
        test: true,
        testSessionId: testChat.sessionId,
        ...(testChat.asGroup ? { asGroup: testChat.asGroup } : {}),
        ...(Object.keys(testChat.toolDecisions).length > 0 ? {
            toolDecisions: Object.entries(testChat.toolDecisions)
                .map(([argsKey, decision]) => ({ argsKey, decision })),
        } : {}),
    };
}

/** Agent chat: post to /agents/:id/chat/stream. */
function agentPayload(input: TurnRequestInput, reasoningEffort: string | null): Record<string, unknown> {
    const { text, attachments, isHidden, historyOverride, overrideTier, agentId, conversationId, chatProjectId, incognito } = input;
    // An incognito chat is never a test chat as well: `test: true` runs the draft.
    const testChat = incognito ? null : input.testChat;
    const wsPayload = sidePanelPayload(input);
    return {
        message: text,
        agentId,
        ...(incognito ? {} : { conversationId }),
        attachments,
        isHidden,
        stream: true,
        ...readStoredMemoryFlags(),
        webSearchEnabled: readWebSearchEnabled(),
        ...wsPayload,
        ...(chatProjectId ? { projectId: chatProjectId } : {}),
        ...(overrideTier ? { modelTier: overrideTier } : {}),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        // History rule, agent path:
        //   - Edit/retry: send `historyOverride` so the server can truncate the
        //     conversation to the edit point.
        //   - Test chat: send the in-memory history. A test chat is EPHEMERAL:
        //     the server writes no row and builds the conversation as
        //     `{ …, messages: [] }`, so without this every test turn starts from
        //     zero: turn 3 cannot refer to turn 1, a held action is never
        //     proposed again and its approval is never consumed. EmbedChat, the
        //     other ephemeral surface, does the same for exactly this reason.
        //   - Incognito: the same, for the same reason: nothing is stored, so
        //     the history only exists in this tab.
        //   - Otherwise: no history; the server reads the durable row.
        ...(historyOverride || testChat || incognito ? { history: toHistory(historyOverride || input.messages) } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
        ...(testChat ? testChatFields(testChat) : {}),
        ...(incognito ? incognitoFields(incognito, false) : {}),
        ...askFormFields(input),
    };
}

// Only the actual composer can mark this submit. Background messages, forms,
// regenerations and custom endpoints never inherit the currently visible page.
function isComposerTurn(input: TurnRequestInput) {
    return !input.isHidden && !input.incognito && !input.testChat && !input.historyOverride && !input.resent
        && !input.createImage && !input.formAnswers && !input.a2uiAction && !!input.text.trim();
}

function pageForTurn(input: TurnRequestInput, path: string) {
    const submission = takeOneSpacePage(input.attachments);
    if (!submission || path !== DIRECT_TURN_PATH || !input.isDirectMode || input.directMode?.customEndpoint) return;
    if (!isComposerTurn(input)) return;
    if (submission.page.pageId && (!submission.tools || submission.tools.conversationId !== (input.conversationId ?? null))) return;
    return submission;
}

function pageRequest(turnPath: string, payload: TurnRequest['payload'], submission: NonNullable<ReturnType<typeof pageForTurn>>): TurnRequest {
    delete payload.chatSignalsNotice;
    const tools = submission.page.pageId ? submission.tools : undefined;
    Object.assign(payload, {
        oneSpacePageVersion: tools ? 2 : 1, oneSpacePage: submission.page,
        ...(tools ? { oneSpaceSessionId: tools.sessionId } : {}),
        memoryReadEnabled: false, memoryWriteEnabled: false,
        webSearchEnabled: false, browseWebEnabled: false, chatSignalsOptOut: true,
    });
    return { url: `${API_BASE}${turnPath}`, payload, oneSpaceOpening: submission.opening, onOneSpaceEvent: tools?.receive, endOneSpaceFlow: tools?.end };
}

function officeComposer(input: TurnRequestInput, path: string) {
    return path === DIRECT_TURN_PATH && !input.directMode?.customEndpoint && input.isDirectMode
        && isComposerTurn(input) && !input.chatProjectId;
}

function officeRequest(input: TurnRequestInput, path: string, payload: TurnRequest['payload']): TurnRequest | undefined {
    const guard = activeOffice();
    if (guard || officeConversation(input.messages)) {
        const opening = takeDocumentOpening(input.attachments);
        const permitted = guard ? guard.permits(input.conversationId ?? null, input.attachments)
            : !!input.conversationId && !input.attachments.length;
        if (!permitted || !officeComposer(input, path) || payload.modelTier === 'swarm') {
            throw new Error('The Office document requires its own private conversation.');
        }
        // Keep only the document inputs. Account switches, hidden sends, and
        // unsupported modes must never downgrade to a generic tool request.
        const { message, conversationId, modelTier, attachments, timezone, fileSelection } = payload;
        return { url: `${API_BASE}${path}`, oneSpaceOpening: opening, payload: {
            message, conversationId, modelTier, attachments, timezone, fileSelection, oneSpaceDocument: true,
            memoryReadEnabled: false, memoryWriteEnabled: false, chatSignalsOptOut: true,
            webSearchEnabled: false, browseWebEnabled: false,
        } };
    }
}

/** URL and body of one turn, chat-signals marker included. */
export function buildTurnRequest(input: TurnRequestInput): TurnRequest {
    // Thinking-effort override from the composer (persisted in scopedStorage so
    // user A's choice doesn't follow user B after an account switch). Valid
    // values: 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'. When unset,
    // the server falls back to the tier default.
    const reasoningEffort = scopedStorage.getItem('reasoningEffort') || null;

    // One path for the request and for the chat-signals marker below.
    const turnPath = resolveTurnEndpoint({
        isDirectMode: input.isDirectMode,
        // A custom endpoint (the webpage panel) stores its own state; incognito
        // always goes to the plain direct route.
        customEndpoint: input.incognito ? undefined : input.directMode?.customEndpoint,
        agentId: input.agentId,
    });
    const payload = input.isDirectMode ? directPayload(input, reasoningEffort) : agentPayload(input, reasoningEffort);

    if (turnPath === DIRECT_TURN_PATH && !input.incognito) payload.resumeStream = true;
    const document = officeRequest(input, turnPath, payload);
    if (document) return document;

    const submission = pageForTurn(input, turnPath);
    if (submission) return pageRequest(turnPath, payload, submission);

    // Chat signals: only a counted endpoint asks for the marker, and a test
    // chat is never counted, so it carries none.
    const signalsSurface = input.testChat && !input.incognito ? null : chatSignalsSurfaceFor(turnPath);
    const signalsExtra = signalsSurface ? input.getChatSignalsPayload?.(signalsSurface) ?? null : null;
    if (signalsExtra) Object.assign(payload, signalsExtra);

    return { url: `${API_BASE}${turnPath}`, payload };
}
