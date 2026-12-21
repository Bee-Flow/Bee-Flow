// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SetStateAction } from 'react';
import {
    HttpTurnError, httpTurnErrorFrom, finishAbnormally, finishStreamEnd, finishWithError, recoverPersistedReply, turnMemoryWatch,
    RECOVERY_DELAYS_MS, stoppedMessage, type TurnEndDeps,
} from './turnEnd';
import { applyResearchEvent, readResearchSnapshot } from './research/researchModel';
import type { ChatTurn } from './turnStream';
import type { ChatMessage } from './types';

const newTurn = (extra: Partial<ChatTurn> = {}): ChatTurn => ({
    userMsgId: 'u1',
    assistantMsgId: 'a1',
    activeIdRef: { current: 'a1' },
    contentRef: { current: '' },
    flusher: { schedule: vi.fn(), flushNow: vi.fn(), cancel: vi.fn() },
    workRef: { current: null },
    producedWork: false,
    sawDone: false,
    conversationId: undefined,
    startedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
});

/** Deps over a plain array, applying updaters synchronously. */
function harness(initial: ChatMessage[], reload?: () => Promise<ChatMessage[] | null | undefined>) {
    const state = { messages: initial, loading: true };
    const deps: TurnEndDeps = {
        setMessages: (u: SetStateAction<ChatMessage[]>) => { state.messages = typeof u === 'function' ? u(state.messages) : u; },
        setIsLoading: (l: boolean) => { state.loading = l; },
        t: () => ((key: string) => key) as never,
        messages: () => state.messages,
        reloadConversation: reload,
    };
    return { state, deps };
}

const streaming = (content = ''): ChatMessage => ({ id: 'a1', role: 'assistant', content, isStreaming: true });

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('finishAbnormally', () => {
    it('is a hard error when nothing was produced', () => {
        const { state, deps } = harness([streaming()]);
        finishAbnormally(newTurn(), deps);
        expect(state.messages[0]).toMatchObject({ isStreaming: false, isError: true, content: 'chat.error.generic' });
        expect(state.loading).toBe(false);
    });

    it('appends an interrupted notice after produced content', () => {
        const { state, deps } = harness([streaming('Half an answer  ')]);
        finishAbnormally(newTurn({ contentRef: { current: 'Half an answer' } }), deps);
        expect(state.messages[0]).toMatchObject({ isInterrupted: true, workItem: null, content: 'Half an answer\n\nchat.interrupted_generic' });
    });

    it('keeps an explicit server error as it is', () => {
        const { state, deps } = harness([{ ...streaming('Blocked by the privacy shield'), isError: true }]);
        finishAbnormally(newTurn({ producedWork: true }), deps);
        expect(state.messages[0]).toMatchObject({ isStreaming: false, isError: true, content: 'Blocked by the privacy shield' });
    });
});

describe('recoverPersistedReply', () => {
    const pending = newTurn({ persistedReply: { conversationId: 'chat-b', replyId: 'saved-answer' } });
    const earlier: ChatMessage = { id: 'earlier', role: 'assistant', content: 'Previous answer' };

    it('waits for the matching saved reply, including a reply containing only an image', async () => {
        vi.useFakeTimers();
        const saved: ChatMessage[] = [
            { id: 'saved-answer', role: 'assistant', content: '', images: [{ url: '/image.png' }] },
            { id: 'someone-else', role: 'assistant', content: 'Another participant’s answer' },
        ];
        const reload = vi.fn().mockResolvedValueOnce([earlier]).mockResolvedValueOnce(saved);
        const interrupted = { ...streaming('partial'), isInterrupted: true };
        const { state, deps } = harness([interrupted], reload);
        const done = recoverPersistedReply(pending, deps);
        await vi.advanceTimersByTimeAsync(RECOVERY_DELAYS_MS[0]);
        expect(state.messages).toEqual([interrupted]);
        expect(reload).toHaveBeenCalledWith('chat-b');
        await vi.advanceTimersByTimeAsync(RECOVERY_DELAYS_MS[1]);
        await done;
        expect(state.messages).toBe(saved);
    });

    it('stops when the user moved on', async () => {
        vi.useFakeTimers();
        const reload = vi.fn();
        const { deps } = harness([{ id: 'other', role: 'user', content: 'next' }], reload);
        const done = recoverPersistedReply(pending, deps);
        await vi.advanceTimersByTimeAsync(RECOVERY_DELAYS_MS[0]);
        await done;
        expect(reload).not.toHaveBeenCalled();
    });

    it('discards an in-flight recovery after an explicit stop', async () => {
        vi.useFakeTimers();
        let receive!: (messages: ChatMessage[]) => void;
        const reload = vi.fn(() => new Promise<ChatMessage[]>(resolve => { receive = resolve; }));
        const interrupted = { ...streaming('partial'), isInterrupted: true };
        const { state, deps } = harness([interrupted], reload);
        const stopped = vi.fn(() => false);
        const done = recoverPersistedReply(pending, { ...deps, recoveryCancelled: stopped });
        await vi.advanceTimersByTimeAsync(RECOVERY_DELAYS_MS[0]);
        stopped.mockReturnValue(true);
        receive([{ id: 'saved-answer', role: 'assistant', content: 'Complete' }]);
        await done;
        expect(state.messages).toEqual([interrupted]);
    });
});

describe('finishStreamEnd and finishWithError', () => {
    const memory = { getMemoryLock: () => null, isTestChat: false, memoryWriteEnabled: () => true };

    it('closes a completed turn with a memory watch', () => {
        const { state, deps } = harness([streaming('ok')]);
        const turn = newTurn({ sawDone: true, conversationId: 'c1' });
        finishStreamEnd(turn, deps, memory);
        expect(turn.flusher.flushNow).toHaveBeenCalled();
        expect(state.messages[0]).toMatchObject({ isStreaming: false, memoryWatch: { conversationId: 'c1', since: turn.startedAt } });
    });

    it('treats a stream without done as interrupted', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { state, deps } = harness([streaming()]);
        finishStreamEnd(newTurn(), deps, memory);
        expect(state.messages[0]).toMatchObject({ isError: true });
    });

    it('ignores an abort, and closes quietly after done', () => {
        const { state, deps } = harness([streaming('answer')]);
        finishWithError(Object.assign(new Error('aborted'), { name: 'AbortError' }), newTurn(), deps);
        expect(state.messages[0].isStreaming).toBe(true);
        finishWithError(new Error('socket reset'), newTurn({ sawDone: true }), deps);
        expect(state.messages[0]).toMatchObject({ isStreaming: false, content: 'answer' });
        expect(state.messages[0].isError).toBeUndefined();
    });
});

describe('turnMemoryWatch', () => {
    const turn = newTurn({ conversationId: 'c1' });
    it('watches only when memory could have been written', () => {
        const ok = { getMemoryLock: () => null, isTestChat: false, memoryWriteEnabled: () => true };
        expect(turnMemoryWatch(turn, ok)).toEqual({ conversationId: 'c1', since: turn.startedAt });
        expect(turnMemoryWatch(turn, { ...ok, getMemoryLock: null })).toBeNull();
        expect(turnMemoryWatch(turn, { ...ok, getMemoryLock: () => 'user_paused' })).toBeNull();
        expect(turnMemoryWatch(turn, { ...ok, isTestChat: true })).toBeNull();
        expect(turnMemoryWatch(turn, { ...ok, customEndpoint: '/x' })).toBeNull();
        expect(turnMemoryWatch(turn, { ...ok, memoryWriteEnabled: () => false })).toBeNull();
        expect(turnMemoryWatch(newTurn(), ok)).toBeNull();
    });
});

describe('a turn refused with an HTTP status', () => {
    const run = (err: HttpTurnError) => {
        const { state, deps } = harness([streaming()]);
        finishWithError(err, newTurn(), deps);
        return state;
    };

    it('413 says the request is too large and stays an error', () => {
        const state = run(new HttpTurnError(413, 'Request body too large'));
        expect(state.messages[0]).toMatchObject({ isStreaming: false, isError: true, content: 'chat.error.request_too_large' });
        expect(state.loading).toBe(false);
    });

    it('502, 503 and 504 say the server did not answer in time', () => {
        for (const status of [502, 503, 504]) {
            expect(run(new HttpTurnError(status, null)).messages[0]).toMatchObject({ isError: true, content: 'chat.error.gateway_timeout' });
        }
    });

    it('another status shows the JSON error text of the server', () => {
        expect(run(new HttpTurnError(400, 'Attachment type not allowed')).messages[0]).toMatchObject({ isError: true, content: 'Attachment type not allowed' });
    });

    it('without a body it names the status', () => {
        expect(run(new HttpTurnError(500, null)).messages[0]).toMatchObject({ isError: true, content: 'chat.error.http_status' });
    });

    it('httpTurnErrorFrom reads {error} from a JSON body and survives a non-JSON one', async () => {
        const withBody = await httpTurnErrorFrom({ status: 400, json: async () => ({ error: ' Nope ', code: 'x' }) });
        expect(withBody).toMatchObject({ status: 400, serverMessage: 'Nope' });
        const html = await httpTurnErrorFrom({ status: 413, json: async () => { throw new SyntaxError('not json'); } });
        expect(html).toMatchObject({ status: 413, serverMessage: null });
    });
});

describe('a turn closed at `done`', () => {
    const memory = { isTestChat: true, memoryWriteEnabled: () => false };

    it('is closed once: the stream ending later does not touch the busy state of a newer turn', () => {
        const { state, deps } = harness([streaming('Answer')]);
        const turn = newTurn({ sawDone: true });
        finishStreamEnd(turn, deps, memory); // at `done`
        expect(state.loading).toBe(false);
        expect(state.messages[0].isStreaming).toBe(false);
        state.loading = true; // the next turn started while the title was still pending
        finishStreamEnd(turn, deps, memory); // the server closes the stream
        finishWithError(new Error('socket closed'), turn, deps);
        expect(state.loading).toBe(true);
    });
});

describe('an Investigate turn that does not finish', () => {
    const live = [
        ['swarm_started', { version: 2, runId: 'r1', startedAt: 1 }],
        ['swarm_phase_started', { phaseId: 'research', startedAt: 2 }],
        ['swarm_worker_started', { workerId: 's1', stepId: 's1', startedAt: 2 }],
    ].reduce<unknown>((view, [name, data]) => applyResearchEvent(view as never, name as string, data, 1000), null);
    const researching = (): ChatMessage => ({ ...streaming(), swarm: live });

    it('Stop closes the view as stopped, with no spinner left', () => {
        const message = stoppedMessage(researching(), 5000);
        const view = readResearchSnapshot(message.swarm);
        expect(message).toMatchObject({ isStreaming: false, stopped: true });
        expect(view?.state).toBe('stopped');
        expect(view?.phases.some(p => p.status === 'active')).toBe(false);
        expect(view?.steps.map(s => s.status)).toEqual(['stopped']);
    });

    it('Stop leaves a finished message alone', () => {
        const done: ChatMessage = { id: 'a0', role: 'assistant', content: 'x', swarm: live };
        expect(stoppedMessage(done, 5000)).toBe(done);
    });

    it('a dropped stream closes the view too', () => {
        const { state, deps } = harness([researching()]);
        finishAbnormally(newTurn(), deps);
        expect(readResearchSnapshot(state.messages[0].swarm)?.state).toBe('stopped');
    });
});
