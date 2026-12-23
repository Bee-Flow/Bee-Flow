import useSideFileState from '@/AgentHub/useSideFileState';
import { act } from 'react';
import { renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { directChatViewProps, renderDirectChatView, stubEmptyFetch } from '@/test/directChatViewKit';
import * as host from '@/utils/ncDraft';
import * as files from '@/api/libraryFilesApi';
import { activeOffice } from '@/utils/oneSpaceOffice';
import { buildTurnRequest, type TurnRequestInput } from '@/hooks/useChatEngine/turnRequest';
import { OneSpaceDocument, type Copy, type DocumentPanel, type DocumentView } from './oneSpaceDocument';
import useNextcloudDraft from './useNextcloudDraft';

const id = 'c'.repeat(32);
const name = 'Board.pptx';
const origin = location.origin;
const bytes = () => Uint8Array.from([80, 75, 3, 4, ...Array(45).fill(0)]).buffer;
const offer = (change: object = {}) => ({ type: 'onespace:document', id, version: 1, bytes: bytes(), name, ...change });
const answer = (status: string) => ({ type: 'bee-flow:document-result', id, version: 1, status });
const card = { source: 'office_edit', officeOf: { name, version: 2, storageKey: 'edited', format: 'pptx' } };
const compose = (overrides: Partial<TurnRequestInput> = {}) => buildTurnRequest({
    text: 'Change the title', attachments: [], isHidden: false, historyOverride: null, overrideTier: null,
    messages: [], isDirectMode: true, conversationId: null, chatProjectId: null, testChat: null,
    ...overrides,
});

const cleanup: (() => void)[] = [];
afterEach(() => {
    cleanup.splice(0).forEach(fn => fn());
    vi.restoreAllMocks();
});

function fixture() {
    const panel: DocumentPanel = { file: null, open: vi.fn(), close: vi.fn(), newChat: vi.fn() };
    let copy: Copy | null = null;
    const tray: NonNullable<ReturnType<DocumentView>> = {
        busy: false, typed: false, panel, attachments: [], setAttachments: change => { tray.attachments = change(tray.attachments); },
        show: next => { copy = next; }, showName: vi.fn(), messages: [],
    };
    const publish = vi.fn();
    const bridge = {
        active: true, frame: document.createElement('iframe'), conversationId: null as string | null, trusted: vi.fn(() => true),
        publish, documentView: () => tray, page: null as unknown,
    };
    const file = new OneSpaceDocument(bridge);
    cleanup.push(() => file.close(false));
    const accept = async () => {
        file.receive(offer());
        await waitFor(() => expect(publish).toHaveBeenCalledWith(answer('accepted')));
        file.update();
    };
    const submit = () => {
        const attachments = tray.attachments;
        expect(file.submitted(attachments)).toBe(true);
        bridge.conversationId = 'c1';
        tray.attachments = [];
        tray.messages = [
            { role: 'user', attachments: [{ ...attachments[0], url: '/api/storage/file/source' }] },
            { role: 'assistant', files: [card] },
        ];
        file.update();
    };
    return { file, panel, tray, bridge, publish, accept, submit, copy: (): Copy | null => copy };
}

describe('Office hand-off', () => {
    it.each(['docx', 'pptx', 'xlsx'])('places one %s in the tray and opens it without sending a question', async extension => {
        const { file, panel, tray, publish } = fixture();
        const filename = 'Planning.' + extension;
        file.receive(offer({ name: filename }));
        await waitFor(() => expect(publish).toHaveBeenCalledWith(answer('accepted')));
        expect(tray.attachments).toHaveLength(1);
        expect(tray.attachments[0]).toMatchObject({ name: filename, type: expect.stringMatching(/^application\/vnd\.openxmlformats/), content: expect.stringMatching(/^data:/) });
        expect(panel.open).toHaveBeenCalledWith({ name: filename, local: expect.any(File) });
        file.receive(offer({ name: filename }));
        expect(panel.open).toHaveBeenCalledTimes(1);
        expect(file.canSubmit(tray.attachments, { isTrusted: false })).toBe(false);
        expect(file.canSubmit(tray.attachments, { isTrusted: true })).toBe(true);
        file.receive({ type: 'onespace:document-close', version: 1, id });
        expect(tray.attachments).toEqual([]);
        expect(activeOffice()).toBeUndefined();
        expect(publish).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'bee-flow:document-close' }));
    });
    it.each([
        { name: '../work.docx' }, { name: 'work.docm' }, { name: 'secret.pdf' }, { name: 'line\nbreak.docx' },
        { name: 'C:\\work.xlsx' }, { name: 'Plan.ods' }, { bytes: new Uint8Array(31) }, { bytes: new ArrayBuffer(99) },
        { bytes: new ArrayBuffer(14 * 1024 * 1024 + 1) }, { url: 'https://example.net' }, { autoSend: true },
    ])('refuses unsuitable names, content, and extra fields', data => {
        const { file, panel, publish } = fixture();
        file.receive(offer(data));
        expect(publish).toHaveBeenCalledWith(answer('invalid'));
        expect(panel.open).not.toHaveBeenCalled();
    });
    it('never merges into existing work, an active page, or a busy chat', () => {
        const { file, tray, bridge, publish } = fixture();
        tray.attachments = [{ name: 'plan.xlsx', type: 'text/plain', size: 2 }];
        file.receive(offer());
        tray.attachments = [];
        bridge.page = {};
        file.receive(offer());
        bridge.page = null;
        tray.busy = true;
        file.receive(offer());
        expect(publish.mock.calls).toEqual([[answer('busy')], [answer('busy')], [answer('busy')]]);
    });
    it('rechecks the frame and the tray after the asynchronous file read', async () => {
        const { file, tray, publish, panel } = fixture();
        file.receive(offer());
        tray.attachments.push({ name: 'note.txt', size: 2, type: 'text/plain' });
        await waitFor(() => expect(publish).toHaveBeenCalledWith(answer('busy')));
        expect(panel.open).not.toHaveBeenCalled();
        expect(tray.attachments).toHaveLength(1);
    });
    it('opens a clean chat first and defers the attachment until the old conversation is gone', async () => {
        const { bridge, file, panel, tray, publish } = fixture();
        bridge.conversationId = 'old';
        tray.typed = true;
        file.receive(offer());
        expect(panel.newChat).not.toHaveBeenCalled();
        tray.typed = false;
        file.receive(offer());
        expect(panel.newChat).toHaveBeenCalledOnce();
        expect(file.moving).toBe(true);
        expect(tray.attachments).toHaveLength(0);
        bridge.conversationId = null;
        file.update();
        await waitFor(() => expect(publish).toHaveBeenCalledWith(answer('accepted')));
        expect(file.moving).toBe(false);
        tray.attachments = [];
        file.update();
        expect(publish).toHaveBeenCalledWith({ type: 'bee-flow:document-close', version: 1, id });
    });
    it('binds a single approved upload, drops context and history, and permits subsequent questions only in the same chat', async () => {
        const { tray, accept, submit } = fixture();
        await accept();
        const fileSelection = { name, version: 1, items: ['s1/2', 's2/3'] };
        const attachments = tray.attachments;
        const { payload } = compose({ attachments, directMode: { getExtraPayload: () => ({ fileSelection, sessionSkills: ['ignore'] }) } });
        expect(payload).toMatchObject({ attachments, fileSelection, oneSpaceDocument: true, webSearchEnabled: false,
            browseWebEnabled: false, memoryReadEnabled: false, memoryWriteEnabled: false, chatSignalsOptOut: true });
        for (const key of ['projectId', 'history', 'oneSpacePage', 'sessionSkills', 'activeSkillIds']) expect(payload).not.toHaveProperty(key);
        expect(() => compose()).toThrow();
        expect(() => compose({ attachments: [...attachments, ...attachments] })).toThrow();
        expect(() => compose({ attachments, incognito: { sessionId: 'private' } })).toThrow();
        expect(() => compose({ attachments, chatProjectId: 'shared' })).toThrow();
        expect(() => compose({ attachments, overrideTier: 'swarm' })).toThrow();
        submit();
        expect(compose({ conversationId: 'c1' }).payload.oneSpaceDocument).toBe(true);
        expect(() => compose({ conversationId: 'c1', attachments })).toThrow();
        expect(() => compose({ conversationId: 'c2' })).toThrow();
    });
    it('keeps restored Office chats restricted when the original tab is gone', () => {
        const row = { id: 'm1', role: 'user', oneSpaceDocument: true };
        expect(compose({ conversationId: 'c1', messages: [row] }).payload.oneSpaceDocument).toBe(true);
        expect(() => compose({ messages: [row] })).toThrow();
        expect(compose({ conversationId: 'other' }).payload).not.toHaveProperty('oneSpaceDocument');
    });
    it('offers only a new version of the correct line, requires a real click and matches the receipt', async () => {
        const { accept, submit, copy, file, publish } = fixture();
        await accept();
        expect(copy()).toBeNull();
        submit();
        expect(copy()).toMatchObject({ version: 2, status: 'ready' });
        const binary = new File([bytes()], name);
        Object.defineProperty(binary, 'arrayBuffer', { value: async () => bytes() });
        const load = vi.spyOn(files, 'chatFileBytes').mockResolvedValue(binary);
        copy()?.save({ isTrusted: false });
        expect(load).not.toHaveBeenCalled();
        copy()?.save({ isTrusted: true });
        copy()?.save({ isTrusted: true });
        await waitFor(() => expect(publish).toHaveBeenCalledWith(expect.objectContaining({ type: 'bee-flow:document-save' })));
        expect(load).toHaveBeenCalledTimes(1);
        expect(load).toHaveBeenCalledWith('edited', name);
        const request = publish.mock.calls.at(-1)?.[0];
        expect(request).toEqual({ type: 'bee-flow:document-save', version: 1, id, requestId: expect.stringMatching(/^[a-f0-9]{32}$/), bytes: bytes() });
        const receipt = { type: 'onespace:document-saved', version: 1, id, requestId: request.requestId, status: 'saved' };
        file.receive({ ...receipt, requestId: 'd'.repeat(32) });
        expect(copy()?.status).toBe('saving');
        file.receive({ ...receipt, status: 'failed' });
        expect(copy()?.status).toBe('failed');
        copy()?.save({ isTrusted: true });
        await waitFor(() => expect(publish).toHaveBeenCalledTimes(3));
        file.receive({ ...receipt, requestId: publish.mock.calls.at(-1)?.[0].requestId });
        expect(copy()?.status).toBe('saved');
        copy()?.save({ isTrusted: true });
        expect(load).toHaveBeenCalledTimes(2);
    });
    it('ignores a later file of another line, a renamed extension and an ambiguous upload', async () => {
        const { accept, submit, copy, file, tray } = fixture();
        await accept();
        submit();
        const original = tray.messages?.[0] ?? {};
        for (const patch of [{ name: 'Other.pptx' }, { name: 'Board.xlsx', line: name }, { library: { documentId: 'shared' } }]) {
            tray.messages = [original, { role: 'assistant', files: [{ ...card, officeOf: { ...card.officeOf, ...patch } }] }];
            file.update();
            expect(copy()).toBeNull();
        }
        tray.messages = [original, original, { role: 'assistant', files: [card] }];
        file.update();
        expect(copy()).toBeNull();
    });
    it('does not deliver bytes after the file or the parent frame changed', async () => {
        const { accept, submit, copy, file, publish } = fixture();
        await accept();
        submit();
        const binary = new File([bytes()], name);
        Object.defineProperty(binary, 'arrayBuffer', { value: async () => bytes() });
        const load = vi.spyOn(files, 'chatFileBytes').mockResolvedValue(binary);
        copy()?.save({ isTrusted: true });
        file.close();
        await load.mock.results[0]?.value;
        await Promise.resolve();
        expect(copy()).toBeNull();
        expect(publish).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'bee-flow:document-save' }));
    });
});

function frame() {
    const element = document.createElement('iframe');
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => undefined);
    const top = { postMessage: vi.fn() } as unknown as Window;
    const surface = { kind: 'onespace' as const, top, frame: element };
    vi.spyOn(host, 'ncDraftSurface').mockReturnValue(surface);
    vi.spyOn(host, 'resolveNcDraftSurface').mockReturnValue(surface);
    const emit = (data: unknown, from = top, fromOrigin = origin) => act(() => {
        const event = new Event('message');
        Object.assign(event, { data, source: from, origin: fromOrigin });
        window.dispatchEvent(event);
    });
    return { post, emit };
}

describe('Embedded document composer', () => {
    stubEmptyFetch();
    it('keeps a typed question, refuses forged messages and does not send on a script click', async () => {
        const { post, emit } = frame();
        const props = directChatViewProps([], null);
        const side = { ...renderHook(() => useSideFileState(vi.fn())).result.current, open: vi.fn() };
        renderDirectChatView({
            ...props, chatInput: 'Current question', user: { ...props.user, oneSpacePageVersion: 2, oneSpaceDocument: true },
            sideFile: side,
        });
        expect(post).toHaveBeenCalledWith(expect.objectContaining({ capabilities: expect.arrayContaining(['document-v1']) }), origin);
        emit(offer(), window);
        emit(offer(), undefined, 'https://example.net');
        emit(offer({ version: 2 }));
        expect(side.open).not.toHaveBeenCalled();
        emit(offer());
        await screen.findByTestId('attachment-open');
        expect(screen.getByText('Office only · Web and memory off')).toBeVisible();
        expect(screen.getByDisplayValue('Current question')).toBeVisible();
        expect(screen.queryByTestId('composer-pill-web-search')).toBeNull();
        expect(screen.queryByTestId('composer-tools-button')).toBeNull();
        await waitFor(() => expect(screen.getByTestId('starter-chip-document')).toBeDisabled());
        act(() => screen.getByTestId('send-message-button').click());
        expect(props.sendMessage).not.toHaveBeenCalled();
        emit({ type: 'onespace:document-close', id, version: 1 });
        expect(screen.queryByTestId('attachment-open')).toBeNull();
        expect(screen.getByTestId('composer-tools-button')).toBeVisible();
        await waitFor(() => expect(screen.getByTestId('starter-chip-document')).toBeEnabled());
    });
    it.each(['during', 'after'])('honours a document close %s a native tab check', async when => {
        const { emit } = frame();
        const { tray } = fixture();
        let paused = false;
        vi.spyOn(host, 'workspacePanel').mockReturnValue({
            kind: 'onespace', issuer: origin, active: () => !paused, paused: () => paused,
        });
        const { result, rerender } = renderHook(() => useNextcloudDraft({
            enabled: true, busy: false, input: 'Test', put: vi.fn(),
            owner: { userId: 'u1', conversationId: null, tools: true }, documents: { ...tray },
        }));
        emit(offer());
        await waitFor(() => expect(result.current.document).toBe(name));
        const surface = host.resolveNcDraftSurface(window);
        paused = true;
        vi.mocked(host.resolveNcDraftSurface).mockReturnValue(null);
        rerender();
        expect(tray.attachments).toHaveLength(1);
        const close = { type: 'onespace:document-close', id, version: 1 };
        emit(close, window);
        emit(close, undefined, 'https://other.example');
        emit({ ...close, id: '9'.repeat(32) });
        expect(tray.attachments).toHaveLength(1);
        if (when === 'during') emit(close);
        paused = false;
        vi.mocked(host.resolveNcDraftSurface).mockReturnValue(surface);
        act(() => { window.dispatchEvent(new Event('beeflow:workspace-resume')); });
        if (when === 'after') {
            expect(result.current.document).toBe(name);
            emit(close);
        }
        expect(result.current.document).toBe('');
        expect(tray.attachments).toHaveLength(0);
    });

    it('keeps restored Office chats free of tools, connectors and web toggles', () => {
        const props = directChatViewProps([{ id: 'm1', role: 'user', content: 'Change', oneSpaceDocument: true }]);
        renderDirectChatView(props);
        expect(screen.getByText('Office only · Web and memory off')).toBeVisible();
        expect(screen.queryByTestId('composer-tools-button')).toBeNull();
        expect(screen.queryByTestId('composer-pill-web-search')).toBeNull();
    });
    it('gates the capability on the verified private account and v2', () => {
        const { post } = frame();
        const props = directChatViewProps([], { id: 'shared', shared_scope: 'project' });
        renderDirectChatView({ ...props, user: { ...props.user, oneSpacePageVersion: 2, oneSpaceDocument: true } });
        expect(post.mock.calls.some(([m]) => m.capabilities?.includes('document-v1'))).toBe(false);
    });
    it('keeps the correct first-send id through a remount and drops it on chat change', async () => {
        const { emit, post } = frame();
        const { tray } = fixture();
        const { result, rerender } = renderHook(({ conversationId }: { conversationId: string | null }) => useNextcloudDraft({
            enabled: true, busy: false, input: 'Test', put: vi.fn(),
            owner: { userId: 'u1', conversationId, tools: true }, documents: { ...tray },
        }), { initialProps: { conversationId: null as string | null } });
        emit({ type: 'onespace:context', context: null, suspended: true, version: 1, id: 'pause' });
        emit(offer());
        await waitFor(() => expect(tray.attachments).toHaveLength(1));
        const attachments = tray.attachments;
        let opening: { id: string | null } | undefined;
        act(() => result.current.send(attachments, () => { opening = compose({ attachments }).oneSpaceOpening; }));
        expect(opening).toBeDefined();
        if (opening) opening.id = 'created';
        rerender({ conversationId: 'created' });
        expect(result.current.document).toBe(name);
        rerender({ conversationId: 'different' });
        expect(post).toHaveBeenCalledWith({ type: 'bee-flow:document-close', id, version: 1 }, origin);
        expect(activeOffice()).toBeUndefined();
    });
});
