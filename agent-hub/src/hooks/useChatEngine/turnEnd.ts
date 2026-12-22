import { readStoredMemoryFlags } from '../../utils/memoryMode';
/**
 * Phase 3 of a chat turn: how it ends. A completed turn, a refused one, a
 * stream that ended without `done` or threw, and the recovery poll that swaps
 * the persisted reply in after a drop.
 */
import type { Dispatch, SetStateAction } from 'react';
import { hasRenderableContent } from '../../utils/messageShape';
import { logger } from '../../utils/logger';
import type { TranslateFn } from '../useTranslation';
import { summarizeWorkItem } from './workSummary';
import { withResearchEnded } from './research/researchEnd';
import { TurnDisconnected } from './turnReconnect';
import type { ChatTurn } from './turnStream';
import type { ChatMessage } from './types';

/** The hook state a turn's end writes to, and what it reads at that moment. */
export interface TurnEndDeps {
    setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
    setIsLoading: (loading: boolean) => void;
    /** Current translator (tRef.current at call time). */
    t: () => TranslateFn;
    /** Current conversation (messagesRef.current at call time). */
    messages: () => ChatMessage[];
    reloadConversation?: (conversationId: string) => Promise<ChatMessage[] | null | undefined>;
    recoveryCancelled?: () => boolean;
    onRecovered?: (conversationId: string) => void;
}

/** The server (or a proxy in front of it) refused the turn before any stream began. */
export class HttpTurnError extends Error {
    readonly status: number;
    /** The server's own `{error}` text, when the body was Bee Flow's JSON. */
    readonly serverMessage: string | null;
    /** The server's machine-readable `{code}` (an HttpError), when it sent one. */
    readonly code: string | null;
    constructor(status: number, serverMessage: string | null, code: string | null = null) {
        super(`Failed to send message (${status})`);
        this.name = 'HttpTurnError';
        this.status = status;
        this.serverMessage = serverMessage;
        this.code = code;
    }
}

function nonEmpty(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/** Read status, `{error}` text and `{code}` of a non-OK turn response; a non-JSON body (a proxy page) is ignored. */
export async function httpTurnErrorFrom(response: Pick<Response, 'status' | 'json'>): Promise<HttpTurnError> {
    // A proxy answers with an HTML page, not JSON: that body carries no message.
    const body = await response.json().catch(() => null) as { error?: unknown; code?: unknown } | null;
    return new HttpTurnError(response.status, nonEmpty(body?.error), nonEmpty(body?.code));
}

/**
 * The refusals of an incognito turn, by the code the server answers with. The
 * code may arrive as `{code}` or as the `{error}` text itself.
 */
const INCOGNITO_ERRORS: Record<string, [key: string, fallback: string]> = {
    incognito_no_attachments: ['incognito.error.no_attachments', 'An incognito chat cannot take attachments. Remove the file, or start a normal chat.'],
    incognito_unsupported_mode: ['incognito.error.unsupported_mode', 'This mode is not available in an incognito chat. Pick another model, or start a normal chat.'],
    incognito_conversation_id: ['incognito.error.conversation_id', 'This incognito chat cannot continue. Start a new chat.'],
};

function incognitoErrorText(err: HttpTurnError, t: TranslateFn): string | null {
    const code = [err.code, err.serverMessage].find(c => c && Object.hasOwn(INCOGNITO_ERRORS, c));
    if (!code) return null;
    const [key, fallback] = INCOGNITO_ERRORS[code];
    return t(key, fallback);
}

/** What the user reads for a refused turn: a clear cause, never the bare generic line. */
function httpErrorText(err: HttpTurnError, t: TranslateFn): string {
    const incognito = incognitoErrorText(err, t);
    if (incognito) return incognito;
    if (err.status === 413) return t('chat.error.request_too_large');
    if (err.status === 502 || err.status === 503 || err.status === 504) return t('chat.error.gateway_timeout');
    return err.serverMessage || t('chat.error.http_status', { status: err.status });
}

/** The turn was refused with an HTTP status: keep it an error and say why. */
function finishHttpError(err: HttpTurnError, turn: ChatTurn, deps: TurnEndDeps): void {
    const content = httpErrorText(err, deps.t());
    patchMessage(deps, turn.assistantMsgId, m => ({ ...m, isStreaming: false, isError: true, content }));
    deps.setIsLoading(false);
}

/** Quick first attempt, then every 4 s up to ~60 s in total. */
export const RECOVERY_DELAYS_MS = [1200, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000];

function patchMessage(deps: TurnEndDeps, id: string, patch: (m: ChatMessage) => ChatMessage): void {
    deps.setMessages(prev => prev.map(m => (m.id === id ? patch(m) : m)));
}

/** Permissions were revoked while the user had the agent open: say so plainly. */
export function finishPermissionDenied(turn: ChatTurn, deps: TurnEndDeps): void {
    patchMessage(deps, turn.assistantMsgId, m => ({
        ...m,
        isStreaming: false,
        isError: true,
        isPermissionDenied: true,
        content: "⚠️ **Access denied** — you no longer have permission to use this agent. Please refresh the page.",
    }));
    deps.setIsLoading(false);
}

/** The turn ended with `done`: close the message, with the memory chip's watch if any. */
function finishCompleted(turn: ChatTurn, deps: TurnEndDeps, memoryWatch: ChatMessage['memoryWatch']): void {
    deps.setIsLoading(false);
    patchMessage(deps, turn.assistantMsgId, m => ({ ...m, isStreaming: false, ...(memoryWatch ? { memoryWatch } : {}) }));
}

export interface MemoryWatchInput {
    /** Only the main chat passes this; it answers why memory is locked, if it is. */
    getMemoryLock?: (() => unknown) | null;
    isTestChat: boolean;
    /** An incognito turn reads and writes no memory. */
    isIncognito?: boolean;
    customEndpoint?: string;
    memoryWriteEnabled: () => boolean;
}

/**
 * Watch for memories this turn saved, unless it could not have saved any:
 * writing was off, memory is locked, or it is a test chat or incognito.
 */
export function turnMemoryWatch(turn: ChatTurn, input: MemoryWatchInput): ChatMessage['memoryWatch'] {
    const canWatch = !!input.getMemoryLock && !input.isTestChat && !input.isIncognito
        && !input.customEndpoint
        && !!turn.conversationId
        && input.memoryWriteEnabled()
        && input.getMemoryLock() === null;
    return canWatch ? { conversationId: turn.conversationId as string, since: turn.startedAt } : null;
}

/** The turn already finished on the server: close quietly, no notice on a complete answer. */
function finishAfterDone(turn: ChatTurn, deps: TurnEndDeps): void {
    patchMessage(deps, turn.assistantMsgId, m => ({ ...m, isStreaming: false }));
    deps.setIsLoading(false);
}

/** The user pressed Stop: a streaming message ends as stopped, an Investigate view on it too. */
export function stoppedMessage(m: ChatMessage, now: number): ChatMessage {
    return m.isStreaming ? { ...withResearchEnded(m, 'stopped', now), isStreaming: false, stopped: true } : m;
}

/** The message after a stream that ended without completing the turn. */
function abnormalEnd(message: ChatMessage, turn: ChatTurn, interrupted: boolean, t: TranslateFn, disconnected: boolean): ChatMessage {
    // The stream is gone: an Investigate view on it cannot finish any more.
    const m = withResearchEnded(message, 'stopped', Date.now());
    // An explicit terminal event already told the user what happened (a
    // server `error`, or a privacy-shield block). Those carry a specific,
    // actionable reason; replacing it with a generic "interrupted"/"Error
    // generating response." would be strictly less true. Just close it out.
    if (m.isError) return { ...m, isStreaming: false };
    if (!interrupted) return { ...m, isStreaming: false, isError: true, content: t('chat.error.generic') };
    const prior = (m.content && m.content.trim()) ? m.content.trimEnd() + '\n\n' : '';
    // When we know WHAT was produced, lead with an explicit success
    // confirmation so users don't retry and duplicate.
    const wi = turn.workRef.current;
    const summary = summarizeWorkItem(t, wi);
    const notice = disconnected ? t('chat.connection_lost') : summary
        ? t('chat.interrupted_with_work', { workSummary: summary })
        : t('chat.interrupted_generic');
    return { ...m, isStreaming: false, isInterrupted: true, workItem: wi || null, content: prior + notice };
}

/**
 * Auto-recover: the server persists the finished reply even when the SSE
 * connection drops mid/post-stream (the saved message appears on a manual
 * refresh). Poll the persisted conversation and swap the real reply in so the
 * user doesn't have to refresh. Bounded (~60 s); bails if the user moved on;
 * the interrupted notice stays if recovery never yields a saved reply.
 */
export async function recoverPersistedReply(
    turn: Pick<ChatTurn, 'assistantMsgId' | 'persistedReply'>,
    deps: Pick<TurnEndDeps, 'setMessages' | 'messages' | 'reloadConversation' | 'recoveryCancelled' | 'onRecovered'>,
): Promise<void> {
    const { persistedReply } = turn;
    const { reloadConversation, recoveryCancelled } = deps;
    if (!persistedReply || !reloadConversation) return;
    const ownsMessages = (messages: ChatMessage[]) => {
        const last = messages.at(-1);
        return !recoveryCancelled?.() && last?.id === turn.assistantMsgId && last.isInterrupted;
    };
    for (const delay of RECOVERY_DELAYS_MS) {
        await new Promise(resolve => setTimeout(resolve, delay));
        if (!ownsMessages(deps.messages())) return;
        let reloaded;
        try { reloaded = await reloadConversation(persistedReply.conversationId); } catch { continue; }
        if (!ownsMessages(deps.messages())) return;
        if (!reloaded?.some(message => message.id === persistedReply.replyId
            && message.role === 'assistant' && hasRenderableContent(message))) continue;
        deps.setMessages(current => ownsMessages(current) ? reloaded : current);
        deps.onRecovered?.(persistedReply.conversationId);
        return;
    }
}

/**
 * The stream ended without completing the turn: it threw, or it reached EOF
 * with no terminal `done`. Both mean the same thing to the user, so they get
 * the same treatment, and a truncated stream can never be finalised as if it
 * had succeeded.
 *
 * If the stream already produced content/tool/build activity, it most likely
 * dropped after the work was underway (e.g. a long webpage/notebook build that
 * tripped a proxy idle-timeout) and the result may well have been saved:
 * surface a non-fatal "interrupted" notice instead of a hard failure
 * (BFSF-221), and start the recovery poll.
 */
export function finishAbnormally(turn: ChatTurn, deps: TurnEndDeps, disconnected = false): void {
    const interrupted = disconnected || !!turn.persistedReply || turn.producedWork || !!turn.contentRef.current?.trim();
    patchMessage(deps, turn.assistantMsgId, m => abnormalEnd(m, turn, interrupted, deps.t(), disconnected));
    deps.setIsLoading(false);

    if (interrupted) void recoverPersistedReply(turn, deps);
}

/**
 * The body ended. Flush the last buffered tokens, then decide: a stream that
 * ends without the server's terminal `done` was CUT, not completed, and
 * reader.read() cannot tell us that. The connector frames SSE with
 * `Connection: close` and no Content-Length (nextcloud-connector/src/proxy.js),
 * so a stream truncated at byte 0 arrives as a successful 200 with an empty
 * body; finalising that silently left a blank assistant bubble with no error
 * anywhere. `done` is the only end-of-turn marker we control, so its absence
 * gets the same interrupted/error handling (and recovery poll) a thrown
 * stream gets.
 */
export function finishStreamEnd(turn: ChatTurn, deps: TurnEndDeps, memory: MemoryWatchInput): void {
    if (turn.closed) return; // closed at `done` already: a newer turn may own the busy state by now
    turn.flusher.flushNow();
    if (!turn.sawDone) {
        console.warn('[useChatEngine] stream ended without a terminal `done` event — treating as interrupted');
        finishAbnormally(turn, deps);
    } else {
        turn.closed = true;
        finishCompleted(turn, deps, turnMemoryWatch(turn, memory));
    }
}

/** The stream threw. An abort is the user's own stop and ends silently. */
export function finishWithError(e: unknown, turn: ChatTurn, deps: TurnEndDeps): void {
    const err = e instanceof Error ? e : new Error(String(e));
    // Commit buffered tokens before the interrupt/error branch reads
    // m.content, so the prior content prepended to the notice is complete.
    turn.flusher.flushNow();
    if (err.name === 'AbortError' || turn.closed) return;
    if (err instanceof HttpTurnError) {
        finishHttpError(err, turn, deps);
    } else if (turn.sawDone) {
        logger.debug('[useChatEngine] stream teardown after done', err);
        finishAfterDone(turn, deps);
    } else {
        console.error("Chat error", err);
        finishAbnormally(turn, deps, err instanceof TurnDisconnected);
    }
}

/** What the memory chip's watch needs to know about a turn (see turnMemoryWatch). */
export function memoryInputFor(getMemoryLock: MemoryWatchInput['getMemoryLock'], isTestChat: boolean, isIncognito: boolean, customEndpoint?: string, pageShared = false): MemoryWatchInput {
    return { getMemoryLock, isTestChat, isIncognito, customEndpoint, memoryWriteEnabled: () => !pageShared && readStoredMemoryFlags().memoryWriteEnabled };
}
