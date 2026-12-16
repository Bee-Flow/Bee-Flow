// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import scopedStorage from '@/utils/scopedStorage';
import { buildTurnRequest, toHistory, type TurnRequestInput } from './turnRequest';
import type { ChatMessage } from './types';
import { withOneSpacePage } from '@/utils/oneSpacePage';

vi.mock('../../utils/helpers', () => ({ API_BASE: '/base' }));

const base = (extra: Partial<TurnRequestInput> = {}): TurnRequestInput => ({
    text: 'hi',
    attachments: [],
    isHidden: false,
    historyOverride: null,
    overrideTier: null,
    messages: [],
    isDirectMode: false,
    agentId: 'a1',
    chatProjectId: null,
    testChat: null,
    ...extra,
});

const convo: ChatMessage[] = [
    { id: '1', role: 'user', content: 'q', attachments: [{ name: 'f.pdf', type: 'application/pdf', content: 'BASE64', storageKey: 'k' }] },
    { id: '2', role: 'assistant', content: '  ' },
    { id: '3', role: 'tool', content: 'x' },
    { id: '4', role: 'assistant', content: 'a' },
];

describe('toHistory', () => {
    it('keeps user/assistant messages with text and strips attachments to the history shape', () => {
        expect(toHistory(convo)).toEqual([
            { role: 'user', content: 'q', attachments: [{ name: 'f.pdf', type: 'application/pdf', storageKey: 'k' }] },
            { role: 'assistant', content: 'a' },
        ]);
    });
});

describe('toHistory after a failed turn', () => {
    it('leaves out the error bubble and the files of the turn that failed', () => {
        const failed: ChatMessage[] = [
            { id: '1', role: 'user', content: 'read these', attachments: [{ name: 'scan.pdf', type: 'application/pdf', content: 'B64' }] },
            { id: '2', role: 'assistant', content: 'No AI provider is available for this model.', isError: true },
            { id: '3', role: 'user', content: 'and now?' },
            { id: '4', role: 'assistant', content: 'fine' },
        ];
        expect(toHistory(failed)).toEqual([
            { role: 'user', content: 'read these' },
            { role: 'user', content: 'and now?' },
            { role: 'assistant', content: 'fine' },
        ]);
    });
});

describe('buildTurnRequest: agent chat', () => {
    it('posts to the agent endpoint without history for a persisted conversation', () => {
        const { url, payload } = buildTurnRequest(base({ conversationId: 'c1', messages: convo }));
        expect(url).toBe('/base/agents/a1/chat/stream');
        expect(payload).toMatchObject({ message: 'hi', agentId: 'a1', conversationId: 'c1', stream: true, isHidden: false });
        expect(payload).not.toHaveProperty('history');
        expect(payload).not.toHaveProperty('test');
    });

    it('sends the override history on edit/retry, and the tier when overridden', () => {
        const { payload } = buildTurnRequest(base({ historyOverride: convo, overrideTier: 'think' }));
        expect(payload.history).toEqual(toHistory(convo));
        expect(payload.modelTier).toBe('think');
    });

    it('sends the in-memory history and the test fields in a test chat', () => {
        const { payload } = buildTurnRequest(base({
            messages: convo,
            testChat: { asGroup: 'g1', sessionId: 'tc-123', toolDecisions: { k1: 'approve' } },
        }));
        expect(payload.history).toEqual(toHistory(convo));
        expect(payload).toMatchObject({
            test: true, testSessionId: 'tc-123', asGroup: 'g1',
            toolDecisions: [{ argsKey: 'k1', decision: 'approve' }],
        });
    });

    it('adds the chat-signals marker on a counted endpoint, never in a test chat', () => {
        const getChatSignalsPayload = vi.fn(() => ({ signalsNotice: 'v1' }));
        expect(buildTurnRequest(base({ getChatSignalsPayload })).payload.signalsNotice).toBe('v1');
        expect(getChatSignalsPayload).toHaveBeenCalledWith('agent');
        getChatSignalsPayload.mockClear();
        const test = buildTurnRequest(base({ getChatSignalsPayload, testChat: { sessionId: 's', toolDecisions: {} } }));
        expect(test.payload).not.toHaveProperty('signalsNotice');
        expect(getChatSignalsPayload).not.toHaveBeenCalled();
    });
});

describe('buildTurnRequest: direct chat', () => {
    it('posts to the direct endpoint with the current history for a new conversation', () => {
        const { url, payload } = buildTurnRequest(base({ isDirectMode: true, directMode: { modelTier: 'smart' }, messages: convo }));
        expect(url).toBe('/base/ai/chat/direct/stream');
        expect(payload).toMatchObject({ message: 'hi', modelTier: 'smart', history: toHistory(convo) });
    });

    it('sends no history for a persisted conversation, and honours a custom endpoint and extras', () => {
        const { url, payload } = buildTurnRequest(base({
            isDirectMode: true,
            conversationId: 'c1',
            chatProjectId: 'p1',
            activeSkillIds: ['s1'],
            directMode: { customEndpoint: '/webpages/x/chat', systemPrompt: 'sp', getExtraPayload: () => ({ extra: 1 }) },
        }));
        expect(url).toBe('/base/webpages/x/chat');
        expect(payload).not.toHaveProperty('history');
        expect(payload).toMatchObject({ modelTier: 'fast', systemPrompt: 'sp', extra: 1, projectId: 'p1', activeSkillIds: ['s1'] });
    });

    it('hands the extras the message an edit or a retry sends again, so what it was sent with goes again', () => {
        const resent: ChatMessage = { id: 'u1', role: 'user', content: 'bigger', fileSelection: { name: 'Deck.pptx', version: 2, items: ['s2/2'] } };
        const seen: unknown[] = [];
        const getExtraPayload = (m?: ChatMessage | null) => { seen.push(m); return {}; };
        buildTurnRequest(base({ isDirectMode: true, conversationId: 'c1', directMode: { getExtraPayload }, resent, historyOverride: [] }));
        buildTurnRequest(base({ isDirectMode: true, conversationId: 'c1', directMode: { getExtraPayload } }));
        expect(seen).toEqual([resent, undefined]);
    });

    it('never sends the test fields on the direct path', () => {
        const { payload } = buildTurnRequest(base({ isDirectMode: true, testChat: { sessionId: 's', toolDecisions: { k: 'approve' } } }));
        expect(payload).not.toHaveProperty('test');
        expect(payload).not.toHaveProperty('toolDecisions');
    });
});

describe('buildTurnRequest: incognito', () => {
    const incognito = { sessionId: '7d3f0c1e-1111-4222-8333-944455556666' };

    it('direct: no conversation id, the whole history, incognito and memory off', () => {
        const { url, payload } = buildTurnRequest(base({ isDirectMode: true, conversationId: 'c1', messages: convo, incognito }));
        expect(url).toBe('/base/ai/chat/direct/stream');
        expect(payload).not.toHaveProperty('conversationId');
        expect(payload).not.toHaveProperty('testSessionId');
        expect(payload).toMatchObject({ incognito: true, history: toHistory(convo), memoryReadEnabled: false, memoryWriteEnabled: false });
    });

    it('direct: ignores the webpage endpoint and the side-panel payload', () => {
        const getNotebookPayload = vi.fn(() => ({ notebookspaceAvailable: true }));
        const { url, payload } = buildTurnRequest(base({
            isDirectMode: true, incognito, getNotebookPayload,
            directMode: { customEndpoint: '/ai/chat/webpage/stream' },
        }));
        expect(url).toBe('/base/ai/chat/direct/stream');
        expect(payload).not.toHaveProperty('notebookspaceAvailable');
        expect(getNotebookPayload).not.toHaveBeenCalled();
    });

    it('agent: the session id as testSessionId, the whole history, never the test fields', () => {
        const { url, payload } = buildTurnRequest(base({
            conversationId: 'c1', messages: convo, incognito,
            testChat: { sessionId: 'tc-1', toolDecisions: { k: 'approve' } },
        }));
        expect(url).toBe('/base/agents/a1/chat/stream');
        expect(payload).not.toHaveProperty('conversationId');
        expect(payload).not.toHaveProperty('test');
        expect(payload).not.toHaveProperty('toolDecisions');
        expect(payload).toMatchObject({
            incognito: true, testSessionId: incognito.sessionId, history: toHistory(convo),
            memoryReadEnabled: false, memoryWriteEnabled: false,
        });
    });

    it('still carries the chat-signals marker: usage counts apply to incognito too', () => {
        const getChatSignalsPayload = vi.fn(() => ({ signalsNotice: 'v1' }));
        expect(buildTurnRequest(base({ incognito, getChatSignalsPayload })).payload.signalsNotice).toBe('v1');
    });
});

describe('A2UI on a turn', () => {
    const surface = [{ version: '1.0', createSurface: { surfaceId: 's1', catalogId: 'basic' } }];
    const action = { name: 'book', surfaceId: 's1', sourceComponentId: 'go', timestamp: '2026-12-06T10:00:00.000Z', context: {} };
    const withSurfaces: ChatMessage[] = [
        { id: '1', role: 'user', content: 'show me' },
        { id: '2', role: 'assistant', content: '', a2ui: surface },
        { id: '3', role: 'user', content: 'The user pressed "book".', a2uiAction: action },
        { id: '4', role: 'assistant', content: 'Booked.', a2ui: [] },
    ];

    it('keeps an answer\'s a2ui list (even without text) and the action of a person\'s message in the history', () => {
        expect(toHistory(withSurfaces)).toEqual([
            { role: 'user', content: 'show me' },
            { role: 'assistant', content: '', a2ui: surface },
            { role: 'user', content: 'The user pressed "book".', a2uiAction: action },
            { role: 'assistant', content: 'Booked.' },
        ]);
    });

    it('says the chat draws surfaces, and sends the action a message carries, on both endpoints', () => {
        for (const isDirectMode of [true, false]) {
            const { payload } = buildTurnRequest(base({ isDirectMode, directMode: isDirectMode ? {} : null, a2uiUi: true, a2uiAction: action }));
            expect(payload).toMatchObject({ a2uiUi: true, a2uiAction: action });
        }
        expect(buildTurnRequest(base()).payload).not.toHaveProperty('a2uiUi');
    });

    it('an incognito history carries the surfaces, so a later turn can update them', () => {
        const { payload } = buildTurnRequest(base({ isDirectMode: true, messages: withSurfaces, incognito: { sessionId: 'x' } }));
        expect(payload.history).toEqual(toHistory(withSurfaces));
        expect((payload.history as Array<Record<string, unknown>>)[1].a2ui).toEqual(surface);
    });
});

describe('the Browse websites switch on a direct turn', () => {
    it('is on until it was switched off, and says so on every direct turn', () => {
        const payload = () => buildTurnRequest(base({ text: 'news', isDirectMode: true, directMode: {} })).payload;
        expect(payload()).toMatchObject({ browseWebEnabled: true });
        const stored = vi.spyOn(scopedStorage, 'getItem').mockImplementation((key) => (key === 'browseWebEnabled' ? 'false' : null));
        try {
            expect(payload()).toMatchObject({ browseWebEnabled: false });
        } finally {
            stored.mockRestore();
        }
    });

    it('is off whenever Search the internet is off, whatever Browse was set to', () => {
        const stored = vi.spyOn(scopedStorage, 'getItem').mockImplementation((key) => (key === 'webSearchEnabled' ? 'false' : key === 'browseWebEnabled' ? 'true' : null));
        try {
            const { payload } = buildTurnRequest(base({ text: 'news', isDirectMode: true, directMode: {} }));
            expect(payload).toMatchObject({ webSearchEnabled: false, browseWebEnabled: false });
        } finally {
            stored.mockRestore();
        }
    });
});

describe('the Image switch on a direct turn', () => {
    it('is sent as its own flag, the words unchanged: on for the message that asked, off for every other one', () => {
        const marked = buildTurnRequest(base({ text: 'a bee on a sunflower', isDirectMode: true, directMode: {}, createImage: true })).payload;
        expect(marked).toMatchObject({ message: 'a bee on a sunflower', createImage: true });
        expect(buildTurnRequest(base({ text: 'and now a question', isDirectMode: true, directMode: {} })).payload).toMatchObject({ createImage: false });
    });
});

describe('explicit OneSpace page context', () => {
    const page = { app: 'tasks', label: 'Tasks', sections: [{ label: 'Today', items: ['Book a room'] }] };
    it('belongs to exactly this composer submit, and keeps content out of history and signals', () => {
        const getChatSignalsPayload = vi.fn(() => ({ chatSignalsNotice: 'direct@v' }));
        const turn = base({ isDirectMode: true, getChatSignalsPayload });
        withOneSpacePage(page, turn.attachments, () => {
            expect(buildTurnRequest(base({ isDirectMode: true })).payload).not.toHaveProperty('oneSpacePage');
            const { payload } = buildTurnRequest(turn);
            expect(payload).toMatchObject({
                message: turn.text, history: [], oneSpacePage: page, oneSpacePageVersion: 1, chatSignalsOptOut: true,
                webSearchEnabled: false, browseWebEnabled: false, memoryReadEnabled: false, memoryWriteEnabled: false,
            });
            expect(payload).not.toHaveProperty('chatSignalsNotice');
            expect(getChatSignalsPayload).not.toHaveBeenCalled();
            expect(buildTurnRequest(turn).payload).not.toHaveProperty('oneSpacePage');
        });
        withOneSpacePage(page, turn.attachments, () => {});
        expect(buildTurnRequest(turn).payload).not.toHaveProperty('oneSpacePage');
    });

    it.each([
        { isHidden: true }, { isDirectMode: false }, { historyOverride: [] }, { incognito: { sessionId: 'demo' } },
        { directMode: { customEndpoint: '/ai/chat/webpage/stream' } }, { createImage: true }, { a2uiAction: {} }, { formAnswers: {} },
    ])('does not pass through an unrelated turn %#', overrides => {
        const turn = base({ isDirectMode: true, ...overrides });
        withOneSpacePage(page, turn.attachments, () => expect(buildTurnRequest(turn).payload).not.toHaveProperty('oneSpacePage'));
    });
});
