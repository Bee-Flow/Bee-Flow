import { act } from 'react';
import { renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import useChatEngine from '@/hooks/useChatEngine';
import { buildTurnRequest, type TurnRequestInput } from '@/hooks/useChatEngine/turnRequest';
import { takeOneSpacePage, oneSpacePage } from '@/utils/oneSpacePage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { directChatViewProps, renderDirectChatView, stubEmptyFetch } from '@/test/directChatViewKit';
import * as host from '@/utils/ncDraft';
import * as helpers from '@/utils/helpers';
import useNextcloudDraft from './useNextcloudDraft';

const origin = window.location.origin;
const draft = { type: 'onespace:draft', version: 1, id: 'm-23', text: 'Read this before sending' };
const ready = { type: 'bee-flow:ready', version: 1, capabilities: ['draft-v1'] };
const result = (id: string, status: string) => ({ type: 'bee-flow:draft-result', version: 1, id, status });
const initial = { enabled: true, input: '', busy: false };

function panel() {
    const frame = document.createElement('iframe');
    const postMessage = vi.fn();
    vi.spyOn(window, 'postMessage').mockImplementation(postMessage);
    const top = { postMessage: vi.fn() } as unknown as Window;
    const surface = { kind: 'onespace' as const, top, frame };
    vi.spyOn(host, 'ncDraftSurface').mockReturnValue(surface);
    const current = vi.spyOn(host, 'resolveNcDraftSurface').mockReturnValue(surface);
    const emit = (data: unknown, from = top, fromOrigin = origin) => act(() => {
        const event = new Event('message');
        Object.assign(event, { data, source: from, origin: fromOrigin });
        window.dispatchEvent(event);
    });
    const put = vi.fn();
    const render = (props = initial) => renderHook(row => useNextcloudDraft({ ...row, put }), { initialProps: props });
    return { postMessage, emit, put, render, current, top };
}

afterEach(() => vi.restoreAllMocks());

describe('Nextcloud draft hand-off', () => {
    it('announces an active composer to the expected origin and replies to hello without content', () => {
        const { postMessage, put, emit, render, top } = panel();
        const { rerender, unmount } = render({ ...initial, enabled: false });
        expect(postMessage).not.toHaveBeenCalled();
        rerender(initial);
        emit({ type: 'onespace:hello', version: 1 });
        expect(postMessage.mock.calls).toEqual([[ready, origin], [ready, origin]]);
        expect(postMessage.mock.contexts).toEqual([top, top]);
        expect(top.postMessage).not.toHaveBeenCalled();
        unmount();
        emit(draft);
        expect(put).not.toHaveBeenCalled();
    });

    it('rejects other sources, versions, origins and stale contexts', () => {
        const { postMessage, emit, put, render, current, top } = panel();
        render();
        emit(draft, window);
        emit(draft, top, 'https://external.example');
        emit({ ...draft, type: 'onespace:send' });
        emit({ ...draft, version: 2 });
        emit({ ...draft, id: 'long '.repeat(60) });
        current.mockReturnValue(null);
        emit(draft);
        expect(postMessage.mock.calls).toEqual([[ready, origin]]);
        expect(put).not.toHaveBeenCalled();
    });

    it('accepts a draft once, including across remounts, with no text in acknowledgements', () => {
        const { postMessage, emit, put, render } = panel();
        const { unmount } = render();
        emit(draft);
        emit(draft);
        unmount();
        render();
        emit(draft);
        expect(put.mock.calls).toEqual([[draft.text]]);
        const accepted = [result(draft.id, 'accepted'), origin];
        expect(postMessage.mock.calls).toEqual([[ready, origin], accepted, accepted, [ready, origin], accepted]);
    });

    it('protects typed text, attachments, an active response and drafts waiting to render', () => {
        const { postMessage, emit, put, render } = panel();
        const { rerender } = render();
        rerender({ ...initial, input: 'Existing question' });
        emit(draft);
        rerender({ ...initial, busy: true });
        emit({ ...draft, id: 'm-24' });
        rerender(initial);
        emit({ ...draft, id: 'm-25' });
        emit({ ...draft, id: 'm-26' });
        expect(put.mock.calls).toEqual([[draft.text]]);
        expect(postMessage.mock.calls.slice(1).map(([m]) => m.status)).toEqual(['busy', 'busy', 'accepted', 'busy']);
    });

    it.each(['', ' \t\n', 'x'.repeat(8001), null, 123, ['question'], 'a\0b'])('does not insert invalid input', text => {
        const { postMessage, emit, put, render } = panel();
        render();
        emit({ ...draft, text });
        expect(postMessage).toHaveBeenLastCalledWith(result(draft.id, 'invalid'), origin);
        expect(put).not.toHaveBeenCalled();
    });

    it('seeds native Files links only once in the current page and sends no messages', () => {
        const surface = { kind: 'files' as const, frame: document.createElement('iframe'), links: origin + '/f/23' };
        vi.spyOn(host, 'ncDraftSurface').mockReturnValue(surface);
        const put = vi.fn();
        const start = () => renderHook(() => useNextcloudDraft({ ...initial, put }));
        start().unmount();
        start();
        expect(put.mock.calls).toEqual([[surface.links]]);
    });
});

describe('Nextcloud actions in the signed-in chat composer', () => {
    stubEmptyFetch();

    it.each([false, true])('fills only an editable draft in a fresh chat, mobile = %s', isMobile => {
        const { emit, postMessage } = panel();
        const props = { ...directChatViewProps([], null), isMobile };
        renderDirectChatView(props);
        emit(draft);
        expect(props.setChatInput).toHaveBeenCalledWith(draft.text);
        expect(props.sendMessage).not.toHaveBeenCalled();
        expect(postMessage).toHaveBeenLastCalledWith(result(draft.id, 'accepted'), origin);
    });

    it('opens a new direct chat when a saved conversation is on screen', () => {
        const { emit } = panel();
        const props = directChatViewProps([], { id: 'existing-chat' });
        renderDirectChatView(props);
        emit(draft);
        expect(window.history.state).toMatchObject({ home: 'direct' });
        expect(window.location.pathname).toBe('/app');
        expect(window.location.search).toBe('');
        expect(props.setChatInput).toHaveBeenCalledWith(draft.text);
        expect(props.sendMessage).not.toHaveBeenCalled();
        window.history.replaceState(null, '', '/');
    });

    it.each([{ isLoading: true }, { incognito: true }, { chatInput: 'Current draft' }])(
        'leaves a protected composer alone with %j', flags => {
            const { emit, postMessage } = panel();
            const props = { ...directChatViewProps([], null), ...flags };
            renderDirectChatView(props);
            emit(draft);
            expect(postMessage).toHaveBeenLastCalledWith(result(draft.id, 'busy'), origin);
            expect(props.setChatInput).not.toHaveBeenCalled();
            expect(props.sendMessage).not.toHaveBeenCalled();
        });

    it('does not request a draft when there is no user', () => {
        const { emit, postMessage } = panel();
        const props = directChatViewProps([], null);
        renderDirectChatView({ ...props, user: null });
        emit(draft);
        expect(postMessage).not.toHaveBeenCalled();
        expect(props.setChatInput).not.toHaveBeenCalled();
    });
});

const snapshot = {
    app: 'mail', label: 'Mail', title: 'Inbox',
    sections: [{ label: 'Unread', items: ['Proposal for the autumn meeting'] }],
};
const update = { type: 'onespace:context', context: snapshot, id: 'selection-1', version: 1 };
const owner = { userId: 'u1', conversationId: null as string | null };
const contextReady = { ...ready, capabilities: ['page-context-v1', 'draft-v1'] };
const removed = { type: 'bee-flow:context-remove', version: 1 };

describe('OneSpace context', () => {
    it('never promotes a legacy server, foreign sender or stale iframe', () => {
        const { emit, postMessage, current, top } = panel();
        const props = { ...initial, put: vi.fn() };
        const legacy = renderHook(() => useNextcloudDraft(props));
        emit(update);
        expect(legacy.result.current.page).toBeNull();
        expect(postMessage).toHaveBeenLastCalledWith(ready, origin);
        legacy.unmount();
        const { result } = renderHook(() => useNextcloudDraft({ ...props, owner }));
        expect(postMessage).toHaveBeenLastCalledWith(contextReady, origin);
        emit(update, window);
        emit(update, top, 'https://other.invalid');
        emit({ ...update, version: 2 });
        current.mockReturnValue(null);
        emit(update);
        expect(result.current.page).toBeNull();
        expect(props.put).not.toHaveBeenCalled();
    });

    it('replaces and withdraws without ever returning a title, an item or a question', () => {
        const { emit, postMessage, put } = panel();
        const { result } = renderHook(() => useNextcloudDraft({ ...initial, put, owner }));
        emit(update);
        expect(result.current.page).toEqual(snapshot);
        const latest = { app: 'tasks', label: 'Tasks', sections: [] };
        emit({ ...update, id: 'selection-2', context: latest });
        expect(result.current.page).toEqual(latest);
        emit({ ...update, id: 'selection-3', context: null });
        expect(result.current.page).toBeNull();
        emit(update);
        emit({ ...update, context: { ...snapshot, html: '<div>hidden</div>' } });
        expect(result.current.page).toBeNull();
        expect(postMessage.mock.calls.slice(1).map(([m]) => m.status)).toEqual(['accepted', 'accepted', 'cleared', 'accepted', 'invalid']);
        expect(JSON.stringify(postMessage.mock.calls)).not.toContain('autumn');
        expect(put).not.toHaveBeenCalled();
    });

    it('keeps the first chat through its server-assigned id and disconnects on a user or conversation switch', () => {
        const { emit, postMessage, put } = panel();
        const props = { ...initial, owner, put };
        const { result, rerender } = renderHook(row => useNextcloudDraft(row), { initialProps: props });
        emit(update);
        const attachments: object[] = [];
        result.current.send(attachments, () => {
            const submission = takeOneSpacePage(attachments);
            expect(submission?.page).toEqual(snapshot);
            if (submission?.opening) submission.opening.id = 'first';
        });
        rerender({ ...props, owner: { ...owner, conversationId: 'first' } });
        expect(result.current.page).toEqual(snapshot);
        rerender({ ...props, owner: { ...owner, conversationId: 'second' } });
        emit(update); // already in flight for the first conversation
        expect(result.current.page).toBeNull();
        emit({ ...update, context: null });
        emit(update);
        rerender({ ...props, owner: { userId: 'u2', conversationId: 'second' } });
        expect(result.current.page).toBeNull();
        expect(postMessage.mock.calls.filter(([m]) => m.type === removed.type)).toHaveLength(2);
    });

    it('requires a withdrawal acknowledgement before accepting refreshes queued at chip removal', () => {
        const { emit, postMessage, put } = panel();
        const { result } = renderHook(() => useNextcloudDraft({ ...initial, put, owner }));
        emit(update);
        act(() => result.current.remove());
        emit({ ...update, id: 'queued' });
        expect(result.current.page).toBeNull();
        expect(postMessage).toHaveBeenLastCalledWith(removed, origin);
        emit({ ...update, id: 'withdrawal', context: null });
        emit({ ...update, id: 'fresh' });
        expect(result.current.page).toEqual(snapshot);
    });

    it('never pairs a failed first send or a different conversation with the shared page', () => {
        const { emit, postMessage, put } = panel();
        const props = { ...initial, put, owner };
        const { result, rerender } = renderHook(row => useNextcloudDraft(row), { initialProps: props });
        emit(update);
        result.current.send([], () => {}); // no server ID was returned
        rerender({ ...props, owner: { ...owner, conversationId: 'old' } });
        expect(result.current.page).toBeNull();
        emit({ ...update, context: null });
        emit(update);
        rerender(props); // New chat
        expect(result.current.page).toBeNull();
        expect(postMessage.mock.calls.filter(([m]) => m.type === removed.type)).toHaveLength(2);
    });

    it('takes the latest page at Send, freezes an in-flight turn and never resends it on a retry or edit', async () => {
        const { emit, postMessage, put } = panel();
        const current = { ...snapshot, title: 'Second page' };
        const next = { ...snapshot, title: 'Third page' };
        let resume!: () => void;
        const gate = new Promise<void>(resolve => { resume = resolve; });
        const network = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
            if (!String(url).endsWith('/ai/chat/direct/stream')) return Response.json({});
            await gate;
            return new Response('event: conversation_created\ndata: {"conversationId":"mine"}\n\n'
                + 'event: content\ndata: {"text":"Done"}\n\nevent: done\ndata: {"conversationId":"mine"}\n\n');
        });
        const { result, rerender } = renderHook(identity => ({
            panel: useNextcloudDraft({ ...initial, owner: identity, put }),
            engine: useChatEngine({ directMode: { enabled: true }, getMemoryLock: () => null }),
        }), { initialProps: owner });
        const turns = () => network.mock.calls.filter(([url]) => String(url).endsWith('/ai/chat/direct/stream'));
        const body = (n: number) => JSON.parse(String(turns()[n][1]?.body));
        emit(update);
        emit({ ...update, context: current });
        const attachments: never[] = [];
        act(() => result.current.panel.send(attachments, () => {
            void result.current.engine.sendMessage('What can you see?', attachments);
        }));
        emit({ ...update, context: next });
        expect(body(0).oneSpacePage).toEqual(current);
        expect(result.current.panel.page).toEqual(next);
        expect(turns()[0][1]?.cache).toEqual('no-store');
        await act(async () => { resume(); });
        await waitFor(() => expect(result.current.engine.isLoading).toBe(false));
        rerender({ ...owner, conversationId: 'mine' });
        expect(result.current.panel.page).toEqual(next);
        expect(JSON.stringify(result.current.engine.messages)).not.toContain('autumn meeting');
        for (const [index, run] of [
            () => result.current.engine.retryMessage(1),
            () => result.current.engine.editAndRegenerate(0, 'Try again'),
        ].entries()) {
            act(() => { run(); });
            await waitFor(() => expect(turns()).toHaveLength(index + 2));
            await waitFor(() => expect(result.current.engine.isLoading).toBe(false));
            expect(body(index + 1)).not.toHaveProperty('oneSpacePage');
            expect(JSON.stringify(body(index + 1))).not.toContain('autumn meeting');
        }
        expect(network.mock.calls.filter(([, options]) => String(options?.body).includes('autumn meeting'))).toHaveLength(1);
        rerender(owner);
        expect(postMessage).toHaveBeenCalledWith(removed, origin);
        expect(result.current.panel.page).toBeNull();
    });

    it.each([
        { url: 'https://example.invalid' }, { title: '<i>Text</i>' }, { title: 'www.example.invalid' },
        { label: 'x'.repeat(101) }, { title: 'x'.repeat(201) }, { app: '../mail' }, { app: 'x'.repeat(65) },
        { sections: Array(13).fill(snapshot.sections[0]) },
        { sections: [{ label: 'A', items: Array(26).fill('text') }] },
        { sections: [{ label: 'A', items: ['x'.repeat(401)] }] },
        { sections: [{ label: 'A', items: ['hidden\u202econtrol'] }] },
        { sections: [{ label: 'A', items: ['text'], data: 'hidden' }] },
        { sections: Array(2).fill({ label: 'A', items: Array(25).fill('x'.repeat(400)) }) },
    ])('refuses non-text, hidden or excessive page data %#', fields => {
        expect(oneSpacePage({ ...snapshot, ...fields })).toBeNull();
    });
});

describe('OneSpace and the real direct chat input', () => {
    stubEmptyFetch();
    it.each([false, true])('shows the source and passes it only at Send, mobile = %s', async isMobile => {
        const { emit, postMessage } = panel();
        const props = directChatViewProps([], null);
        const capture = vi.fn();
        const question = 'What does this page show?';
        renderDirectChatView({
            ...props, isMobile, user: { ...props.user, id: 'u1', oneSpacePageVersion: 1 },
            chatInput: question,
            sendMessage(text, attachments) {
                capture(buildTurnRequest({
                    text, attachments, isHidden: false, historyOverride: null, overrideTier: null, messages: [],
                    isDirectMode: true, chatProjectId: null, testChat: null,
                }).payload);
            },
        });
        expect(postMessage).toHaveBeenCalledWith(contextReady, origin);
        emit(update);
        expect(screen.getByText('OneSpace · Mail · Inbox')).toBeInTheDocument();
        expect(screen.getByText('Tools · Memory — Off')).toBeInTheDocument();
        expect(capture).not.toHaveBeenCalled();
        const user = userEvent.setup();
        await user.click(screen.getByTestId('send-message-button'));
        expect(capture).toHaveBeenCalledWith(expect.objectContaining({
            message: question, oneSpacePage: snapshot, memoryReadEnabled: false, memoryWriteEnabled: false,
        }));
        await user.click(screen.getByRole('button', { name: 'Remove OneSpace' }));
        expect(postMessage).toHaveBeenCalledWith(removed, origin);
        expect(screen.queryByText('OneSpace · Mail · Inbox')).not.toBeInTheDocument();
        await user.click(screen.getByTestId('send-message-button'));
        expect(capture.mock.calls[1][0]).not.toHaveProperty('oneSpacePage');
    });
});

const activePage = {
    ...snapshot, app: 'spreed', label: 'Talk', title: 'Planning', pageId: 'talk-1', approval: 'always',
    controls: [{ kind: 'activate', id: 'a1', label: 'Open meeting' }],
};
const shared = { ...update, context: activePage };
const paused = { ...shared, id: 'loading', context: null, suspended: true };
const opened = { userId: 'u1', conversationId: 'first', tools: true, screenSupport: false };
const action = {
    id: 'd'.repeat(32), conversationId: opened.conversationId, pageId: activePage.pageId,
    kind: 'activate', controlId: 'a1', label: 'Open meeting', requiresApproval: true,
};
function native() {
    return {
        id: 'f'.repeat(32), conversationId: opened.conversationId, pageId: activePage.pageId, expiresAt: Date.now() + 300000,
        name: 'nextcloud_create_task', label: 'Create a task', summary: ['List: Planning', 'Title: Prepare a meeting'],
    };
}
function compose(attachments: TurnRequestInput['attachments'], conversationId: string | null = opened.conversationId) {
    return buildTurnRequest({
        text: 'Open this meeting', attachments, isHidden: false, historyOverride: null, overrideTier: null,
        messages: [], isDirectMode: true, conversationId, chatProjectId: null, testChat: null,
    });
}
function activePanel(screenSupport = false) {
    const host = panel();
    const app = renderHook(identity => useNextcloudDraft({ ...initial, put: host.put, owner: identity }), { initialProps: { ...opened, screenSupport } });
    host.emit(shared);
    function submit(chat = opened.conversationId) {
        const attachments: never[] = [];
        let request!: ReturnType<typeof compose>;
        act(() => app.result.current.send(attachments, () => { request = compose(attachments, chat); }));
        return request;
    }
    return { ...app, ...host, submit };
}

describe('Private OneSpace page tools', () => {
    it('negotiates tools, suspends on navigation and keeps a fresh page in the same private conversation', () => {
        const { emit, submit, result, postMessage } = activePanel();
        expect(postMessage).toHaveBeenCalledWith({ ...ready, capabilities: ['page-tools-v1', 'page-context-v1', 'draft-v1'] }, origin);
        const first = submit();
        expect(first.payload).toMatchObject({
            oneSpacePageVersion: 2, oneSpacePage: activePage, oneSpaceSessionId: expect.stringMatching(/^[a-f0-9]{32}$/),
            memoryReadEnabled: false, memoryWriteEnabled: false, webSearchEnabled: false, browseWebEnabled: false, chatSignalsOptOut: true,
        });
        expect(submit('another').payload).not.toHaveProperty('oneSpacePage');
        emit(paused);
        expect(result.current.page).toBeNull();
        expect(submit().payload).not.toHaveProperty('oneSpaceSessionId');
        const next = { ...activePage, app: 'a_new_app', label: 'New app', pageId: 'next', controls: [], approval: 'safe' };
        emit({ ...shared, context: next });
        expect(submit().payload).toMatchObject({ oneSpacePage: next, oneSpaceSessionId: first.payload.oneSpaceSessionId });
        first.onOneSpaceEvent?.('onespace_action', action);
        expect(postMessage.mock.calls.some(([m]) => m.type === 'bee-flow:page-action')).toBe(false);
        emit(update);
        const readOnly = submit();
        expect(readOnly.payload).toMatchObject({ oneSpacePageVersion: 1, oneSpacePage: snapshot });
        expect(readOnly.payload).not.toHaveProperty('oneSpaceSessionId');
        expect(readOnly.onOneSpaceEvent).toBeUndefined();
    });

    it.each([{ userId: 'u2' }, { conversationId: 'second' }])('revokes a suspended grant on an identity change %#', change => {
        const { emit, submit, result, rerender, postMessage } = activePanel();
        const first = submit();
        emit(paused);
        rerender({ ...opened, ...change });
        expect(postMessage).toHaveBeenCalledWith(removed, origin);
        emit(paused);
        emit(shared);
        expect(result.current.page).toBeNull();
        emit({ ...update, context: null });
        emit(shared);
        expect(result.current.page).toEqual(activePage);
        expect(submit(change.conversationId ?? opened.conversationId).payload.oneSpaceSessionId).not.toEqual(first.payload.oneSpaceSessionId);
    });

    it('honours screen-only for visible actions and refuses connector-side reviews, even with the same page ID', () => {
        const network = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ ok: true, status: 'declined' }));
        const { emit, submit, result, postMessage, rerender } = activePanel(true);
        const first = submit();
        act(() => first.onOneSpaceEvent?.('onespace_confirm', native()));
        expect(result.current.approval?.state).toBe('pending');
        const context = { ...activePage, screenOnly: true };
        emit({ ...shared, context });
        expect(result.current.approval).toBeNull();
        expect(network).toHaveBeenCalledTimes(1);
        expect(JSON.parse(String(network.mock.calls[0][1]?.body))).toMatchObject({ approved: false });
        first.onOneSpaceEvent?.('onespace_action', action);
        expect(postMessage.mock.calls.some(([m]) => m.type === 'bee-flow:page-action')).toBe(false);
        const restricted = submit();
        expect(restricted.payload).toMatchObject({ oneSpacePageVersion: 2, oneSpacePage: context });
        restricted.onOneSpaceEvent?.('onespace_confirm', native());
        expect(result.current.approval).toBeNull();
        restricted.onOneSpaceEvent?.('onespace_action', action);
        expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({
            type: 'bee-flow:page-action', pageId: context.pageId, requiresApproval: true,
        }), origin);
        rerender(opened);
        expect(postMessage).toHaveBeenCalledWith(removed, origin);
        expect(result.current.page).toBeNull();
        emit({ ...update, context: null });
        emit({ ...shared, context });
        expect(submit().payload).not.toHaveProperty('oneSpacePage');
        expect(network).toHaveBeenCalledTimes(1);
    });

    it('withdraws an outstanding page action once on a new question, without revoking consent', () => {
        const { emit, submit, result, postMessage } = activePanel();
        const first = submit();
        first.onOneSpaceEvent?.('onespace_action', action);
        const next = submit();
        expect(postMessage).toHaveBeenLastCalledWith({
            type: 'bee-flow:page-cancel', version: 1, id: action.id, pageId: activePage.pageId,
        }, origin);
        expect(next.payload.oneSpaceSessionId).toBe(first.payload.oneSpaceSessionId);
        expect(result.current.page).toEqual(activePage);
        emit({ type: 'onespace:page-action-result', version: 1, id: action.id, pageId: activePage.pageId, status: 'stale' });
        expect(result.current.approval).toBeNull();
        emit(paused);
        expect(postMessage.mock.calls.filter(([m]) => m.type === 'bee-flow:page-cancel')).toHaveLength(1);
    });

    it('drops native proposals on navigation, refuses exactly once and cannot revive an old page on its return', async () => {
        const network = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ ok: true, status: 'declined' }));
        const { emit, submit, result, postMessage } = activePanel();
        const first = submit();
        const proposal = native();
        act(() => first.onOneSpaceEvent?.('onespace_confirm', proposal));
        const offered = result.current.approval;
        expect(offered?.summary).toEqual(proposal.summary);
        emit(paused);
        emit(shared);
        offered?.decide(true);
        first.onOneSpaceEvent?.('onespace_confirm', proposal);
        first.onOneSpaceEvent?.('onespace_action', action);
        expect(result.current.approval).toBeNull();
        expect(network).toHaveBeenCalledTimes(1);
        expect(String(network.mock.calls[0][0])).toMatch(/\/ai\/chat\/direct\/onespace\/decision$/);
        expect(JSON.parse(String(network.mock.calls[0][1]?.body))).toEqual({
            approved: false, conversationId: opened.conversationId, id: proposal.id, pageId: activePage.pageId,
            oneSpaceSessionId: first.payload.oneSpaceSessionId,
        });
        expect(JSON.stringify(postMessage.mock.calls)).not.toContain('Prepare a meeting');
        expect(postMessage.mock.calls.some(([m]) => m.type === 'bee-flow:page-action')).toBe(false);
    });

    it('does not send an old account’s decision with new credentials or another frame’s controls', () => {
        const network = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}));
        const { submit, rerender, result, current, postMessage } = activePanel();
        const turn = submit();
        act(() => turn.onOneSpaceEvent?.('onespace_confirm', native()));
        const old = result.current.approval;
        rerender({ ...opened, userId: 'someone_else' });
        old?.decide(true);
        current.mockReturnValue(null);
        turn.onOneSpaceEvent?.('onespace_action', action);
        expect(result.current.approval).toBeNull();
        expect(network).not.toHaveBeenCalled();
        expect(postMessage.mock.calls.some(([m]) => m.type === 'bee-flow:page-action')).toBe(false);
    });

    it('receives actions only on the active stream, then carries consent to the new server-assigned conversation', async () => {
        const { emit, put, postMessage } = panel();
        const sse = (event: string, body: object) => 'event: ' + event + '\ndata: ' + JSON.stringify(body) + '\n\n';
        const id = { conversationId: 'first' };
        const proposal = native();
        const stream = sse('onespace_action', action) + sse('conversation_created', id)
            + sse('onespace_action', { ...action, conversationId: 'wrong' }) + sse('onespace_action', action)
            + sse('onespace_confirm', proposal) + sse('done', id) + sse('onespace_action', action);
        const network = vi.spyOn(globalThis, 'fetch').mockImplementation(async url =>
            String(url).endsWith('/ai/chat/direct/stream') ? new Response(stream) : Response.json({ ok: true, status: 'completed' }));
        const { result, rerender } = renderHook(identity => ({
            panel: useNextcloudDraft({ ...initial, owner: identity, put }),
            engine: useChatEngine({ directMode: { enabled: true }, getMemoryLock: () => null }),
        }), { initialProps: { ...owner, tools: true } });
        emit(shared);
        const attachments: never[] = [];
        act(() => result.current.panel.send(attachments, () => {
            void result.current.engine.sendMessage('Can you open this?', attachments);
        }));
        await waitFor(() => expect(result.current.engine.isLoading).toBe(false));
        rerender(opened);
        expect(result.current.panel.page).toEqual(activePage);
        expect(result.current.panel.approval?.summary).toEqual(proposal.summary);
        const outgoing = postMessage.mock.calls.filter(([m]) => m.type === 'bee-flow:page-action');
        expect(outgoing).toEqual([[{
            type: 'bee-flow:page-action', version: 1, id: action.id, pageId: activePage.pageId,
            controlId: 'a1', kind: 'activate', requiresApproval: true,
        }, origin]]);
        act(() => result.current.panel.approval?.decide(true));
        await waitFor(() => expect(result.current.panel.approval?.state).toBe('completed'));
        const requests = network.mock.calls.filter(([url]) => String(url).includes('/ai/chat/direct/'));
        expect(requests).toHaveLength(2);
        const [request, decision] = requests.map(([, options]) => JSON.parse(String(options?.body)));
        expect(decision).toEqual({ approved: true, conversationId: 'first', pageId: activePage.pageId, id: proposal.id, oneSpaceSessionId: request.oneSpaceSessionId });
        const outside = JSON.stringify([postMessage.mock.calls, result.current.engine.messages, localStorage, sessionStorage]);
        for (const secret of [proposal.id, proposal.summary[1], request.oneSpaceSessionId, 'autumn meeting']) {
            expect(outside).not.toContain(secret);
        }
        expect(JSON.stringify(postMessage.mock.calls)).not.toContain('Can you open this?');
    });
});

describe('OneSpace review in DirectChatView', () => {
    stubEmptyFetch();
    it.each([
        ['/exapps/bee_flow', 2, true, true, true],
        ['/index.php/apps/app_api/proxy/bee_flow', 2, true, true, false],
        ['/exapps/bee_flow', 1, true, true, false],
        ['/exapps/bee_flow', 2, false, true, false],
        ['/exapps/bee_flow', 2, true, false, false],
    ] as const)('requires live streaming and every authenticated capability %#', (base, version, controls, flow, enabled) => {
        vi.spyOn(helpers, 'API_BASE', 'get').mockReturnValue(base);
        const { emit, postMessage } = panel();
        const props = directChatViewProps([], { id: opened.conversationId });
        renderDirectChatView({
            ...props, user: { ...props.user, id: 'u1', oneSpacePageVersion: version, oneSpaceScreenOnly: controls, oneSpaceFlow: flow },
        });
        expect(postMessage.mock.calls.some(([m]) => m.capabilities?.includes('page-flow-v1'))).toBe(enabled);
        emit({ ...shared, id: 'step', context: { ...activePage, screenOnly: true, flow: true, approval: 'all' } });
        expect(!!screen.queryByText('Screen controls — Full access · Memory — Off')).toBe(enabled);
    });

    it.each([1, 2])('offers screen controls only with a supporting v2 connector, version %s', oneSpacePageVersion => {
        const { emit, postMessage } = panel();
        const props = directChatViewProps([], { id: opened.conversationId });
        renderDirectChatView({
            ...props, user: { ...props.user, id: 'u1', oneSpacePageVersion, oneSpaceScreenOnly: true },
        });
        expect(postMessage).toHaveBeenCalledWith(oneSpacePageVersion === 1 ? contextReady : {
            ...ready, capabilities: ['page-screen-v1', 'page-tools-v1', 'page-context-v1', 'draft-v1'],
        }, origin);
        emit({ ...shared, context: { ...activePage, screenOnly: true } });
        const chip = screen.queryByText('Screen controls — On · Memory — Off');
        if (oneSpacePageVersion === 2) expect(chip).toBeInTheDocument();
        else expect(chip).toBeNull();
        expect(screen.queryByText('Actions — On · Memory — Off')).toBeNull();
    });

    it.each([true, false])('shows an explicit actions chip and the exact operation, mobile = %s', async isMobile => {
        const { emit, postMessage } = panel();
        const props = directChatViewProps([], { id: opened.conversationId });
        let turn!: ReturnType<typeof compose>;
        renderDirectChatView({
            ...props, isMobile, user: { ...props.user, id: 'u1', oneSpacePageVersion: 2 },
            chatInput: 'Can you help me?', sendMessage(_text, attachments) { turn = compose(attachments); },
        });
        emit(shared);
        expect(screen.getByText('Actions — On · Memory — Off')).toBeInTheDocument();
        const user = userEvent.setup();
        await user.click(screen.getByTestId('send-message-button'));
        const proposal = native();
        act(() => turn.onOneSpaceEvent?.('onespace_confirm', proposal));
        expect(screen.getByText('Create a task — Awaiting Approval')).toBeInTheDocument();
        expect(screen.getByText(proposal.summary[1])).toBeInTheDocument();
        const approve = screen.getByRole('button', { name: 'Approve and run' });
        expect(approve).toBeVisible();
        const requests = vi.mocked(globalThis.fetch);
        // Programmatic clicks cannot approve changes. Trusted clicks run in the browser fixture.
        act(() => approve.click());
        expect(requests.mock.calls.some(([url]) => String(url).endsWith('/onespace/decision'))).toBe(false);
        const otherRequests = requests.getMockImplementation()!;
        requests.mockImplementation((url, init) => String(url).endsWith('/onespace/decision')
            ? Promise.resolve(Response.json({ ok: true, status: 'declined' })) : otherRequests(url, init));
        await user.click(screen.getByRole('button', { name: 'Do not run it' }));
        expect(await screen.findByText('You declined this — it did not run')).toBeVisible();
        expect(screen.queryByText(proposal.summary[1])).not.toBeInTheDocument();
        expect(JSON.stringify(postMessage.mock.calls)).not.toContain(proposal.id);
    });
});
